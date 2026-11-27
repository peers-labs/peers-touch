use serde_json::{json, Value};
use fs2::FileExt;
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, Receiver, SyncSender, TrySendError},
        Arc, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub const QUEUE_CAPACITY: usize = 512;
pub const EVENT_LIMIT: usize = 4096;
pub const FILE_LIMIT: u64 = 2 * 1024 * 1024;
pub const FILE_COUNT: usize = 4;
pub const RUN_COUNT: usize = 3;
static RECORDER: OnceLock<Arc<Recorder>> = OnceLock::new();

enum Message {
    Event(Value),
    Flush(SyncSender<()>),
    Stop,
}

pub struct Recorder {
    queue: SyncSender<Message>,
    pub dir: PathBuf,
    pub run_id: String,
    started: Instant,
    dropped: AtomicU64,
    write_failures: AtomicU64,
    written: AtomicU64,
    stopped: AtomicBool,
    detailed: AtomicBool,
    unavailable_reason: Option<String>,
    _lease: Option<File>,
}

pub fn initialize(logs: &Path, profile: &str) -> Result<Arc<Recorder>, String> {
    if let Some(recorder) = RECORDER.get() {
        return Ok(recorder.clone());
    }
    let base = logs.join("diagnostics");
    private_directory(&base).map_err(|e| e.to_string())?;
    let run_id = ulid::Ulid::new().to_string();
    let dir = base.join(&run_id);
    private_directory(&dir).map_err(|e| e.to_string())?;
    write_private(&dir.join("writer.lock"), &[]).map_err(|e| e.to_string())?;
    let lease = OpenOptions::new().read(true).write(true).open(dir.join("writer.lock"))
        .map_err(|e| e.to_string())?;
    lease.try_lock_exclusive().map_err(|e| e.to_string())?;
    let (queue, receiver) = sync_channel(QUEUE_CAPACITY);
    let recorder = Arc::new(Recorder {
        queue, dir, run_id, started: Instant::now(),
        dropped: AtomicU64::new(0), write_failures: AtomicU64::new(0),
        written: AtomicU64::new(0), stopped: AtomicBool::new(false),
        detailed: AtomicBool::new(std::env::var("PT_DIAGNOSTICS_MODE").as_deref() == Ok("detailed")),
        unavailable_reason: None, _lease: Some(lease),
    });
    let manifest = json!({
        "schemaVersion": 1, "runId": recorder.run_id, "profile": profile,
        "pid": std::process::id(), "startedAtMs": wall_ms(),
        "buildSourceCommit": option_env!("PT_BUILD_SOURCE_COMMIT").unwrap_or("unknown"),
        "sourceProof": "external-runtime-owner-required",
        "budget": {"queueEvents": QUEUE_CAPACITY, "eventBytes": EVENT_LIMIT,
            "fileBytes": FILE_LIMIT, "filesPerRun": FILE_COUNT, "retainedInactiveRuns": RUN_COUNT - 1,
            "liveRuns": "protected-by-writer-lease"},
        "evidenceLimits": ["async-command-context-not-propagated", "webview-internal-stack-unavailable",
            "whole-process-suspension-unobservable", "minidump-not-enabled",
            "station-logs-require-separate-query", "raw-business-logs-excluded"]
    });
    write_private(&recorder.dir.join("manifest.json"), &serde_json::to_vec_pretty(&manifest).unwrap())
        .map_err(|e| e.to_string())?;
    let worker = recorder.clone();
    std::thread::Builder::new().name("runtime-diagnostic-writer".into())
        .spawn(move || write_loop(&worker, receiver)).map_err(|e| e.to_string())?;
    RECORDER.set(recorder.clone()).map_err(|_| "diagnostics already initialized")?;
    // Only this owner's closed, ULID-named run directories may be retired.
    retire_runs(&base, &recorder.run_id);
    Ok(recorder)
}

