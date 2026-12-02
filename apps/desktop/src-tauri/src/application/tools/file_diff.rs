use serde::Serialize;
use similar::{ChangeTag, TextDiff};
use std::io::{self, Write};
use std::time::Instant;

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
    deadline: Instant,
) -> Result<(String, bool, Option<DiffStats>), &'static str> {
    let check_deadline = || {
        if Instant::now() >= deadline {
            Err("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED")
        } else {
            Ok(())
        }
    };
    check_deadline()?;
    let diff = TextDiff::configure().deadline(deadline).diff_lines(before, after);
    // similar approximates when its deadline expires. Discard that script:
    // approximate counts must never be published as an exact file change.
    check_deadline()?;
    let mut stats = DiffStats { added: 0, deleted: 0 };
    for change in diff.iter_all_changes() {
        check_deadline()?;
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
    check_deadline()?;
    // A byte cap may split the final UTF-8 code point; preserve only whole text.
    let valid_len = std::str::from_utf8(&preview.0)
        .map(|text| text.len()).unwrap_or_else(|error| error.valid_up_to());
    preview.0.truncate(valid_len);
    let mut text = String::from_utf8(preview.0).expect("UTF-8 prefix from source text");
    if truncated {
        text.push_str("\n… diff truncated\n");
    }
    Ok((text, truncated, Some(stats)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn diff(before: &str, after: &str, path: &str) -> (String, bool, Option<DiffStats>) {
        bounded_unified_diff(before, after, path, Instant::now() + Duration::from_secs(60))
            .unwrap()
    }

    #[test]
    fn counts_actual_lines_including_empty_and_missing_newline() {
        for (before, after, added, deleted) in [
            ("", "one\ntwo", 2, 0),
            ("one\ntwo", "", 0, 2),
            ("same\n", "same\n", 0, 0),
            ("a\nb\nc\n", "a\nnew\nc\n", 1, 1),
            ("last", "last\n", 1, 1),
        ] {
            let (_, truncated, stats) = diff(before, after, "a.txt");
            assert!(!truncated);
            assert_eq!(stats, Some(DiffStats { added, deleted }));
        }
    }

    #[test]
    fn preview_cap_does_not_reduce_counts_or_invent_large_file_changes() {
        let unchanged = (0..1500).map(|i| format!("line {i}\n")).collect::<String>();
        let after = unchanged.replace("line 700\n", "changed\n");
        assert_eq!(diff(&unchanged, &after, "a.txt").2,
            Some(DiffStats { added: 1, deleted: 1 }));
        let content = "中文".repeat(DIFF_CAP_BYTES);
        let (preview, truncated, stats) = diff("", &content, "a.txt");
        assert!(truncated);
        assert!(preview.len() < DIFF_CAP_BYTES + 32);
        assert!(!preview.contains('\u{fffd}'));
        assert_eq!(stats, Some(DiffStats { added: 1, deleted: 0 }));
    }

    #[test]
    fn adversarial_predecessor_obeys_deadline_without_approximate_counts() {
        let before = (0..30_000).map(|i| format!("{i:05}\n")).collect::<String>();
        let after = (0..10_000).rev().map(|i| format!("{i:05}\n")).collect::<String>();
        assert!(after.len() <= 64 * 1024);
        let started = Instant::now();
        let result = bounded_unified_diff(
            &before, &after, "a.txt", started + Duration::from_millis(5),
        );
        assert_eq!(result, Err("CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"));
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
