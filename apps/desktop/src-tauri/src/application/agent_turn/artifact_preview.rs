pub(super) const DOCUMENT_PREVIEW_LIMIT: u64 = 8 * 1024 * 1024;

pub(super) fn document_mime(name: &str) -> Option<&'static str> {
    let extension = std::path::Path::new(name).extension()?.to_str()?.to_ascii_lowercase();
    Some(match extension.as_str() {
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "tsv" => "text/tab-separated-values",
        "json" => "application/json",
        "jsonl" | "ndjson" => "application/x-ndjson",
        "yaml" | "yml" => "application/yaml",
        "toml" => "application/toml",
        "xml" => "application/xml",
        "html" | "htm" => "text/html",
        "txt" | "log" | "go" | "rs" | "js" | "jsx" | "ts" | "tsx" | "mjs" | "cjs"
        | "py" | "rb" | "java" | "kt" | "swift" | "c" | "h" | "cpp" | "hpp" | "cs"
        | "sh" | "bash" | "sql" | "css" | "scss" | "vue" | "svelte"
        | "ini" | "conf" => "text/plain",
        _ => return None,
    })
}

pub(super) fn validate_document(bytes: &[u8]) -> Result<(), &'static str> {
    if bytes.len() as u64 > DOCUMENT_PREVIEW_LIMIT {
        return Err("This document exceeds the 8 MiB preview limit. Download its original file.");
    }
    if bytes.contains(&0) || std::str::from_utf8(bytes).is_err() {
        return Err("This file is not UTF-8 text. Download its original file.");
    }
    Ok(())
}

/// A cursor advances only over complete original UTF-8 scalars. A trailing
/// partial scalar belongs to the next read, never to a replacement character.
pub(super) fn complete_document_range(bytes: &mut Vec<u8>, has_more: bool) -> Result<(), &'static str> {
    if has_more {
        if let Err(error) = std::str::from_utf8(bytes) {
            if error.error_len().is_none() {
                bytes.truncate(error.valid_up_to());
                if bytes.is_empty() {
                    return Err("The byte limit is too small for the next UTF-8 character.");
                }
            }
        }
    }
    validate_document(bytes)?;
    if let Some((end, _)) = bytes.iter().enumerate().filter(|(_, byte)| **byte == b'\n').nth(499) {
        bytes.truncate(end + 1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn documents_are_inert_text_with_real_format_and_encoding() {
        assert_eq!(document_mime("ledger.csv"), Some("text/csv"));
        assert_eq!(document_mime("script.html"), Some("text/html"));
        assert_eq!(document_mime("report.DOCX"), None);
        assert!(validate_document("原始内容".as_bytes()).is_ok());
        assert!(validate_document(&[0xff]).is_err());
        assert!(validate_document(b"a\0b").is_err());
        assert!(validate_document(&vec![b'a'; DOCUMENT_PREVIEW_LIMIT as usize + 1]).is_err());
    }

    #[test]
    fn consecutive_ranges_preserve_unicode_crlf_and_reject_invalid_originals() {
        let original = "一🙂\r\n二🙂\r\n".repeat(20);
        let bytes = original.as_bytes();
        let mut offset = 0;
        let mut reconstructed = Vec::new();
        while offset < bytes.len() {
            let end = (offset + 9).min(bytes.len());
            let mut page = bytes[offset..end].to_vec();
            complete_document_range(&mut page, end < bytes.len()).unwrap();
            assert!(!page.is_empty());
            offset += page.len();
            reconstructed.extend(page);
        }
        assert_eq!(reconstructed, bytes);
        assert!(complete_document_range(&mut vec![0xff], true).is_err());
        assert!(complete_document_range(&mut vec![0xe4], false).is_err());
        assert!(complete_document_range(&mut vec![0xe4], true).is_err());
    }
}
