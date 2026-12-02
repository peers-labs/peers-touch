#[path = "../src/infrastructure/runtime_diagnostics/mod.rs"]
mod runtime_diagnostics;

use runtime_diagnostics::{initialize, InvocationContext};
use runtime_diagnostics::request::RequestObservation;
use std::{fs, io::{self, Cursor, Read}};

#[test]
fn request_terminal_records_follow_actual_body_reads_and_owned_worker_context() {
    let root = std::env::temp_dir().join(format!("peers-request-test-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let recorder = initialize(&root, "request-test").unwrap();
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert("x-peers-operation-id", "origin-event".parse().unwrap());
    headers.insert("x-peers-command-id", "async-command".parse().unwrap());
    let context = InvocationContext::from_headers(&headers);
    std::thread::spawn(move || context.run(|| {
        let mut headers = reqwest::header::HeaderMap::new();
        let observation = RequestObservation::start(&mut headers, "GET");
        assert!(uuid::Uuid::parse_str(headers["x-request-id"].to_str().unwrap()).is_ok());
        let mut body = observation.headers(200, Box::new(Cursor::new(b"private-body".to_vec())));
        assert_eq!(body.read(&mut []).unwrap(), 0); // not EOF
        let mut bytes = Vec::new();
        body.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"private-body");
        body.read(&mut [0; 1]).unwrap(); // EOF must not duplicate the terminal
    })).join().unwrap();
    assert_eq!(runtime_diagnostics::current_operation(), None);
    assert_eq!(runtime_diagnostics::current_command(), None);

    struct Failed;
    impl Read for Failed {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::new(io::ErrorKind::TimedOut, "private failure"))
        }
    }
    let mut headers = reqwest::header::HeaderMap::new();
    let mut failed = RequestObservation::start(&mut headers, "POST").headers(200, Box::new(Failed));
    assert!(failed.read(&mut [0; 1]).is_err());
    drop(failed);
    drop(RequestObservation::start(&mut headers, "GET").headers(403, Box::new(Cursor::new(vec![1]))));
    RequestObservation::start(&mut headers, "GET").transport_failed("cancelled");
    recorder.flush().unwrap();
    let text = fs::read_to_string(recorder.dir.join("timeline-0.jsonl")).unwrap();
    let rows: Vec<serde_json::Value> = text.lines().map(|row| serde_json::from_str(row).unwrap()).collect();
    let terminals: Vec<_> = rows.iter().filter(|row| row["kind"] == "station_request_completed").collect();
    assert_eq!(terminals.len(), 4);
    for outcome in ["body_completed", "body_failed", "body_abandoned", "transport_failed"] {
        assert_eq!(terminals.iter().filter(|row| row["fields"]["outcome"] == outcome).count(), 1);
    }
    assert_eq!(terminals[0]["fields"]["operationId"], "origin-event");
    assert_eq!(terminals[0]["fields"]["commandId"], "async-command");
    assert_eq!(terminals[0]["fields"]["bytesReceived"], 12);
    assert!(!text.contains("private-body"));
    assert!(!text.contains("private failure"));
    recorder.stop();
    fs::remove_dir_all(root).unwrap();
}