impl Recorder {
    pub fn unavailable(logs: &Path, reason: String) -> Arc<Self> {
        let (queue, _receiver) = sync_channel(1);
        let recorder = Arc::new(Self {
            queue, dir: logs.join("diagnostics"), run_id: ulid::Ulid::new().to_string(),
            started: Instant::now(), dropped: AtomicU64::new(0),
            write_failures: AtomicU64::new(1), written: AtomicU64::new(0),
            stopped: AtomicBool::new(false), detailed: AtomicBool::new(false),
            unavailable_reason: Some(reason), _lease: None,
        });
        let _ = RECORDER.set(recorder.clone());
        recorder
    }

    pub fn record(&self, kind: &str, fields: Value) {
        let event = json!({"kind": kind, "fields": fields, "wallTimeMs": wall_ms(),
            "monotonicMs": self.started.elapsed().as_millis(), "runId": self.run_id});
        if self.stopped.load(Ordering::Relaxed)
            || serde_json::to_vec(&event).map_or(true, |bytes| bytes.len() > EVENT_LIMIT)
        {
            self.dropped.fetch_add(1, Ordering::Relaxed);
            return;
        }
        match self.queue.try_send(Message::Event(event)) {
            Ok(()) => {}
            Err(TrySendError::Full(_) | TrySendError::Disconnected(_)) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    pub fn status(&self) -> Value {
        json!({"runId": self.run_id, "directory": self.dir,
            "mode": if self.detailed.load(Ordering::Relaxed) {"detailed"} else {"basic"},
            "state": if self.stopped.load(Ordering::Relaxed) {"STOPPED"}
                else if self.write_failures.load(Ordering::Relaxed) > 0
                    || self.dropped.load(Ordering::Relaxed) > 0 {"DEGRADED"} else {"ACTIVE"},
            "written": self.written.load(Ordering::Relaxed),
            "dropped": self.dropped.load(Ordering::Relaxed),
            "writeFailures": self.write_failures.load(Ordering::Relaxed),
            "reason": self.unavailable_reason,
            "cloudUpload": false,
            "nativeStacks": if cfg!(target_os = "macos") {"sample-on-stall"} else {"UNSUPPORTED"},
            "minidump": "DISABLED"})
    }

    pub fn set_detailed(&self, enabled: bool) {
        self.detailed.store(enabled, Ordering::Relaxed);
        self.record("mode_changed", json!({"mode": if enabled {"detailed"} else {"basic"}}));
    }

    pub fn detailed(&self) -> bool {
        self.detailed.load(Ordering::Relaxed)
    }

    /// Called only by worker/export/shutdown paths, never by the native input thread.
    pub fn flush(&self) -> Result<(), String> {
        let (tx, rx) = sync_channel(1);
        self.queue.try_send(Message::Flush(tx)).map_err(|_| "diagnostic writer queue unavailable")?;
        rx.recv_timeout(Duration::from_secs(2)).map_err(|_| "diagnostic writer flush timed out")?;
        Ok(())
    }

    pub fn stop(&self) {
        let _ = self.flush();
        self.stopped.store(true, Ordering::Relaxed);
        let _ = self.queue.try_send(Message::Stop);
    }
}

pub fn record(kind: &str, fields: Value) {
    if let Some(recorder) = RECORDER.get() {
        recorder.record(kind, fields);
    }
}

pub fn status() -> Value {
    RECORDER.get().map_or(json!({"state": "DISABLED", "reason": "not_initialized"}),
        |recorder| recorder.status())
}

pub(crate) fn wall_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()
}

pub(crate) fn private_directory(path: &Path) -> std::io::Result<()> {
    if path.symlink_metadata().is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(std::io::Error::other("diagnostic directory is a symlink"));
    }
    fs::create_dir_all(path)?;
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)
}

