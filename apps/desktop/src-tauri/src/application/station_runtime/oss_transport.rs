use super::{
    buffer_response, wire_request, ReplayPolicy, StationClient, StationClientError,
    StationClientErrorKind, StationRequestBody, StationResponse, StationTransportPolicy, TrafficClass,
};
use reqwest::{header, Method};
use std::io::Read;

const OSS_RANGE_LIMIT: usize = 64 * 1024;

fn invalid_original() -> StationClientError {
    StationClientError::new(
        StationClientErrorKind::InvalidResponse,
        "The Station original does not match the selected artifact or byte range.",
        None,
    )
}

impl StationClient {
    fn owned_oss_response(
        &self,
        token: &str,
        key: &str,
        checksum: &str,
        range: Option<(u64, u64)>,
    ) -> Result<StationResponse, StationClientError> {
        if checksum.len() != 64 || !checksum.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(invalid_original());
        }
        let query = [("key", key.to_string())];
        let (mut request, replay) = wire_request(
            Method::GET, "/sub-oss/file", Some(&query), Some(token),
            self.device_id().as_deref(), None, "application/octet-stream",
            StationRequestBody::Empty, StationTransportPolicy::TurnExecution,
            TrafficClass::Bulk, Some(ReplayPolicy::SafeRead),
        )?;
        request.headers.insert(header::IF_MATCH,
            format!("\"{checksum}\"").parse().map_err(|_| invalid_original())?);
        if let Some((first, last)) = range {
            request.headers.insert(header::RANGE,
                format!("bytes={first}-{last}").parse().map_err(|_| invalid_original())?);
        }
        let mut response = self.execute_raw(request)?;
        if !(200..300).contains(&response.status) {
            // Keep the original protocol/session error decoder with bounded
            // error bytes. Failed resource bodies are never exposed as content.
            response.body = Box::new(response.body.take(OSS_RANGE_LIMIT as u64));
            return Err(buffer_response("/sub-oss/file", response, &replay)
                .err().unwrap_or_else(invalid_original));
        }
        if response.headers.get(header::ETAG).and_then(|v| v.to_str().ok())
            != Some(format!("\"{checksum}\"").as_str()) {
            return Err(invalid_original());
        }
        Ok(response)
    }

    /// The original authenticated transport keeps ownership of the response
    /// reader; the consumer verifies original bytes at EOF before publishing.
    pub fn open_owned_oss_file(
        &self, token: &str, key: &str, checksum: &str, size: u64,
    ) -> Result<Box<dyn Read + Send>, StationClientError> {
        let response = self.owned_oss_response(token, key, checksum, None)?;
        if response.status != 200
            || response.headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok()) != Some(size) {
            return Err(invalid_original());
        }
        Ok(response.body)
    }

    pub fn read_owned_oss_file_range(
        &self, token: &str, key: &str, checksum: &str, size: u64, offset: u64, limit: usize,
    ) -> Result<Vec<u8>, StationClientError> {
        if limit == 0 || limit > OSS_RANGE_LIMIT || offset > size {
            return Err(invalid_original());
        }
        if offset == size { return Ok(Vec::new()); }
        let end = offset.saturating_add(limit as u64).min(size) - 1;
        let response = self.owned_oss_response(token, key, checksum, Some((offset, end)))?;
        let expected_range = format!("bytes {offset}-{end}/{size}");
        let length = end - offset + 1;
        if response.status != 206
            || response.headers.get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok())
                != Some(expected_range.as_str())
            || response.headers.get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok())
                .and_then(|s| s.parse::<u64>().ok()) != Some(length) {
            return Err(invalid_original());
        }
        let mut bytes = Vec::with_capacity(length as usize);
        response.body.take(length + 1).read_to_end(&mut bytes)
            .map_err(|_| invalid_original())?;
        if bytes.len() as u64 != length { return Err(invalid_original()); }
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::application::station_runtime::client::{
        StationRequest, StationRequestExecutor, StationRequestScope, StationTransportError,
    };
    use std::io::Cursor;
    use std::sync::{Arc, Mutex};

    struct OriginalTransport {
        status: u16,
        headers: header::HeaderMap,
        bytes: Vec<u8>,
        requests: Mutex<Vec<StationRequest>>,
    }

    impl StationRequestExecutor for OriginalTransport {
        fn execute(&self, request: StationRequest) -> Result<StationResponse, StationTransportError> {
            self.requests.lock().unwrap().push(request);
            Ok(StationResponse {
                status: self.status, headers: self.headers.clone(),
                body: Box::new(Cursor::new(self.bytes.clone())),
            })
        }
        fn active_scope(&self) -> Option<StationRequestScope> {
            Some(StationRequestScope { station_peer_id: "station-original".into(), lifecycle_generation: 7 })
        }
        fn active_station_peer_id(&self) -> Option<String> { Some("station-original".into()) }
        fn active_endpoint_origin(&self) -> Option<String> { Some("https://station.test".into()) }
    }

    fn transport(status: u16, body: &[u8], content_range: &str, digest: &str) -> Arc<OriginalTransport> {
        let mut headers = header::HeaderMap::new();
        headers.insert(header::CONTENT_LENGTH, body.len().to_string().parse().unwrap());
        headers.insert(header::CONTENT_RANGE, content_range.parse().unwrap());
        headers.insert(header::ETAG, format!("\"{digest}\"").parse().unwrap());
        Arc::new(OriginalTransport { status, headers, bytes: body.into(), requests: Mutex::new(Vec::new()) })
    }

    #[test]
    fn range_keeps_original_scope_auth_replay_and_exact_response_bounds() {
        let digest = "a".repeat(64);
        let executor = transport(206, b"2345", "bytes 2-5/10", &digest);
        let scope = executor.active_scope().unwrap();
        let client = StationClient::new(executor.clone()).bound_to_scope(&scope);
        assert_eq!(client.read_owned_oss_file_range("original-token", "opaque/key", &digest, 10, 2, 4).unwrap(), b"2345");
        let requests = executor.requests.lock().unwrap();
        let request = &requests[0];
        assert_eq!(request.expected_scope.as_ref(), Some(&scope));
        assert_eq!(request.headers[header::RANGE], "bytes=2-5");
        assert_eq!(request.headers[header::IF_MATCH], format!("\"{digest}\""));
        assert_eq!(request.headers[header::AUTHORIZATION], "Bearer original-token");
        assert_eq!(request.replay_policy, ReplayPolicy::SafeRead);
        assert_eq!(request.traffic_class, TrafficClass::Bulk);
    }

    #[test]
    fn whole_file_fallback_changed_digest_and_wrong_ranges_are_rejected() {
        let digest = "a".repeat(64);
        for (status, body, range, sha) in [
            (200, b"2345".as_slice(), "bytes 2-5/10", digest.as_str()),
            (206, b"2345".as_slice(), "bytes 2-5/11", digest.as_str()),
            (206, b"2345".as_slice(), "bytes 2-5/10", "changed"),
            (206, b"234".as_slice(), "bytes 2-5/10", digest.as_str()),
            (206, b"23456".as_slice(), "bytes 2-5/10", digest.as_str()),
        ] {
            let client = StationClient::new(transport(status, body, range, sha));
            assert!(client.read_owned_oss_file_range("token", "key", &digest, 10, 2, 4).is_err());
        }
        let executor = transport(206, b"2345", "bytes 2-5/10", &digest);
        let client = StationClient::new(executor.clone());
        assert!(client.read_owned_oss_file_range("token", "key", &digest, 10, 2, OSS_RANGE_LIMIT + 1).is_err());
        assert!(executor.requests.lock().unwrap().is_empty());
    }

    #[test]
    fn full_original_stays_a_reader_and_preserves_protocol_failure_decoding() {
        let digest = "a".repeat(64);
        let executor = transport(200, b"original", "", &digest);
        let client = StationClient::new(executor);
        let mut reader = client.open_owned_oss_file("token", "key", &digest, 8).unwrap();
        let mut first = [0; 3];
        reader.read_exact(&mut first).unwrap();
        assert_eq!(&first, b"ori");
        let failed = StationClient::new(transport(403, b"forbidden", "", &digest));
        let error = failed.read_owned_oss_file_range("token", "key", &digest, 8, 0, 4).unwrap_err();
        assert!(matches!(error.kind, StationClientErrorKind::HttpStatus(403)));
        assert!(!error.message.chars().any(char::is_control));
    }
}
