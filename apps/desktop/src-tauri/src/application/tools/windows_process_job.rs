use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::mem::{size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    DuplicateHandle, DUPLICATE_SAME_ACCESS, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_TIMEOUT,
};
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, GetFileType, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_TYPE_DISK,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob,
    JobObjectBasicAccountingInformation, JobObjectExtendedLimitInformation, OpenJobObjectW,
    QueryInformationJobObject, SetInformationJobObject, TerminateJobObject,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::SystemServices::{JOB_OBJECT_QUERY, JOB_OBJECT_TERMINATE};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetProcessTimes, OpenEventW, OpenProcess, OpenThread, ResumeThread,
    SetEvent, WaitForSingleObject, CREATE_SUSPENDED, EVENT_MODIFY_STATE,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, THREAD_SUSPEND_RESUME,
};

/// One admitted command owns one non-inherited kernel Job. Descendants join
/// it automatically; no PID ancestry lookup is needed during stop or Drop.
pub(crate) struct ProcessJob {
    handle: OwnedHandle,
    native: Mutex<NativeSlot>,
}

#[derive(Default)]
struct NativeSlot {
    closed: bool,
    job: Option<OwnedHandle>,
    helper: Option<OwnedHandle>,
    stopped: bool,
    stop: Option<NativeProcessStop>,
}

struct NativeProcessStop {
    file: File,
    proof: Vec<u8>,
    written: bool,
}

#[derive(Clone, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NativeJobReceipt {
    native_job: u32,
    name: String,
    pid: u32,
    start: u64,
    stop_file: NativeStopFileReceipt,
    stop_proof: String,
}

#[derive(Clone, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NativeStopFileReceipt {
    handle: u64,
    device: u64,
    inode: u64,
}

const NATIVE_JOB_PREFIX: &str = "Local\\PeersTouchNative-";
const NATIVE_ACK_PREFIX: &str = "Local\\PeersTouchNativeAck-";

/// Only the helper's private stderr carries this bounded receipt. Vendor
/// stdout/stderr use RunProcess's other pipes and cannot become Job authority.
pub(crate) fn read_native_diagnostics(
    mut pipe: impl Read,
    admit: impl Fn(NativeJobReceipt) -> io::Result<()>,
) -> io::Result<()> {
    let mut pending = Vec::new();
    let mut chunk = [0; 1024];
    loop {
        let size = pipe.read(&mut chunk)?;
        if size == 0 {
            return if pending.is_empty() {
                Ok(())
            } else {
                Err(io::Error::other("native custody receipt is incomplete"))
            };
        }
        for byte in &chunk[..size] {
            if *byte == b'\n' {
                let receipt = serde_json::from_slice(&pending)
                    .map_err(|_| io::Error::other("native custody receipt is invalid"))?;
                pending.clear();
                admit(receipt)?;
            } else {
                if pending.len() >= 4095 {
                    return Err(io::Error::other("native custody receipt exceeds its bound"));
                }
                pending.push(*byte);
            }
        }
    }
}

