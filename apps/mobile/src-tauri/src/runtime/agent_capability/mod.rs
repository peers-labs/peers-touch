//! Mobile host lifecycle for the original Station capability execution fence.

mod executor;
mod camera;
mod share;
mod social;
mod message;
mod native_presentation;
mod identity;
mod native_gate;
mod worker;

use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use client_capability_core::control::ExecutionControl;
use client_capability_core::proto::ClientCapabilityLeaseRevokeReason;
use serde::Serialize;
use tauri::{AppHandle, Runtime};

use crate::runtime::station_transport::capability::CapabilityTransport;

#[derive(Default)]
pub struct MobileAgentCapabilityRuntime {
    lifecycle: Mutex<()>,
    active: Mutex<Option<Worker>>,
}

struct Worker {
    lifetime: Arc<WorkerLifetime>,
    task: Option<JoinHandle<()>>,
}

impl Worker {
    fn drain(&mut self) -> Result<(), String> {
        if let Some(task) = self.task.take() {
            task.thread().unpark();
            task.join().map_err(|_| "CLIENT_CAPABILITY_WORKER_DRAIN_FAILED")?;
        }
        Ok(())
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown);
        let _ = self.drain();
    }
}

#[derive(Default)]
struct WorkerLifetime {
    stopping: AtomicBool,
    revision: AtomicU64,
    expiry: AtomicI64,
    gate: Mutex<()>,
    control: Mutex<Option<Arc<ExecutionControl>>>,
    reason: Mutex<Option<ClientCapabilityLeaseRevokeReason>>,
    status: Mutex<CapabilityStatus>,
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityStatus {
    pub active: bool,
    pub registered: bool,
    pub last_error: Option<String>,
    pub recovery_deferred: bool,
}

impl WorkerLifetime {
    fn stop(&self, reason: ClientCapabilityLeaseRevokeReason) -> Result<(), String> {
        let gate = self.gate.lock();
        let mut poisoned = gate.is_err();
        let _gate = gate.unwrap_or_else(|error| error.into_inner());
        self.stopping.store(true, Ordering::Release);
        let reasons = self.reason.lock();
        poisoned |= reasons.is_err();
        reasons.unwrap_or_else(|error| error.into_inner()).get_or_insert(reason);
        let controls = self.control.lock();
        poisoned |= controls.is_err();
        if let Some(control) = controls.unwrap_or_else(|error| error.into_inner()).as_ref() {
            control.cancelled.store(true, Ordering::Release);
        }
        if poisoned { return Err("CLIENT_CAPABILITY_LIFETIME_POISONED".into()); }
        Ok(())
    }
}

impl MobileAgentCapabilityRuntime {
    pub fn start<R: Runtime>(&self, app: AppHandle<R>) -> Result<CapabilityStatus, String> {
        let _lifecycle = self.lifecycle.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?;
        self.stop_inner(ClientCapabilityLeaseRevokeReason::WorkerShutdown)?;
        if executor::contracts().is_empty() { return Ok(CapabilityStatus::default()); }
        let identity = identity::NativeIdentity::admit(app)?;
        let stores = identity.scope.capabilities.open(identity.session.device_id())
            .map_err(|error| error.to_string())?;
        let lifetime = Arc::new(WorkerLifetime::default());
        lifetime.status.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?.active = true;
        let shared = lifetime.clone();
        let task = std::thread::Builder::new().name("mobile-agent-capability".into())
            .spawn(move || worker::run(identity, stores, shared))
            .map_err(|_| "CLIENT_CAPABILITY_WORKER_UNAVAILABLE")?;
        let worker = Worker { lifetime, task: Some(task) };
        *self.active.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")? = Some(worker);
        self.status()
    }

    /// Fence first; drain before the original reliability close/reset owner.
    pub fn stop(&self, reason: ClientCapabilityLeaseRevokeReason) -> Result<(), String> {
        let _lifecycle = self.lifecycle.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?;
        self.stop_inner(reason)
    }

    fn stop_inner(&self, reason: ClientCapabilityLeaseRevokeReason) -> Result<(), String> {
        let worker = {
            let mut active = self.active.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?;
            if let Some(worker) = active.as_ref() { worker.lifetime.stop(reason)?; }
            active.take()
        };
        if let Some(mut worker) = worker {
            worker.drain()?;
        }
        Ok(())
    }

    pub fn fence(&self) -> Result<(), String> {
        if let Some(worker) = self.active.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?.as_ref() {
            worker.lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown)?;
        }
        Ok(())
    }

