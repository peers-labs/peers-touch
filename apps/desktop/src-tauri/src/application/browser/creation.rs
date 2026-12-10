//! One admission barrier serializes allocation with app-wide teardown.
use std::sync::atomic::{AtomicBool, Ordering};
use super::BrowserError;

pub(super) struct CreationAdmission {
    lock: tokio::sync::Mutex<()>,
    open: AtomicBool,
    changed: tokio::sync::Notify,
}

impl CreationAdmission {
    pub const fn new() -> Self {
        Self { lock: tokio::sync::Mutex::const_new(()), open: AtomicBool::new(true), changed: tokio::sync::Notify::const_new() }
    }
    pub fn is_open(&self) -> bool { self.open.load(Ordering::Acquire) }
    pub async fn enter(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, BrowserError> {
        let changed = self.changed.notified();
        tokio::pin!(changed);
        changed.as_mut().enable();
        if !self.is_open() { return Err(BrowserError::failed("browser creation is closed during shutdown")); }
        tokio::select! {
            guard = self.lock.lock() => {
                if !self.is_open() { return Err(BrowserError::failed("browser creation is closed during shutdown")); }
                Ok(guard)
            }
            _ = changed => Err(BrowserError::failed("browser creation is closed during shutdown")),
        }
    }
    pub async fn shutdown(&self) -> ShutdownAdmission<'_> {
        self.open.store(false, Ordering::Release);
        self.changed.notify_waiters();
        let mut shutdown = ShutdownAdmission { admission: self, _guard: None, committed: false };
        shutdown._guard = Some(self.lock.lock().await);
        shutdown
    }
}

pub(super) struct ShutdownAdmission<'a> {
    admission: &'a CreationAdmission,
    _guard: Option<tokio::sync::MutexGuard<'a, ()>>,
    committed: bool,
}
impl ShutdownAdmission<'_> {
    pub fn commit(mut self) { self.committed = true; }
}
impl Drop for ShutdownAdmission<'_> {
    fn drop(&mut self) {
        if !self.committed { self.admission.open.store(true, Ordering::Release); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shutdown_waits_for_creation_and_rejects_new_admission() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let admission = CreationAdmission::new();
            let allocation = admission.enter().await.unwrap();
            let shutdown = admission.shutdown();
            tokio::pin!(shutdown);
            assert!(tokio::time::timeout(std::time::Duration::from_millis(10), &mut shutdown).await.is_err());
            assert!(!admission.is_open());
            drop(allocation);
            shutdown.await.commit();
            assert!(admission.enter().await.is_err());
        });
    }

    #[test]
    fn failed_shutdown_restores_admission() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let admission = CreationAdmission::new();
            drop(admission.shutdown().await);
            assert!(admission.enter().await.is_ok());
        });
    }

    #[test]
    fn queued_creation_releases_its_caller_during_shutdown() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let admission = CreationAdmission::new();
            let allocation = admission.enter().await.unwrap();
            let queued = admission.enter();
            tokio::pin!(queued);
            assert!(tokio::time::timeout(std::time::Duration::from_millis(10), &mut queued).await.is_err());
            let shutdown = admission.shutdown();
            tokio::pin!(shutdown);
            assert!(tokio::time::timeout(std::time::Duration::from_millis(10), &mut shutdown).await.is_err());
            assert!(queued.await.is_err());
            drop(allocation);
            shutdown.await.commit();
        });
    }
}
