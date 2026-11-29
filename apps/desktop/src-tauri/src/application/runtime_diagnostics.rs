//! Product-owned observation lifecycle. No business recovery or proof authority.
use crate::infrastructure::runtime_diagnostics::{self as records, Recorder};
use serde_json::{json, Value};
use std::{
    io::Write,
    sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Arc, OnceLock},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Wry};

const INTERVAL: Duration = Duration::from_secs(1);
const STALL_MS: u64 = 3_000;
const RESUME_GRACE_MS: u64 = 8_000;
static OBSERVER: OnceLock<Arc<Observer>> = OnceLock::new();

struct Observer {
    started: Instant,
    main_ack: AtomicU64,
    js_ack: AtomicU64,
    js_visible: AtomicBool,
    foreground: AtomicBool,
    grace_until: AtomicU64,
    stop: AtomicBool,
    main_pending: AtomicBool,
    sample_pending: AtomicBool,
    available: AtomicBool,
}

impl Observer {
    fn now(&self) -> u64 { self.started.elapsed().as_millis() as u64 }
    fn reset(&self) {
        let now = self.now();
        self.main_ack.store(now, Ordering::Relaxed);
        self.js_ack.store(now, Ordering::Relaxed);
        self.grace_until.store(now + RESUME_GRACE_MS, Ordering::Relaxed);
    }
}

pub fn start(app: &AppHandle<Wry>, recorder: Arc<Recorder>) {
    let observer = Arc::new(Observer {
        started: Instant::now(), main_ack: AtomicU64::new(0), js_ack: AtomicU64::new(0),
        js_visible: AtomicBool::new(false), foreground: AtomicBool::new(false),
        grace_until: AtomicU64::new(RESUME_GRACE_MS), stop: AtomicBool::new(false),
        main_pending: AtomicBool::new(false),
        sample_pending: AtomicBool::new(false),
        available: AtomicBool::new(true),
    });
    if OBSERVER.set(observer.clone()).is_err() { return; }
    let app = app.clone();
    let launch_owner = observer.clone();
    let launched = std::thread::Builder::new().name("runtime-response-observer".into()).spawn(move || {
        let mut previous = observer.now();
        let mut outstanding = false;
        let mut captured = 0;
        let mut last_capture = 0;
        loop {
            std::thread::sleep(INTERVAL);
            if observer.stop.load(Ordering::Relaxed) { break; }
            let now = observer.now();
            if now.saturating_sub(previous) > STALL_MS {
                // A delayed observer cannot distinguish OS sleep/process suspension.
                observer.reset();
                records::record("observation_gap", json!({"gapMs": now - previous,
                    "reason": "sleep_or_process_suspension_unknown"}));
            }
            previous = now;
            let main_age = now.saturating_sub(observer.main_ack.load(Ordering::Relaxed));
            let js_age = now.saturating_sub(observer.js_ack.load(Ordering::Relaxed));
            let observing = observer.foreground.load(Ordering::Relaxed)
                || observer.js_visible.load(Ordering::Relaxed);
            let stalled = observing && now > observer.grace_until.load(Ordering::Relaxed)
                && (main_age > STALL_MS || js_age > STALL_MS);
            if stalled && !outstanding {
                outstanding = true;
                records::record("suspected_stall", json!({"mainAckAgeMs": main_age,
                    "jsAckAgeMs": js_age, "thresholdMs": STALL_MS,
                    "reason": "response_probe_timeout", "attribution": "UNPROVEN"}));
                if captured < 3 && (last_capture == 0 || now - last_capture >= 30_000) {
                    // Detailed native sampling is explicit. Basic mode still preserves
                    // the timeline and both response ages.
                    if recorder.detailed() {
                        let path = recorder.dir.join(format!("native-stack-{captured}.txt"));
                        let target = recorder.clone();
                        let sampled_observer = observer.clone();
                        observer.sample_pending.store(true, Ordering::Relaxed);
                        captured += 1;
                        last_capture = now;
                        let launched = std::thread::Builder::new().name("native-stack-capture".into()).spawn(move || {
                            let _ = target.flush();
                            let result = records::sampler::sample_current_process(&path);
                            records::record("native_stack_capture", match result {
                                Ok(()) => json!({"state": "CAPTURED", "file": path.file_name(),
                                    "pid": std::process::id(), "scope": "native-process-only"}),
                                Err(reason) => json!({"state": "FAILED", "reason": reason}),
                            });
                            sampled_observer.sample_pending.store(false, Ordering::Relaxed);
                        });
                        if let Err(error) = launched {
                            observer.sample_pending.store(false, Ordering::Relaxed);
                            records::record("native_stack_capture",
                                json!({"state": "FAILED", "reason": error.to_string()}));
                        }
                    } else {
                        records::record("native_stack_capture",
                            json!({"state": "DISABLED", "reason": "basic_mode"}));
                    }
                } else {
                    records::record("native_stack_capture", json!({"state": "SKIPPED",
                        "reason": if captured >= 3 {"run_budget_exhausted"} else {"rate_limited"}}));
                }
            } else if !stalled && outstanding {
                outstanding = false;
                records::record("response_recovered", json!({"mainAckAgeMs": main_age,
                    "jsAckAgeMs": js_age}));
            }
            // Keep one probe outstanding; never flood a blocked main queue.
            if !observer.main_pending.swap(true, Ordering::Relaxed) {
                let target = observer.clone();
                if app.run_on_main_thread(move || {
                    target.main_ack.store(target.now(), Ordering::Relaxed);
                    target.main_pending.store(false, Ordering::Relaxed);
                }).is_err() {
                    observer.main_pending.store(false, Ordering::Relaxed);
                    records::record("main_probe_failed", json!({"reason": "main_queue_unavailable"}));
                }
            }
        }
        recorder.stop();
    });
    if let Err(error) = launched {
        launch_owner.available.store(false, Ordering::Relaxed);
        records::record("observer_failed", json!({"reason": error.to_string()}));
    }
}