impl ProcessJob {
    fn new() -> io::Result<Self> {
        let job = Self {
            handle: owned_handle(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) })?,
            native: Mutex::new(NativeSlot::default()),
        };
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = unsafe {
            SetInformationJobObject(
                job.handle.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if configured == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }

    pub(super) fn stop_until(&self, deadline: Instant) -> io::Result<()> {
        let mut native = self
            .native
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        native.closed = true;
        // Both original Jobs retain their handles until all scoped pipe workers
        // join. A failed native stop must still stop the outer helper Job.
        let native_stop = native
            .job
            .as_ref()
            .map_or(Ok(()), |job| stop_job_until(job.as_raw_handle(), deadline));
        let outer_stop = stop_job_until(self.handle.as_raw_handle(), deadline);
        match (native_stop, outer_stop) {
            (Ok(()), Ok(())) => {
                native.stopped = true;
                Ok(())
            }
            (Ok(()), result) | (result, Ok(())) => result,
            (Err(native), Err(outer)) => {
                Err(io::Error::other(format!("{native}; outer Job: {outer}")))
            }
        }
    }

    /// Publish only after the same owner's Jobs and scoped pipe workers joined.
    /// A prepared capsule never enters the filesystem before this stop fact.
    pub(crate) fn persist_native_stop(&self) -> io::Result<()> {
        let mut slot = self
            .native
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if slot.stop.is_none() {
            return Ok(());
        }
        if !slot.stopped {
            return Err(io::Error::other("native process stop is not confirmed"));
        }
        let stop = slot.stop.as_mut().unwrap();
        if !stop.written {
            stop.file.seek(SeekFrom::Start(0))?;
            stop.file.write_all(&stop.proof)?;
            stop.file.set_len(stop.proof.len() as u64)?;
            stop.file.sync_all()?;
            stop.written = true;
        }
        Ok(())
    }

    pub(crate) fn close_native_admission(&self) {
        self.native
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .closed = true;
    }

    pub(crate) fn admit_native(&self, receipt: NativeJobReceipt) -> io::Result<()> {
        let mut slot = self
            .native
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if slot.closed || slot.job.is_some() {
            return Err(io::Error::other("native custody admission is closed"));
        }
        let nonce = receipt
            .name
            .strip_prefix(NATIVE_JOB_PREFIX)
            .filter(|nonce| {
                nonce.len() == 64
                    && nonce
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
            .ok_or_else(|| io::Error::other("native custody Job name is invalid"))?;
        if receipt.native_job != 1 || receipt.pid == 0 || receipt.start == 0 {
            return Err(io::Error::other("native custody Start is invalid"));
        }
        let name: Vec<u16> = receipt.name.encode_utf16().chain(Some(0)).collect();
        let job = owned_handle(unsafe {
            OpenJobObjectW(JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE, 0, name.as_ptr())
        })?;
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        if unsafe {
            QueryInformationJobObject(
                job.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&mut limits as *mut JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                std::ptr::null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        if limits.BasicLimitInformation.LimitFlags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE == 0 {
            return Err(io::Error::other(
                "native custody Job shutdown contract changed",
            ));
        }
        // PID is used only to acquire and verify the still-suspended original
        // handle. Cleanup never signals that number or discovers ancestry.
        let leader = owned_handle(unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                receipt.pid,
            )
        })?;
        let mut creation: FILETIME = unsafe { zeroed() };
        let mut exit: FILETIME = unsafe { zeroed() };
        let mut kernel: FILETIME = unsafe { zeroed() };
        let mut user: FILETIME = unsafe { zeroed() };
        if unsafe {
            GetProcessTimes(
                leader.as_raw_handle(),
                &mut creation,
                &mut exit,
                &mut kernel,
                &mut user,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        if (u64::from(creation.dwHighDateTime) << 32 | u64::from(creation.dwLowDateTime))
            != receipt.start
            || unsafe { WaitForSingleObject(leader.as_raw_handle(), 0) } != WAIT_TIMEOUT
        {
            return Err(io::Error::other(
                "native custody original Start changed or exited",
            ));
        }
        for original in [job.as_raw_handle(), self.handle.as_raw_handle()] {
            let mut member = 0;
            if unsafe { IsProcessInJob(leader.as_raw_handle(), original, &mut member) } == 0 {
                return Err(io::Error::last_os_error());
            }
            if member == 0 {
                return Err(io::Error::other(
                    "native custody Start belongs to another Job",
                ));
            }
        }
        let ack_name: Vec<u16> = format!("{NATIVE_ACK_PREFIX}{nonce}")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let ack = owned_handle(unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, ack_name.as_ptr()) })?;
        let proof = hex::decode(&receipt.stop_proof)
            .map_err(|_| io::Error::other("native process stop proof is invalid"))?;
        if proof.len() < 28
            || proof.len() > 1024
            || hex::encode(&proof) != receipt.stop_proof
            || receipt.stop_file.handle == 0
            || usize::try_from(receipt.stop_file.handle).is_err()
        {
            return Err(io::Error::other(
                "native process stop proof exceeds its bound",
            ));
        }
        let helper = slot
            .helper
            .as_ref()
            .ok_or_else(|| io::Error::other("native custody original helper is unavailable"))?;
        // Duplicate from the exact helper Child handle retained before resume,
        // never from a PID supplied by a receipt or a vendor.
        let file = duplicate_handle(helper.as_raw_handle(), receipt.stop_file.handle as HANDLE)?;
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
        if unsafe { GetFileType(file.as_raw_handle()) } != FILE_TYPE_DISK
            || unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
            || u64::from(info.dwVolumeSerialNumber) != receipt.stop_file.device
            || (u64::from(info.nFileIndexHigh) << 32 | u64::from(info.nFileIndexLow))
                != receipt.stop_file.inode
            || info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)
                != 0
            || info.nFileSizeHigh != 0
            || info.nFileSizeLow != 0
        {
            return Err(io::Error::other(
                "native custody original stop file changed",
            ));
        }
        slot.stop = Some(NativeProcessStop {
            file: File::from(file),
            proof,
            written: false,
        });
        slot.job = Some(job); // Retain before permitting the original Go owner to resume.
        if unsafe { SetEvent(ack.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

fn stop_job_until(handle: HANDLE, deadline: Instant) -> io::Result<()> {
    if unsafe { TerminateJobObject(handle, 1) } == 0 {
        return Err(io::Error::last_os_error());
    }
    loop {
        let mut accounting: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { zeroed() };
        if unsafe {
            QueryInformationJobObject(
                handle,
                JobObjectBasicAccountingInformation,
                (&mut accounting as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                std::ptr::null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        if accounting.ActiveProcesses == 0 {
            return Ok(());
        }
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::TimedOut, "command Job shutdown unconfirmed")
            })?;
        std::thread::sleep(remaining.min(Duration::from_millis(5)));
    }
}

pub(super) fn spawn(mut command: Command) -> io::Result<(Child, Arc<ProcessJob>)> {
    let job = Arc::new(ProcessJob::new()?);
    // The child cannot run, fork, exit or inherit an unowned pipe before it
    // belongs to the Job. If assignment/resume fails, it never executes.
    command.creation_flags(CREATE_SUSPENDED);
    let mut child = command.spawn()?;
    let admitted = (|| {
        if unsafe { AssignProcessToJobObject(job.handle.as_raw_handle(), child.as_raw_handle()) }
            == 0
        {
            return Err(io::Error::last_os_error());
        }
        job.native
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .helper = Some(duplicate_handle(
            unsafe { GetCurrentProcess() },
            child.as_raw_handle(),
        )?);
        resume_initial_thread(child.id())
    })();
    if let Err(error) = admitted {
        let _ = job.stop_until(Instant::now() + Duration::from_millis(250));
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((child, job))
}

fn duplicate_handle(source: HANDLE, handle: HANDLE) -> io::Result<OwnedHandle> {
    let mut duplicated = std::ptr::null_mut();
    if unsafe {
        DuplicateHandle(
            source,
            handle,
            GetCurrentProcess(),
            &mut duplicated,
            0,
            0,
            DUPLICATE_SAME_ACCESS,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    owned_handle(duplicated)
}

fn owned_handle(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() || handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // These APIs transfer exactly one fresh, non-inherited handle.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

fn resume_initial_thread(pid: u32) -> io::Result<()> {
    // std::process::Child owns the process handle but does not expose the
    // initial thread. Enumerate only our still-suspended child, before user
    // code has run. Exactly one thread must exist.
    let snapshot = owned_handle(unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) })?;
    let mut entry: THREADENTRY32 = unsafe { zeroed() };
    entry.dwSize = size_of::<THREADENTRY32>() as u32;
    let mut found = None;
    let mut next = unsafe { Thread32First(snapshot.as_raw_handle(), &mut entry) };
    while next != 0 {
        if entry.th32OwnerProcessID == pid && found.replace(entry.th32ThreadID).is_some() {
            return Err(io::Error::other(
                "suspended command has multiple initial threads",
            ));
        }
        entry.dwSize = size_of::<THREADENTRY32>() as u32;
        next = unsafe { Thread32Next(snapshot.as_raw_handle(), &mut entry) };
    }
    let thread_id = found.ok_or_else(|| io::Error::other("suspended command thread missing"))?;
    let thread = owned_handle(unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, thread_id) })?;
    let previous = unsafe { ResumeThread(thread.as_raw_handle()) };
    if previous == u32::MAX {
        return Err(io::Error::last_os_error());
    }
    if previous != 1 {
        return Err(io::Error::other(
            "command initial thread was not suspended once",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::process::Stdio;
    use std::sync::mpsc;
    use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
    use windows_sys::Win32::Foundation::STILL_ACTIVE;
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    const MODE: &str = "PT_WINDOWS_PROCESS_JOB_FIXTURE";
    const READY: &str = "PT_WINDOWS_PROCESS_JOB_READY";

    fn helper_command(mode: &str, ready: &std::path::Path) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        let path = module_path!().split_once("::").unwrap().1;
        command
            .args(["--exact", &format!("{path}::child_fixture"), "--nocapture"])
            .env(MODE, mode)
            .env(READY, ready);
        command
    }

    #[test]
    fn child_fixture() {
        let Ok(mode) = std::env::var(MODE) else {
            return;
        };
        let ready = std::path::PathBuf::from(std::env::var_os(READY).unwrap());
        if mode == "descendant" {
            std::io::stdout().write_all(b"descendant-ready").unwrap();
            std::io::stdout().flush().unwrap();
            std::fs::write(ready, std::process::id().to_string()).unwrap();
            std::thread::sleep(Duration::from_secs(30));
            return;
        }
        // This ordinary spawn must inherit the original kernel Job. Its
        // stdout is the parent's real pipe, which stays open after root exit.
        let mut child = helper_command("descendant", &ready)
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap();
        let started = Instant::now();
        while !ready.exists() {
            assert!(started.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(10));
        }
        if mode == "running" {
            let _ = child.wait();
        }
    }

    fn verify_tree_stop(parent_exits: bool, close_only: bool) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory =
            std::env::temp_dir().join(format!("pt-process-job-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&directory).unwrap();
        let ready = directory.join("ready");
        let mut command = helper_command(if parent_exits { "exits" } else { "running" }, &ready);
        command.stdout(Stdio::piped()).stderr(Stdio::null());
        let (mut child, job) = spawn(command).unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let (sender, receiver) = mpsc::channel();
        let reader = std::thread::spawn(move || {
            let mut output = Vec::new();
            let result = stdout.read_to_end(&mut output).map(|_| output);
            let _ = sender.send(result);
        });
        let started = Instant::now();
        while !ready.exists() {
            assert!(started.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(10));
        }
        let descendant_pid: u32 = std::fs::read_to_string(&ready).unwrap().parse().unwrap();
        let descendant = owned_handle(unsafe {
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, descendant_pid)
        })
        .unwrap();
        let mut exit = 0;
        assert_ne!(
            unsafe { GetExitCodeProcess(descendant.as_raw_handle(), &mut exit) },
            0
        );
        assert_eq!(exit, STILL_ACTIVE as u32);
        if parent_exits {
            while child.try_wait().unwrap().is_none() {
                assert!(started.elapsed() < Duration::from_secs(3));
                std::thread::sleep(Duration::from_millis(10));
            }
            assert!(matches!(
                receiver.try_recv(),
                Err(mpsc::TryRecvError::Empty)
            ));
        }
        if !close_only {
            job.stop_until(Instant::now() + Duration::from_secs(3))
                .unwrap();
        }
        drop(job);
        let output = receiver
            .recv_timeout(Duration::from_secs(3))
            .unwrap()
            .unwrap();
        assert!(output
            .windows(b"descendant-ready".len())
            .any(|bytes| bytes == b"descendant-ready"));
        reader.join().unwrap();
        child.wait().unwrap();
        assert_ne!(
            unsafe { GetExitCodeProcess(descendant.as_raw_handle(), &mut exit) },
            0
        );
        assert_ne!(exit, STILL_ACTIVE as u32);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn stop_reaches_descendants_while_parent_runs() {
        verify_tree_stop(false, false);
    }
    #[test]
    fn stop_reaches_descendants_after_parent_exits() {
        verify_tree_stop(true, false);
    }
    #[test]
    fn closing_job_releases_descendant_pipes_after_parent_exits() {
        verify_tree_stop(true, true);
    }

    #[test]
    fn diagnostic_receipts_reject_truncation_extra_fields_and_overflow() {
        use std::cell::Cell;
        let count = Cell::new(0);
        let receipt = br#"{"native_job":1,"name":"original","pid":1,"start":1,"stop_file":{"handle":1,"device":1,"inode":1},"stop_proof":"00"}"#;
        let mut complete = receipt.to_vec();
        complete.push(b'\n');
        read_native_diagnostics(complete.as_slice(), |_| {
            count.set(count.get() + 1);
            Ok(())
        })
        .unwrap();
        assert_eq!(count.get(), 1);
        for body in [
            receipt.to_vec(),
            br#"{"native_job":1,"name":"original","pid":1,"start":1,"extra":true}
"#
            .to_vec(),
            vec![b'x'; 4096],
        ] {
            assert!(read_native_diagnostics(body.as_slice(), |_| panic!(
                "invalid receipt admitted"
            ))
            .is_err());
        }
    }

    #[test]
    fn closed_native_custody_refuses_late_admission() {
        let job = ProcessJob::new().unwrap();
        job.close_native_admission();
        assert!(job
            .admit_native(NativeJobReceipt {
                native_job: 1,
                name: format!("{NATIVE_JOB_PREFIX}{}", "0".repeat(64)),
                pid: 1,
                start: 1,
                stop_file: NativeStopFileReceipt {
                    handle: 1,
                    device: 1,
                    inode: 1
                },
                stop_proof: "00".into(),
            })
            .is_err());
        assert!(job.native.lock().unwrap().job.is_none());
    }

    #[test]
    #[ignore = "requires original Go Windows test binary in PT_WINDOWS_NATIVE_GO_FIXTURE"]
    fn native_go_job_is_retained_after_helper_loss_and_joined_by_original_owner() {
        let helper = std::env::var_os("PT_WINDOWS_NATIVE_GO_FIXTURE")
            .expect("original Go fixture binary required");
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory =
            std::env::temp_dir().join(format!("pt-native-custody-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&directory).unwrap();
        let home_ref = "runtime-home-0123456789abcdef0123456789abcdef";
        let home = directory.join(home_ref);
        let ready = directory.join("ready");
        let mut command = Command::new(&helper);
        command
            .arg("-test.run=^TestRunProcessWindowsJobFixture$")
            .env("PT_NATIVE_WINDOWS_JOB_FIXTURE", "custody-owner")
            .env("PT_NATIVE_WINDOWS_JOB_READY", &ready)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let (mut child, job) = spawn(command).unwrap();
        let ticket_id = "0123456789abcdef0123456789abcdef";
        let request = serde_json::json!({
            "Home": home,
            "Ticket": {
                "ID": ticket_id, "Key": "01".repeat(32), "HomeRef": home_ref,
                "ActorPTID": "actor", "AgentID": "agent", "ConversationID": "conversation",
                "AttemptID": "attempt", "LocationHash": "original-device-location"
            }
        });
        serde_json::to_writer(child.stdin.take().unwrap(), &request).unwrap();
        let recover = || {
            let mut recovery = Command::new(&helper)
                .arg("-test.run=^TestRunProcessWindowsJobFixture$")
                .env("PT_NATIVE_WINDOWS_JOB_FIXTURE", "custody-recover")
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            serde_json::to_writer(recovery.stdin.take().unwrap(), &request).unwrap();
            recovery.wait().unwrap()
        };
        // Read only the first bounded, owner-generated diagnostic. It is
        // emitted while the Go Start remains suspended, before native stdout.
        let mut stderr = child.stderr.take().unwrap();
        let mut line = Vec::new();
        let mut byte = [0];
        loop {
            stderr.read_exact(&mut byte).unwrap();
            line.push(byte[0]);
            assert!(line.len() <= 4096);
            if byte[0] == b'\n' {
                break;
            }
        }
        let receipt: NativeJobReceipt = serde_json::from_slice(&line).unwrap();
        let stop_path = home
            .join(".native-recovery")
            .join(format!("{ticket_id}.process-stop"));
        assert!(std::fs::read(&stop_path).unwrap().is_empty());
        assert!(
            !ready.exists(),
            "native user code ran before its Job was retained"
        );
        let sealed = std::fs::read(home.join(".native-recovery").join(ticket_id)).unwrap();
        assert!(!sealed
            .windows(receipt.name.len())
            .any(|bytes| bytes == receipt.name.as_bytes()));
        let mut forged = receipt.clone();
        forged.start += 1;
        assert!(
            job.admit_native(forged).is_err(),
            "changed Start acquired custody"
        );
        assert!(!ready.exists());
        let mut forged = receipt.clone();
        forged.stop_file.inode += 1;
        assert!(
            job.admit_native(forged).is_err(),
            "foreign stop file acquired custody"
        );
        assert!(!ready.exists());
        job.admit_native(receipt.clone()).unwrap();
        assert!(
            job.admit_native(receipt).is_err(),
            "duplicate custody was admitted"
        );
        let began = Instant::now();
        while !ready.exists() {
            assert!(began.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(10));
        }
        let descendant_pid: u32 = std::fs::read_to_string(&ready).unwrap().parse().unwrap();
        let descendant = owned_handle(unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                descendant_pid,
            )
        })
        .unwrap();
        let foreign_ready = directory.join("foreign-ready");
        let mut foreign = helper_command("descendant", &foreign_ready)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        child.kill().unwrap(); // Only the actual original helper is interrupted.
        child.wait().unwrap();
        assert_eq!(
            unsafe { WaitForSingleObject(descendant.as_raw_handle(), 0) },
            WAIT_TIMEOUT,
            "helper loss closed the native Job before its original observer joined"
        );
        assert!(std::fs::read(&stop_path).unwrap().is_empty());
        assert!(
            job.persist_native_stop().is_err(),
            "live Job published stop evidence"
        );
        job.stop_until(Instant::now() + Duration::from_secs(5))
            .unwrap();
        assert_eq!(
            unsafe { WaitForSingleObject(descendant.as_raw_handle(), 0) },
            0
        );
        let native = job.native.lock().unwrap();
        let mut accounting: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { zeroed() };
        assert_ne!(
            unsafe {
                QueryInformationJobObject(
                    native.job.as_ref().unwrap().as_raw_handle(),
                    JobObjectBasicAccountingInformation,
                    (&mut accounting as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
                    size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    std::ptr::null_mut(),
                )
            },
            0
        );
        assert_eq!(accounting.ActiveProcesses, 0);
        drop(native);
        assert!(std::fs::read(&stop_path).unwrap().is_empty());
        // EOF joins the original private diagnostic and output pipes before
        // publishing. Killing the helper or closing a Job is not the proof.
        let mut remaining = Vec::new();
        stderr.read_to_end(&mut remaining).unwrap();
        child
            .stdout
            .take()
            .unwrap()
            .read_to_end(&mut remaining)
            .unwrap();
        job.persist_native_stop().unwrap();
        let published = std::fs::read(&stop_path).unwrap();
        assert!(!published.is_empty());
        job.persist_native_stop().unwrap();
        assert_eq!(published, std::fs::read(&stop_path).unwrap());
        drop(job); // The original named Job can now disappear.
        let mut changed = published.clone();
        *changed.last_mut().unwrap() ^= 1;
        std::fs::write(&stop_path, changed).unwrap();
        assert!(
            !recover().success(),
            "tampered stop proof authorized recovery"
        );
        std::fs::write(&stop_path, &published).unwrap();
        assert!(
            recover().success(),
            "original recovery refused the durable joined stop proof"
        );
        assert!(
            recover().success(),
            "confirmed original recovery was not replayable"
        );
        let mut exit = 0;
        assert_ne!(
            unsafe { GetExitCodeProcess(foreign.as_raw_handle(), &mut exit) },
            0
        );
        assert_eq!(
            exit, STILL_ACTIVE as u32,
            "native Job cleanup affected a foreign process"
        );
        foreign.kill().unwrap();
        foreign.wait().unwrap();
        std::fs::remove_dir_all(directory).unwrap();
    }
}
