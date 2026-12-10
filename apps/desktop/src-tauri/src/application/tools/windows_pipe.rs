//! Cancellation of the original synchronous pipe worker, without closing its
//! handle from another thread. Each monitor belongs to, and joins with, its pipe.

use super::PipeBudget;
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use windows_sys::Win32::Foundation::{DuplicateHandle, ERROR_NOT_FOUND};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentThread, THREAD_TERMINATE,
};
use windows_sys::Win32::System::IO::CancelSynchronousIo;

struct PendingIo {
    thread: OwnedHandle,
    active: Mutex<bool>,
    stopping: AtomicBool,
    failure: AtomicU32,
}

pub(super) struct PipeIo {
    owner: thread::ThreadId,
    pending: Arc<PendingIo>,
    monitor: Option<JoinHandle<()>>,
}

impl PipeIo {
    fn new(budget: Arc<PipeBudget>) -> io::Result<Self> {
        // Duplicate the actual calling thread's handle; a recycled thread ID
        // cannot be used to cancel unrelated application I/O.
        let mut handle = std::ptr::null_mut();
        if unsafe {
            DuplicateHandle(
                GetCurrentProcess(),
                GetCurrentThread(),
                GetCurrentProcess(),
                &mut handle,
                THREAD_TERMINATE,
                0,
                0,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let pending = Arc::new(PendingIo {
            thread: unsafe { OwnedHandle::from_raw_handle(handle) },
            active: Mutex::new(false),
            stopping: AtomicBool::new(false),
            failure: AtomicU32::new(0),
        });
        let watched = pending.clone();
        let monitor = thread::Builder::new()
            .name("command-pipe-cancel".into())
            .spawn(move || {
                while !watched.stopping.load(Ordering::Acquire) {
                    let active = watched
                        .active
                        .lock()
                        .unwrap_or_else(|error| error.into_inner());
                    if *active
                        && budget.check().is_err()
                        && unsafe { CancelSynchronousIo(watched.thread.as_raw_handle()) } == 0
                    {
                        let error = io::Error::last_os_error().raw_os_error().unwrap_or(1) as u32;
                        // Cancellation can race the submission of a synchronous
                        // read/write. Repeat until it returns; NOT_FOUND is pending.
                        if error != ERROR_NOT_FOUND {
                            watched.failure.store(error, Ordering::Release);
                        }
                    }
                    // The worker clears this gate before returning to its caller,
                    // so a sampled cancellation cannot hit subsequent artifact I/O.
                    drop(active);
                    thread::park_timeout(Duration::from_millis(5));
                }
            })?;
        Ok(Self {
            owner: thread::current().id(),
            pending,
            monitor: Some(monitor),
        })
    }
}

impl Drop for PipeIo {
    fn drop(&mut self) {
        self.pending.stopping.store(true, Ordering::Release);
        if let Some(monitor) = self.monitor.take() {
            monitor.thread().unpark();
            if monitor.join().is_err() {
                tracing::error!("command pipe cancellation monitor was not joined");
            }
        }
    }
}

pub(super) fn perform<T>(
    slot: &mut Option<PipeIo>,
    budget: &Arc<PipeBudget>,
    operation: impl FnOnce() -> io::Result<T>,
) -> io::Result<T> {
    if slot
        .as_ref()
        .is_some_and(|io| io.owner != thread::current().id())
    {
        // OwnedPipe may move before or between operations, never during one.
        // Join the old monitor before binding this operation's actual thread.
        *slot = None;
    }
    if slot.is_none() {
        *slot = Some(PipeIo::new(budget.clone())?);
    }
    let io = slot.as_ref().expect("pipe worker bound");
    budget.check()?;
    *io.pending
        .active
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = true;
    let result = operation();
    *io.pending
        .active
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = false;
    let failure = io.pending.failure.load(Ordering::Acquire);
    if failure != 0 {
        return Err(io::Error::from_raw_os_error(failure as i32));
    }
    budget.check()?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::{Read, Write};
    use std::sync::mpsc;
    use std::time::Instant;
    use windows_sys::Win32::System::Pipes::CreatePipe;

    fn pipe() -> (File, File) {
        let mut read = std::ptr::null_mut();
        let mut write = std::ptr::null_mut();
        assert_ne!(
            unsafe { CreatePipe(&mut read, &mut write, std::ptr::null(), 4096) },
            0
        );
        unsafe { (File::from_raw_handle(read), File::from_raw_handle(write)) }
    }

    fn blocked_io(write: bool, deadline: bool) {
        let (mut reader, mut writer) = pipe();
        let budget = PipeBudget::new(Instant::now() + Duration::from_secs(10));
        let original = budget.clone();
        let (entered, started) = mpsc::channel();
        let (sent, result) = mpsc::channel();
        let worker = thread::spawn(move || {
            let mut slot = None;
            let returned = perform(&mut slot, &budget, || {
                entered.send(()).unwrap();
                if write {
                    writer.write_all(&vec![1; 1024 * 1024])
                } else {
                    reader.read_exact(&mut [0; 1])
                }
            });
            drop(slot); // Must join before publishing the terminal observation.
            sent.send(returned).unwrap();
        });
        started.recv_timeout(Duration::from_secs(1)).unwrap();
        if deadline {
            original.close_by(Instant::now());
        } else {
            original.cancelled.store(true, Ordering::Release);
        }
        assert!(result
            .recv_timeout(Duration::from_secs(1))
            .unwrap()
            .is_err());
        worker.join().unwrap();
    }

    #[test]
    fn cancellation_joins_blocked_read() {
        blocked_io(false, false);
    }
    #[test]
    fn cancellation_joins_full_pipe_write() {
        blocked_io(true, false);
    }
    #[test]
    fn shortened_deadline_joins_blocked_read() {
        blocked_io(false, true);
    }
}