    pub fn status(&self) -> Result<CapabilityStatus, String> {
        match self.active.lock().map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED")?.as_ref() {
            Some(worker) => worker.lifetime.status.lock()
                .map(|status| status.clone()).map_err(|_| "CLIENT_CAPABILITY_LIFETIME_POISONED".into()),
            None => Ok(CapabilityStatus::default()),
        }
    }
}

impl Drop for MobileAgentCapabilityRuntime {
    fn drop(&mut self) {
        // Explicit App Exit breaks the AppHandle/managed-runtime retention;
        // this also drains construction/unwind paths without detaching work.
        self.active.get_mut().unwrap_or_else(|error| error.into_inner()).take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn fencing_cancels_current_dispatch_without_changing_original_lease_identity() {
        let lifetime = WorkerLifetime::default();
        lifetime.revision.store(19, Ordering::Release);
        lifetime.expiry.store(45_000, Ordering::Release);
        let control = Arc::new(ExecutionControl::default());
        *lifetime.control.lock().unwrap() = Some(control.clone());
        lifetime.stop(ClientCapabilityLeaseRevokeReason::UserLogout).unwrap();
        lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown).unwrap();
        assert!(control.cancelled.load(Ordering::Acquire));
        assert!(lifetime.stopping.load(Ordering::Acquire));
        assert_eq!(lifetime.revision.load(Ordering::Acquire), 19);
        assert_eq!(lifetime.expiry.load(Ordering::Acquire), 45_000);
        assert_eq!(*lifetime.reason.lock().unwrap(), Some(ClientCapabilityLeaseRevokeReason::UserLogout));
    }

    #[test]
    fn scope_stop_waits_for_owned_worker_settlement_before_releasing_it() {
        let runtime = Arc::new(MobileAgentCapabilityRuntime::default());
        let lifetime = Arc::new(WorkerLifetime::default());
        let worker_lifetime = lifetime.clone();
        let (settle, ready) = mpsc::channel();
        let (entered, started) = mpsc::channel();
        let task = std::thread::spawn(move || {
            entered.send(()).unwrap();
            ready.recv().unwrap();
            assert!(worker_lifetime.stopping.load(Ordering::Acquire));
        });
        *runtime.active.lock().unwrap() = Some(Worker { lifetime, task: Some(task) });
        started.recv().unwrap();
        runtime.fence().unwrap();
        let closer = runtime.clone();
        let (finished, completion) = mpsc::channel();
        let closing = std::thread::spawn(move || {
            closer.stop(ClientCapabilityLeaseRevokeReason::UserLogout).unwrap();
            finished.send(()).unwrap();
        });
        assert!(completion.try_recv().is_err());
        settle.send(()).unwrap();
        closing.join().unwrap();
        completion.recv().unwrap();
        assert!(!runtime.status().unwrap().active);
    }

    #[test]
    fn runtime_drop_cancels_and_joins_its_worker() {
        let runtime = MobileAgentCapabilityRuntime::default();
        let lifetime = Arc::new(WorkerLifetime::default());
        let current = lifetime.clone();
        let control = Arc::new(ExecutionControl::default());
        *lifetime.control.lock().unwrap() = Some(control.clone());
        let (finished, completion) = mpsc::channel();
        let task = std::thread::spawn(move || {
            while !current.stopping.load(Ordering::Acquire) {
                std::thread::park_timeout(std::time::Duration::from_millis(10));
            }
            finished.send(()).unwrap();
        });
        *runtime.active.lock().unwrap() = Some(Worker { lifetime, task: Some(task) });
        drop(runtime);
        assert!(control.cancelled.load(Ordering::Acquire));
        completion.try_recv().unwrap();
    }

    #[test]
    fn poisoned_retirement_gate_still_closes_native_admission_and_cancels() {
        let lifetime = Arc::new(WorkerLifetime::default());
        let control = Arc::new(ExecutionControl::default());
        *lifetime.control.lock().unwrap() = Some(control.clone());
        let failed = lifetime.clone();
        assert!(std::thread::spawn(move || {
            let _gate = failed.gate.lock().unwrap();
            panic!("interrupted submission");
        }).join().is_err());
        assert!(lifetime.stop(ClientCapabilityLeaseRevokeReason::WorkerShutdown).is_err());
        assert!(lifetime.stopping.load(Ordering::Acquire));
        assert!(control.cancelled.load(Ordering::Acquire));
    }
}

pub(super) fn now_ms() -> Result<i64, String> {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .ok().and_then(|duration| i64::try_from(duration.as_millis()).ok())
        .ok_or_else(|| "CLIENT_CAPABILITY_CLOCK_UNAVAILABLE".into())
}
