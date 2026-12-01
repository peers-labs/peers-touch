use serde::Serialize;
use similar::{ChangeTag, TextDiff};
use std::io::{self, Write};

const DIFF_CAP_BYTES: usize = 16_000;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub(super) struct DiffStats {
    added: usize,
    deleted: usize,
}

struct Preview(Vec<u8>);

impl Write for Preview {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let remaining = DIFF_CAP_BYTES.saturating_sub(self.0.len());
        if remaining == 0 && !bytes.is_empty() {
            return Err(io::ErrorKind::WriteZero.into());
        }
        let count = remaining.min(bytes.len());
        self.0.extend_from_slice(&bytes[..count]);
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// One edit script owns full counts and the bounded preview. Counts never come
/// from truncated text or a full-file replacement approximation.
pub(super) fn bounded_unified_diff(
    before: &str,
    after: &str,
    path: &str,
) -> (String, bool, Option<DiffStats>) {
    let diff = TextDiff::from_lines(before, after);
    let mut stats = DiffStats { added: 0, deleted: 0 };
    for change in diff.iter_all_changes() {
        match change.tag() {
            ChangeTag::Insert => stats.added += 1,
            ChangeTag::Delete => stats.deleted += 1,
            ChangeTag::Equal => {}
        }
    }
    let mut preview = Preview(Vec::new());
    let truncated = diff.unified_diff().context_radius(1)
        .header(&format!("a/{path}"), &format!("b/{path}"))
        .to_writer(&mut preview).is_err();
    // A byte cap may split the final UTF-8 code point; preserve only whole text.
    let valid_len = std::str::from_utf8(&preview.0)
        .map(|text| text.len()).unwrap_or_else(|error| error.valid_up_to());
    preview.0.truncate(valid_len);
    let mut text = String::from_utf8(preview.0).expect("UTF-8 prefix from source text");
    if truncated {
        text.push_str("\n… diff truncated\n");
    }
    (text, truncated, Some(stats))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_actual_lines_including_empty_and_missing_newline() {
        for (before, after, added, deleted) in [
            ("", "one\ntwo", 2, 0),
            ("one\ntwo", "", 0, 2),
            ("same\n", "same\n", 0, 0),
            ("a\nb\nc\n", "a\nnew\nc\n", 1, 1),
            ("last", "last\n", 1, 1),
        ] {
            let (_, truncated, stats) = bounded_unified_diff(before, after, "a.txt");
            assert!(!truncated);
            assert_eq!(stats, Some(DiffStats { added, deleted }));
        }
    }

    #[test]
    fn preview_cap_does_not_reduce_counts_or_invent_large_file_changes() {
        let unchanged = (0..1500).map(|i| format!("line {i}\n")).collect::<String>();
        let after = unchanged.replace("line 700\n", "changed\n");
        assert_eq!(bounded_unified_diff(&unchanged, &after, "a.txt").2,
            Some(DiffStats { added: 1, deleted: 1 }));
        let content = "中文".repeat(DIFF_CAP_BYTES);
        let (preview, truncated, stats) = bounded_unified_diff("", &content, "a.txt");
        assert!(truncated);
        assert!(preview.len() < DIFF_CAP_BYTES + 32);
        assert!(!preview.contains('\u{fffd}'));
        assert_eq!(stats, Some(DiffStats { added: 1, deleted: 0 }));
    }
}