pub(crate) fn read_bounded(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let metadata = path.symlink_metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > limit {
        return Err("diagnostic item is not a bounded regular file".into());
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(|e| e.to_string())?;
    let opened = file.metadata().map_err(|e| e.to_string())?;
    if !opened.is_file() || opened.len() > limit {
        return Err("diagnostic item changed to an unbounded or non-regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit { return Err("diagnostic item grew beyond its byte budget".into()); }
    Ok(bytes)
}

fn publish_status(recorder: &Recorder) -> std::io::Result<()> {
    let temporary = recorder.dir.join("status.tmp");
    if temporary.exists() { fs::remove_file(&temporary)?; }
    write_private(&temporary, &serde_json::to_vec_pretty(&recorder.status())?)?;
    fs::rename(temporary, recorder.dir.join("status.json"))
}

fn write_loop(recorder: &Recorder, receiver: Receiver<Message>) {
    let mut index = 0;
    let mut bytes = 0;
    let mut file: Option<File> = None;
    let mut last_status = Instant::now();
    loop {
        let message = receiver.recv_timeout(Duration::from_secs(1));
        match message {
            Ok(Message::Event(event)) => {
                let result = (|| -> std::io::Result<()> {
                    let mut encoded = serde_json::to_vec(&event)?;
                    encoded.push(b'\n');
                    if file.is_none() || bytes + encoded.len() as u64 > FILE_LIMIT {
                        file = None;
                        let path = recorder.dir.join(format!("timeline-{index}.jsonl"));
                        if path.exists() { fs::remove_file(&path)?; }
                        write_private(&path, &[])?;
                        file = Some(OpenOptions::new().append(true).open(path)?);
                        index = (index + 1) % FILE_COUNT;
                        bytes = 0;
                    }
                    file.as_mut().unwrap().write_all(&encoded)?;
                    bytes += encoded.len() as u64;
                    recorder.written.fetch_add(1, Ordering::Relaxed);
                    Ok(())
                })();
                if result.is_err() {
                    recorder.write_failures.fetch_add(1, Ordering::Relaxed);
                    file = None;
                }
                if last_status.elapsed() >= Duration::from_secs(1) {
                    if publish_status(recorder).is_err() {
                        recorder.write_failures.fetch_add(1, Ordering::Relaxed);
                    }
                    last_status = Instant::now();
                }
            }
            Ok(Message::Flush(reply)) => {
                if let Some(file) = file.as_mut() {
                    if file.flush().is_err() { recorder.write_failures.fetch_add(1, Ordering::Relaxed); }
                }
                if publish_status(recorder).is_err() {
                    recorder.write_failures.fetch_add(1, Ordering::Relaxed);
                }
                let _ = reply.try_send(());
            }
            Ok(Message::Stop) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                let _ = publish_status(recorder);
                break;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if publish_status(recorder).is_err() {
                    recorder.write_failures.fetch_add(1, Ordering::Relaxed);
                }
            }
        }
    }
}

fn retire_runs(base: &Path, current: &str) {
    let Ok(entries) = fs::read_dir(base) else { return; };
    let mut closed: Vec<_> = entries.filter_map(Result::ok).filter(|entry| {
        let name = entry.file_name().to_string_lossy().into_owned();
        name != current && name.parse::<ulid::Ulid>().is_ok()
            && entry.file_type().is_ok_and(|kind| kind.is_dir())
            && read_bounded(&entry.path().join("manifest.json"), 64 * 1024).ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                .is_some_and(|v| v["schemaVersion"] == 1 && v["runId"] == name)
    }).filter_map(|entry| {
        let lock_path = entry.path().join("writer.lock");
        if !lock_path.symlink_metadata().is_ok_and(|m| m.is_file() && !m.file_type().is_symlink()) {
            return None;
        }
        let lease = OpenOptions::new().read(true).write(true).open(lock_path).ok()?;
        if lease.try_lock_exclusive().is_err() { return None; }
        Some((entry, lease))
    }).collect();
    closed.sort_by_key(|(entry, _)| entry.file_name());
    let remove = closed.len().saturating_sub(RUN_COUNT - 1);
    for (entry, _lease) in closed.into_iter().take(remove) {
        let _ = fs::remove_dir_all(entry.path());
    }
}
