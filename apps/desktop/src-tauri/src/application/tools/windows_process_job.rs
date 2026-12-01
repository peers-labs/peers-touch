use std::io;
use std::mem::{size_of, zeroed};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command};
use windows_sys::Win32::Foundation::{HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Thread32First, Thread32Next, THREADENTRY32, TH32CS_SNAPTHREAD,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::{
    OpenThread, ResumeThread, CREATE_SUSPENDED, THREAD_SUSPEND_RESUME,
};

/// One admitted command owns one non-inherited kernel Job. Descendants join
/// it automatically; no PID ancestry lookup is needed during stop or Drop.
pub(super) struct ProcessJob(OwnedHandle);

impl ProcessJob {
    fn new() -> io::Result<Self> {
        let job = Self(owned_handle(unsafe {
            CreateJobObjectW(std::ptr::null(), std::ptr::null())
        })?);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let configured = unsafe {
            SetInformationJobObject(
                job.0.as_raw_handle(),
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

    pub(super) fn stop(&self) {
        unsafe { TerminateJobObject(self.0.as_raw_handle(), 1); }
    }
}

pub(super) fn spawn(mut command: Command) -> io::Result<(Child, ProcessJob)> {
    let job = ProcessJob::new()?;
    // The child cannot run, fork, exit or inherit an unowned pipe before it
    // belongs to the Job. If assignment/resume fails, it never executes.
    command.creation_flags(CREATE_SUSPENDED);
    let mut child = command.spawn()?;
    let admitted = (|| {
        if unsafe { AssignProcessToJobObject(job.0.as_raw_handle(), child.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        resume_initial_thread(child.id())
    })();
    if let Err(error) = admitted {
        job.stop();
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((child, job))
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
            return Err(io::Error::other("suspended command has multiple initial threads"));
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
        return Err(io::Error::other("command initial thread was not suspended once"));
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
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    const MODE: &str = "PT_WINDOWS_PROCESS_JOB_FIXTURE";
    const READY: &str = "PT_WINDOWS_PROCESS_JOB_READY";

    fn helper_command(mode: &str, ready: &std::path::Path) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        let path = module_path!().split_once("::").unwrap().1;
        command.args(["--exact", &format!("{path}::child_fixture"), "--nocapture"])
            .env(MODE, mode).env(READY, ready);
        command
    }

    #[test]
    fn child_fixture() {
        let Ok(mode) = std::env::var(MODE) else { return };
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
            .stdout(Stdio::inherit()).stderr(Stdio::inherit()).spawn().unwrap();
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
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let directory = std::env::temp_dir().join(format!("pt-process-job-{}-{nonce}", std::process::id()));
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
        }).unwrap();
        let mut exit = 0;
        assert_ne!(unsafe { GetExitCodeProcess(descendant.as_raw_handle(), &mut exit) }, 0);
        assert_eq!(exit, STILL_ACTIVE as u32);
        if parent_exits {
            while child.try_wait().unwrap().is_none() {
                assert!(started.elapsed() < Duration::from_secs(3));
                std::thread::sleep(Duration::from_millis(10));
            }
            assert!(matches!(receiver.try_recv(), Err(mpsc::TryRecvError::Empty)));
        }
        if !close_only { job.stop(); }
        drop(job);
        let output = receiver.recv_timeout(Duration::from_secs(3)).unwrap().unwrap();
        assert!(output.windows(b"descendant-ready".len()).any(|bytes| bytes == b"descendant-ready"));
        reader.join().unwrap();
        child.wait().unwrap();
        assert_ne!(unsafe { GetExitCodeProcess(descendant.as_raw_handle(), &mut exit) }, 0);
        assert_ne!(exit, STILL_ACTIVE as u32);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn stop_reaches_descendants_while_parent_runs() { verify_tree_stop(false, false); }
    #[test]
    fn stop_reaches_descendants_after_parent_exits() { verify_tree_stop(true, false); }
    #[test]
    fn closing_job_releases_descendant_pipes_after_parent_exits() { verify_tree_stop(true, true); }
}