pub fn heartbeat(visible: bool) {
    if let Some(observer) = OBSERVER.get() {
        let changed = observer.js_visible.swap(visible, Ordering::Relaxed) != visible;
        observer.js_ack.store(observer.now(), Ordering::Relaxed);
        if changed {
            observer.reset();
            records::record("observation_context_changed", json!({"jsVisible": visible}));
        }
    }
}

pub fn foreground(focused: bool) {
    if let Some(observer) = OBSERVER.get() {
        if observer.foreground.swap(focused, Ordering::Relaxed) != focused {
            observer.reset();
            records::record("observation_context_changed", json!({"foreground": focused}));
        }
    }
}

pub fn resume() {
    if let Some(observer) = OBSERVER.get() { observer.reset(); }
    records::record("runtime_resumed", json!({"graceMs": RESUME_GRACE_MS}));
}

#[cfg(feature = "acceptance-webdriver")]
pub fn begin_acceptance_fault(kind: &str) {
    if let Some(observer) = OBSERVER.get() {
        observer.grace_until.store(observer.now(), Ordering::Relaxed);
    }
    records::record("acceptance_fault", json!({"kind": kind, "bounded": true,
        "observation": snapshot()["observation"]}));
}

pub fn stop() {
    if let Some(observer) = OBSERVER.get() { observer.stop.store(true, Ordering::Relaxed); }
}

pub fn snapshot() -> Value {
    let mut result = records::status();
    if let Some(observer) = OBSERVER.get() {
        result["observation"] = json!({"mainAckAgeMs": observer.now()
                .saturating_sub(observer.main_ack.load(Ordering::Relaxed)),
            "jsAckAgeMs": observer.now().saturating_sub(observer.js_ack.load(Ordering::Relaxed)),
            "jsVisible": observer.js_visible.load(Ordering::Relaxed),
            "foreground": observer.foreground.load(Ordering::Relaxed),
            "nativeSamplingPending": observer.sample_pending.load(Ordering::Relaxed),
            "stallThresholdMs": STALL_MS, "resumeGraceMs": RESUME_GRACE_MS,
            "state": if observer.available.load(Ordering::Relaxed) {"ACTIVE"} else {"DEGRADED"}});
    }
    result
}

/// A separate invocation of the same executable exports already-saved records
/// before Profile, Station, windows, SDK or application locks are initialized.
pub fn export_cli() -> bool {
    let args: Vec<_> = std::env::args_os().collect();
    if args.get(1).is_none_or(|value| value != "--diagnostics-export") { return false; }
    if args.len() != 4 {
        let _ = writeln!(std::io::stderr().lock(),
            "usage: peers-touch-desktop --diagnostics-export RUN_DIRECTORY NEW_DIRECTORY");
        std::process::exit(2);
    }
    match records::export_run(std::path::Path::new(&args[2]), std::path::Path::new(&args[3])) {
        Ok(result) => {
            if let Err(error) = writeln!(std::io::stdout().lock(), "{result}") {
                let _ = writeln!(std::io::stderr().lock(), "diagnostic export failed: {error}");
                std::process::exit(1);
            }
        }
        Err(error) => {
            let _ = writeln!(std::io::stderr().lock(), "diagnostic export failed: {error}");
            std::process::exit(1);
        }
    }
    true
}
