#[path = "../src/infrastructure/runtime_diagnostics/mod.rs"]
mod runtime_diagnostics;

use runtime_diagnostics::*;
use serde_json::{json, Value};
use std::{fs, path::PathBuf, time::Duration};

struct Scratch(PathBuf);
impl Scratch {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("peers-diagnostics-test-{}", ulid::Ulid::new()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

#[test]
fn worker_context_is_restored_after_normal_nested_and_panicking_commands() {
    assert_eq!(current_operation(), None);
    assert_eq!(current_command(), None);
    with_operation(Some("outer".into()), || {
        assert_eq!(current_operation().as_deref(), Some("outer"));
        with_command(Some("command".into()), || {
            let _ = std::panic::catch_unwind(|| with_command(Some("failed".into()), || panic!("probe")));
            assert_eq!(current_command().as_deref(), Some("command"));
        });
        assert_eq!(current_command(), None);
        with_operation(Some("inner".into()), || assert_eq!(current_operation().as_deref(), Some("inner")));
        assert_eq!(current_operation().as_deref(), Some("outer"));
        let _ = std::panic::catch_unwind(|| with_operation(Some("failed".into()), || panic!("probe")));
        assert_eq!(current_operation().as_deref(), Some("outer"));
    });
    assert_eq!(current_operation(), None);
}

#[test]
fn recording_rotation_pressure_sdk_and_private_export_keep_explicit_limits() {
    let scratch = Scratch::new();
    let recorder = initialize(&scratch.0, "diagnostic-test").unwrap();
    assert_eq!(status()["cloudUpload"], false);
    recorder.set_detailed(true);
    assert!(recorder.detailed());
    let before = recorder.status()["dropped"].as_u64().unwrap();
    recorder.record("oversize", json!({"metadata": "x".repeat(5000)}));
    assert_eq!(recorder.status()["dropped"].as_u64().unwrap(), before + 1);

    let workers: Vec<_> = (0..8).map(|_| {
        let recorder = recorder.clone();
        std::thread::spawn(move || {
            for _ in 0..2000 { recorder.record("pressure", json!({"phase": "busy"})); }
        })
    }).collect();
    for worker in workers { worker.join().unwrap(); }
    // A full queue cannot turn a flush into an unbounded blocking send.
    for _ in 0..50 {
        if recorder.flush().is_ok() { break; }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(recorder.status()["dropped"].as_u64().unwrap() > before + 1);
    for _ in 0..100 {
        for _ in 0..32 { recorder.record("rotation", json!({"marker": "x".repeat(3000)})); }
        recorder.flush().unwrap();
    }
    let files: Vec<_> = fs::read_dir(&recorder.dir).unwrap().map(Result::unwrap)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("timeline-")).collect();
    assert_eq!(files.len(), 4);
    for file in files { assert!(file.metadata().unwrap().len() <= 2 * 1024 * 1024); }

    let (_guard, _plugin) = sdk::initialize();
    let _ = std::panic::catch_unwind(|| panic!("acceptance-diagnostic-private-value"));
    recorder.flush().unwrap();
    let exported = export_run(&recorder.dir, &scratch.0.join("export")).unwrap();
    let all = fs::read_dir(scratch.0.join("export")).unwrap().map(Result::unwrap)
        .filter(|entry| entry.file_name().to_string_lossy().ends_with(".jsonl"))
        .map(|entry| fs::read_to_string(entry.path()).unwrap()).collect::<String>();
    assert!(all.contains("sdk_error"));
    assert!(all.contains("\"source\":\"panic\""));
    assert!(!all.contains("acceptance-diagnostic-private-value"));
    assert!(exported["items"].as_array().unwrap().iter().any(|item| item["state"] == "MISSING"));
    assert!(export_run(&recorder.dir, &scratch.0.join("export")).is_err());
    assert!(export_run(&recorder.dir, &recorder.dir.join("nested")).is_err());
    #[cfg(unix)] {
        use std::os::unix::{fs::PermissionsExt, fs::symlink};
        assert_eq!(fs::metadata(&recorder.dir).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(scratch.0.join("export/manifest.json")).unwrap().permissions().mode() & 0o777, 0o600);
        symlink(scratch.0.join("export/manifest.json"), recorder.dir.join("native-stack-0.txt")).unwrap();
        let exported = export_run(&recorder.dir, &scratch.0.join("export-links")).unwrap();
        assert!(exported["items"].as_array().unwrap().iter()
            .any(|item| item["name"] == "native-stack-0.txt" && item["state"] == "FAILED"));
    }
    recorder.stop();
}

#[test]
fn corrupt_or_unrelated_directory_cannot_be_exported() {
    let scratch = Scratch::new();
    fs::write(scratch.0.join("manifest.json"), json!({"schemaVersion":1,"runId":"another-run"}).to_string()).unwrap();
    assert!(export_run(&scratch.0, &scratch.0.with_extension("export")).is_err());
    assert!(valid_id("abc_123-XYZ"));
    assert!(valid_metadata_id("language.select.zh-CN"));
    assert!(!valid_metadata_id("private value"));
    for value in ["", "../escape", "private value", &"x".repeat(81)] { assert!(!valid_id(value)); }
}
