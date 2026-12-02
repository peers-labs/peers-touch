//! Observe transport and body lifetimes without buffering or retaining payloads.
use super::{current_command, current_operation, record};
use reqwest::header::{HeaderMap, HeaderValue};
use serde_json::json;
use std::io::{self, Read};
use std::time::Instant;

pub struct RequestObservation {
    id: String,
    operation: Option<String>,
    command: Option<String>,
    started: Instant,
}

impl RequestObservation {
    pub fn start(headers: &mut HeaderMap, method: &str) -> Self {
        let observation = Self {
            id: uuid::Uuid::new_v4().to_string(),
            operation: current_operation(),
            command: current_command(),
            started: Instant::now(),
        };
        headers.insert("x-request-id", HeaderValue::from_str(&observation.id).expect("UUID header"));
        record("station_request_started", json!({
            "requestId": observation.id, "operationId": observation.operation,
            "commandId": observation.command, "method": method,
            "context": if observation.operation.is_some() { "LINKED" } else { "UNLINKED" },
        }));
        observation
    }

    pub fn headers(self, status: u16, body: Box<dyn Read + Send>) -> Box<dyn Read + Send> {
        record("station_response_headers", json!({
            "requestId": self.id, "operationId": self.operation, "commandId": self.command,
            "status": status, "elapsedMs": self.started.elapsed().as_millis(),
            "outcome": "headers_received",
        }));
        Box::new(ObservedBody { body, observation: self, status, bytes: 0, terminal: false })
    }

    pub fn transport_failed(self, reason: &'static str) {
        self.finish(None, 0, "transport_failed", Some(reason));
    }

    fn finish(&self, status: Option<u16>, bytes: u64, outcome: &str, reason: Option<&str>) {
        record("station_request_completed", json!({
            "requestId": self.id, "operationId": self.operation, "commandId": self.command,
            "status": status, "elapsedMs": self.started.elapsed().as_millis(),
            "bytesReceived": bytes, "outcome": outcome, "reason": reason,
        }));
    }
}

struct ObservedBody {
    body: Box<dyn Read + Send>,
    observation: RequestObservation,
    status: u16,
    bytes: u64,
    terminal: bool,
}

impl Read for ObservedBody {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let result = self.body.read(buffer);
        if let Ok(count) = result.as_ref() {
            self.bytes = self.bytes.saturating_add(*count as u64);
        }
        if !self.terminal && !buffer.is_empty() {
            let terminal = match &result {
                Ok(0) => Some(("body_completed", None)),
                // read_to_end retries interrupted reads; they are not terminal.
                Err(error) if error.kind() != io::ErrorKind::Interrupted =>
                    Some(("body_failed", Some(format!("{:?}", error.kind())))),
                _ => None,
            };
            if let Some((outcome, reason)) = terminal {
                self.terminal = true;
                self.observation.finish(Some(self.status), self.bytes, outcome, reason.as_deref());
            }
        }
        result
    }
}

impl Drop for ObservedBody {
    fn drop(&mut self) {
        if !self.terminal {
            self.observation.finish(Some(self.status), self.bytes, "body_abandoned", None);
        }
    }
}
