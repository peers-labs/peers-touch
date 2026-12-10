//! Pipe-only worker failures exercise the real pinned Cua cleanup owner.
//! No AppKit, OS permission, or native input is initialized.
use super::*;
use cua_driver_sdk::{
    ConfiguredDriverOptions, CuaDriver, PrivateWorkerOptions, RuntimeAuthorizationOptions,
    SessionPermissionMode,
};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::time::{Duration, Instant};

pub(super) struct WorkerFixture(PathBuf);

impl WorkerFixture {
    pub(super) fn new() -> Self {
        Self::from_source(include_str!("testdata/retirement_worker.py"))
    }

    pub(super) fn from_source(source: &str) -> Self {
        let root = std::env::temp_dir().join(format!("computer-retirement-{}", ulid::Ulid::new()));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("worker.py");
        std::fs::write(&path, source).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        Self(root)
    }

    pub(super) fn session(&self, turn_id: &str) -> Arc<session::ComputerSession> {
        let request = ClientCapabilityRequest {
            target_device_id: "device".into(),
            capability_session_id: "capability".into(),
            conversation_id: "conversation".into(),
            turn_id: turn_id.into(),
            attempt_id: "attempt".into(),
            ..Default::default()
        };
        self.session_for(&request)
    }

    pub(super) fn calls(&self) -> Vec<serde_json::Value> {
        std::fs::read_to_string(self.0.join("calls.jsonl")).unwrap_or_default()
            .lines().map(|line| serde_json::from_str(line).unwrap()).collect()
    }

    pub(super) fn session_for(&self, request: &ClientCapabilityRequest) -> Arc<session::ComputerSession> {
        let driver = CuaDriver::create_private_worker(PrivateWorkerOptions {
            binary_path: self.0.join("worker.py").to_string_lossy().into_owned(),
            host_bundle_id: "test.peers.computer-retirement".into(),
            startup_timeout_ms: Some(5_000),
            shutdown_timeout_ms: Some(100),
            configured_driver: ConfiguredDriverOptions {
                claude_code_compatibility: false,
                authorization: RuntimeAuthorizationOptions {
                    allowed_modes: vec![SessionPermissionMode::Standard],
                    compatibility_mode: SessionPermissionMode::Standard,
                    compatibility_capability_manifest_path: None,
                    compatibility_bounded_manifest_path: None,
                    unrestricted_acknowledged: false,
                    max_session_ttl_seconds: 1_800,
                    max_idle_ttl_seconds: 300,
                },
            },
            environment: Vec::new(),
            inherit_stderr: false,
        }).unwrap();
        Arc::new(session::ComputerSession::from_driver(
            session::TaskScope::from_request(request, &request.target_device_id).unwrap(), driver,
        ).unwrap())
    }

    pub(super) fn assert_reaped(&self) {
        let pid = std::fs::read_to_string(self.0.join("pid")).unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            // Observes disappearance without waitpid, so this test cannot reap
            // a child and accidentally repair production cleanup.
            let status = std::process::Command::new("ps")
                .args(["-p", pid.trim(), "-o", "stat="]).output().unwrap();
            if status.status.code() == Some(1) && status.stdout.is_empty() {
                return;
            }
            assert!(Instant::now() < deadline, "Cua failed to reap its owned worker");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for WorkerFixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn last_owner_during_registry_snapshot_retires_only_after_registry_unlock() {
    let fixture = WorkerFixture::new();
    let native = fixture.session("registry-drop-turn");
    let actor = format!("ptid:registry-drop-{}", ulid::Ulid::new());
    let bridge = ComputerUseBridge::new(&actor, "device", None).unwrap();
    let request = ClientCapabilityRequest {
        target_device_id: "device".into(), capability_session_id: "capability".into(),
        conversation_id: "conversation".into(), turn_id: "registry-drop-turn".into(),
        attempt_id: "attempt".into(), ..Default::default()
    };
    bridge.sessions.lock().unwrap().insert(
        session::TaskScope::from_request(&request, "device").unwrap(), native.clone(),
    );
    let retained = Arc::new(std::sync::Barrier::new(2));
    let released = Arc::new(std::sync::Barrier::new(2));
    let (sender, receiver) = std::sync::mpsc::channel();
    let worker_retained = retained.clone();
    let worker_released = released.clone();
    let worker = std::thread::spawn(move || {
        // This is the exact owner collection used by snapshots and tray sync.
        let owners = retained_bridges().unwrap();
        worker_retained.wait();
        worker_released.wait();
        drop(bridges().lock().unwrap());
        let owner = owners.iter().find(|owner| owner.actor_ptid == actor).unwrap();
        assert_eq!(owner.snapshots().unwrap()[0].state, "ready");
        drop(owners);
        sender.send(()).unwrap();
    });
    retained.wait();
    drop(bridge);
    assert_eq!(native.snapshot().unwrap().state, "ready");
    released.wait();
    receiver.recv_timeout(Duration::from_secs(5)).expect("last-owner retirement deadlocked");
    worker.join().unwrap();
    assert!(native.retires_turn("registry-drop-turn"));
    fixture.assert_reaped();
}

#[test]
fn failed_shutdown_is_fenced_until_settlement_then_releases_capacity() {
    let bridge = ComputerUseBridge::new("ptid:test", "device", None).unwrap();
    let mut fixtures = Vec::new();
    let mut originals = Vec::new();
    for index in 0..4 {
        let fixture = WorkerFixture::new();
        let native = fixture.session(&format!("turn-{index}"));
        let snapshot = native.stop("user_stop").unwrap();
        assert_eq!(snapshot.state, "stop_unconfirmed");
        assert!(snapshot.error.is_some());
        assert!(native.retires_turn(&format!("turn-{index}")));
        // Repeated Stop preserves the original error instead of calling the
        // already-latched SDK and replacing it with a generic Shutdown error.
        assert_eq!(native.stop("user_stop").unwrap().error, snapshot.error);
        let request = ClientCapabilityRequest {
            target_device_id: "device".into(), capability_session_id: "capability".into(),
            conversation_id: "conversation".into(), turn_id: format!("turn-{index}"),
            attempt_id: "attempt".into(), ..Default::default()
        };
        bridge.sessions.lock().unwrap().insert(
            session::TaskScope::from_request(&request, "device").unwrap(), native.clone(),
        );
        fixtures.push(fixture);
        originals.push(native);
    }
    assert_eq!(bridge.sessions.lock().unwrap().len(), 4);
    for index in 0..4 {
        bridge.end_turn(&format!("turn-{index}"));
        bridge.end_turn(&format!("turn-{index}"));
    }
    assert!(bridge.sessions.lock().unwrap().is_empty());
    for (fixture, original) in fixtures.iter().zip(&originals) {
        assert_eq!(original.snapshot().unwrap().state, "stop_unconfirmed");
        fixture.assert_reaped();
    }
    let next = WorkerFixture::new();
    let native = next.session("next-turn");
    assert!(!native.retires_turn("next-turn"));
    let request = ClientCapabilityRequest {
        target_device_id: "device".into(), capability_session_id: "capability".into(),
        conversation_id: "conversation".into(), turn_id: "next-turn".into(),
        attempt_id: "attempt".into(), ..Default::default()
    };
    bridge.sessions.lock().unwrap().insert(
        session::TaskScope::from_request(&request, "device").unwrap(), native,
    );
    bridge.retire_sessions(|_| true, "resource_expired", false);
    bridge.retire_sessions(|_| true, "resource_expired", false);
    assert!(bridge.sessions.lock().unwrap().is_empty());
    next.assert_reaped();
}
