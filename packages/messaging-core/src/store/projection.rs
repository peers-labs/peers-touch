//! Platform-neutral conversation message projection reads.
//!
//! Desktop and Mobile share the same schema and the
//! [`ConversationMessageProjection`] contract. Historically each side mapped
//! timeline/verdict rows by **ordinal index**; a column inserted into one
//! SELECT silently shifted every later `row.get(n)` on every consumer. This
//! module is the single, name-based mapping kernel for the real row shapes:
//!
//! 1. [`map_union_timeline_row`] — the canonical timeline shape. After ADR-3
//!    this is a single `messaging_messages` read (the former
//!    `projections UNION ALL pending` shape is gone), but the mapper still
//!    accepts narrower/legacy selects and reads verdict columns optionally.
//! 2. [`map_verdict_page_row`] — the paged verdict shape used by Desktop
//!    (`conversation_message_page`), which carries sender verdict facts and
//!    intentionally performs no redaction (it only reads committed/non-retracted
//!    rows today; preserving that behaviour is required).
//!
//! Narrow search rows are intentionally not widened into these mappers.
//!
//! The mappers read by column **name**. Queries must expose the canonical names
//! (`delivery_state`, `committed_at_unix_ms`, …). Columns that not every shape
//! provides (`mentions_json`, verdict facts) are read optionally via
//! [`get_optional`].

use rusqlite::Row;

use crate::contracts::ConversationMessageProjection;

/// Canonical name of the state column in every timeline query. The Rust field
/// is [`ConversationMessageProjection::state`], but the SQL column is
/// `delivery_state` (pending rows select `pending.state` under that alias).
pub const COL_STATE: &str = "delivery_state";
/// Canonical name of the timestamp column.
pub const COL_TIMESTAMP: &str = "committed_at_unix_ms";

/// Read a column that may be absent from this particular row shape. A missing
/// column yields `Ok(None)` rather than an `InvalidColumn` error. A present SQL
/// NULL also yields `None`.
pub fn get_optional<T>(row: &Row<'_>, name: &str) -> rusqlite::Result<Option<T>>
where
    T: rusqlite::types::FromSql,
{
    // `Row` exposes the underlying statement via `AsRef`; resolve the name so a
    // column absent from a narrower shape yields `None` instead of an error.
    let statement: &rusqlite::Statement<'_> = row.as_ref();
    let Ok(index) = statement.column_index(name) else {
        return Ok(None);
    };
    row.get::<_, Option<T>>(index)
}

/// Map the UNION ALL timeline row shape.
///
/// Required base columns (present on both Desktop's 18-column and Mobile's
/// 17-column CTE): event identity, content, `delivery_state`,
/// `committed_at_unix_ms`, reply/thread/edit fields, `retracted`,
/// `moderated`, `moderation_reason_code`.
///
/// Optional columns: `mentions_json` (absent on Mobile's CTE → empty),
/// `pending_rank` (not read here; callers that need ordering read it by name).
///
/// Redaction mirrors the executable cross-platform contract: when the message
/// is retracted or moderated, `plaintext`, `edited_text` **and**
/// `edited_at_unix_ms` are cleared. `mentions_json` is preserved (it drives
/// mention chips / notification gating without revealing content). Verdict
/// fields are zero/`None` for this shape.
pub fn map_union_timeline_row(
    row: &Row<'_>,
) -> rusqlite::Result<ConversationMessageProjection> {
    let retracted = row.get::<_, i64>("retracted")? != 0;
    let moderated = row.get::<_, i64>("moderated")? != 0;
    let unavailable = retracted || moderated;

    let plaintext = if unavailable {
        String::new()
    } else {
        row.get::<_, String>("plaintext")?
    };
    let edited_text = if unavailable {
        None
    } else {
        row.get::<_, Option<String>>("edited_text")?
    };
    let mentions_json = get_optional::<String>(row, "mentions_json")?
        .unwrap_or_default();

    Ok(ConversationMessageProjection {
        event_id: row.get("event_id")?,
        event_sequence: row.get("event_sequence")?,
        message_id: row.get("message_id")?,
        sender_ptid: row.get("sender_ptid")?,
        sender_device_id: row.get("sender_device_id")?,
        plaintext,
        attachments: Vec::new(),
        state: row.get(COL_STATE)?,
        timestamp_unix_ms: row.get(COL_TIMESTAMP)?,
        reply_to_message_id: row.get("reply_to_message_id")?,
        thread_root_message_id: row.get("thread_root_message_id")?,
        edited_text,
        edited_at_unix_ms: if unavailable {
            None
        } else {
            row.get("edited_at_unix_ms")?
        },
        retracted,
        moderated,
        moderation_reason_code: row.get("moderation_reason_code")?,
        reactions: Vec::new(),
        pinned_by_ptid: None,
        pinned_at_unix_ms: None,
        read_by_ptids: Vec::new(),
        // ADR-3 single-table timeline exposes the local transport columns on
        // the same row. Shapes that omit them (narrow/legacy selects) keep the
        // zero/None defaults via optional reads.
        attempt_count: get_optional::<i64>(row, "attempt_count")?.unwrap_or(0),
        // 0 means "no scheduled retry"; represent it as no fact.
        next_attempt_at_unix_ms: get_optional::<i64>(row, "next_attempt_at_unix_ms")?
            .filter(|value| *value > 0),
        last_error_code: get_optional::<String>(row, "last_error_code")?
            .filter(|code| !code.is_empty()),
        required_device_count: get_optional::<i64>(row, "required_device_count")?.unwrap_or(0),
        delivered_device_count: get_optional::<i64>(row, "delivered_device_count")?
            .unwrap_or(0),
        mentions_json,
    })
}

/// Map the paged verdict row shape used by Desktop `conversation_message_page`.
///
/// This shape has no `hidden_for_actor`/`moderated`/`moderation_reason_code`
/// columns and historically did **not** redact (the committed branch already
/// filters `hidden_for_actor = 0`; retraction is carried as a flag). Preserve
/// that behaviour rather than silently changing it.
///
/// Verdict columns are required by the two paging SELECTs and are aliased:
/// `attempt_count`, `next_attempt_at_unix_ms`, `last_error_code`,
/// `required_device_count`, `delivered_device_count`; `mentions_json` is present.
pub fn map_verdict_page_row(
    row: &Row<'_>,
) -> rusqlite::Result<ConversationMessageProjection> {
    let retracted = row.get::<_, i64>("retracted")? != 0;
    let last_error_code = row
        .get::<_, Option<String>>("last_error_code")?
        .filter(|code| !code.is_empty());

    Ok(ConversationMessageProjection {
        event_id: row.get("event_id")?,
        event_sequence: row.get("event_sequence")?,
        message_id: row.get("message_id")?,
        sender_ptid: row.get("sender_ptid")?,
        sender_device_id: row.get("sender_device_id")?,
        plaintext: row.get("plaintext")?,
        attachments: Vec::new(),
        state: row.get(COL_STATE)?,
        timestamp_unix_ms: row.get(COL_TIMESTAMP)?,
        reply_to_message_id: row.get("reply_to_message_id")?,
        thread_root_message_id: row.get("thread_root_message_id")?,
        edited_text: row.get("edited_text")?,
        edited_at_unix_ms: row.get("edited_at_unix_ms")?,
        retracted,
        moderated: false,
        moderation_reason_code: None,
        reactions: Vec::new(),
        pinned_by_ptid: None,
        pinned_at_unix_ms: None,
        read_by_ptids: Vec::new(),
        attempt_count: row.get::<_, Option<i64>>("attempt_count")?.unwrap_or(0),
        next_attempt_at_unix_ms: row.get("next_attempt_at_unix_ms")?,
        last_error_code,
        required_device_count: row.get::<_, Option<i64>>("required_device_count")?.unwrap_or(0),
        delivered_device_count: row
            .get::<_, Option<i64>>("delivered_device_count")?
            .unwrap_or(0),
        mentions_json: get_optional::<String>(row, "mentions_json")?.unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn timeline_select() -> &'static str {
        "SELECT
            'evt-1' AS event_id, 7 AS event_sequence, 'msg-1' AS message_id,
            'ptid-a' AS sender_ptid, 'dev-a' AS sender_device_id,
            'hello' AS plaintext, 'committed' AS delivery_state,
            1234 AS committed_at_unix_ms, NULL AS reply_to_message_id,
            NULL AS thread_root_message_id, 'edited' AS edited_text,
            1235 AS edited_at_unix_ms, 0 AS retracted,
            0 AS hidden_for_actor, 0 AS moderated,
            NULL AS moderation_reason_code, '[]' AS mentions_json,
            0 AS pending_rank"
    }

    #[test]
    fn union_timeline_maps_committed_row_by_name() {
        let conn = Connection::open_in_memory().unwrap();
        let projection = conn
            .query_row(timeline_select(), [], map_union_timeline_row)
            .unwrap();
        assert_eq!(projection.message_id, "msg-1");
        assert_eq!(projection.event_sequence, Some(7));
        assert_eq!(projection.state, "committed");
        assert_eq!(projection.timestamp_unix_ms, 1234);
        assert_eq!(projection.plaintext, "hello");
        assert_eq!(projection.edited_text.as_deref(), Some("edited"));
        assert_eq!(projection.mentions_json, "[]");
        assert!(!projection.retracted);
        // Union shape never carries verdict facts.
        assert_eq!(projection.attempt_count, 0);
        assert_eq!(projection.last_error_code, None);
    }

    #[test]
    fn union_timeline_redacts_content_and_edit_metadata_but_keeps_mentions() {
        let conn = Connection::open_in_memory().unwrap();
        let sql = timeline_select()
            .replace("'hello' AS plaintext", "'secret' AS plaintext")
            .replace("0 AS retracted", "1 AS retracted")
            .replace("NULL AS moderation_reason_code", "'retracted_by_actor' AS moderation_reason_code");
        let projection = conn.query_row(&sql, [], map_union_timeline_row).unwrap();
        assert!(projection.retracted);
        assert_eq!(projection.plaintext, "");
        assert_eq!(projection.edited_text, None);
        // Edit timestamp is redacted together with the edited content.
        assert_eq!(projection.edited_at_unix_ms, None);
        // Mentions are preserved (chip / notification semantics).
        assert_eq!(projection.mentions_json, "[]");
        assert_eq!(
            projection.moderation_reason_code.as_deref(),
            Some("retracted_by_actor")
        );
    }

    #[test]
    fn union_timeline_optional_mentions_absent_defaults_empty_mobile_shape() {
        // Mobile's 17-column CTE has no mentions_json column.
        let sql = "SELECT
            NULL AS event_id, NULL AS event_sequence, 'pending-1' AS message_id,
            'ptid-b' AS sender_ptid, 'dev-b' AS sender_device_id,
            'draft' AS plaintext, 'draft' AS delivery_state,
            99 AS committed_at_unix_ms, NULL AS reply_to_message_id,
            NULL AS thread_root_message_id, NULL AS edited_text,
            NULL AS edited_at_unix_ms, 0 AS retracted,
            0 AS hidden_for_actor, 0 AS moderated,
            NULL AS moderation_reason_code, 1 AS pending_rank";
        let conn = Connection::open_in_memory().unwrap();
        let projection = conn.query_row(sql, [], map_union_timeline_row).unwrap();
        assert_eq!(projection.event_id, None);
        assert_eq!(projection.event_sequence, None);
        assert_eq!(projection.message_id, "pending-1");
        assert_eq!(projection.mentions_json, "");
    }

    #[test]
    fn verdict_page_maps_facts_and_filters_empty_error() {
        let conn = Connection::open_in_memory().unwrap();
        let sql = "SELECT
            'evt-2' AS event_id, 9 AS event_sequence, 'msg-2' AS message_id,
            'ptid-a' AS sender_ptid, 'dev-a' AS sender_device_id,
            'ping' AS plaintext, 'send_failed' AS delivery_state,
            555 AS committed_at_unix_ms, NULL AS reply_to_message_id,
            NULL AS thread_root_message_id, NULL AS edited_text,
            NULL AS edited_at_unix_ms, 0 AS retracted,
            3 AS attempt_count, 700 AS next_attempt_at_unix_ms,
            'unsupported_wire_version' AS last_error_code,
            2 AS required_device_count, 1 AS delivered_device_count,
            '' AS mentions_json";
        let projection = conn.query_row(sql, [], map_verdict_page_row).unwrap();
        assert_eq!(projection.attempt_count, 3);
        assert_eq!(projection.next_attempt_at_unix_ms, Some(700));
        assert_eq!(
            projection.last_error_code.as_deref(),
            Some("unsupported_wire_version")
        );
        assert_eq!(projection.required_device_count, 2);
        assert_eq!(projection.delivered_device_count, 1);
        assert!(!projection.moderated);
        assert_eq!(projection.moderation_reason_code, None);
    }

    #[test]
    fn verdict_page_empty_error_code_becomes_none() {
        let conn = Connection::open_in_memory().unwrap();
        let sql = "SELECT
            NULL AS event_id, NULL AS event_sequence, 'm' AS message_id,
            'p' AS sender_ptid, 'd' AS sender_device_id, 'x' AS plaintext,
            'draft' AS delivery_state, 1 AS committed_at_unix_ms,
            NULL AS reply_to_message_id, NULL AS thread_root_message_id,
            NULL AS edited_text, NULL AS edited_at_unix_ms, 0 AS retracted,
            0 AS attempt_count, NULL AS next_attempt_at_unix_ms,
            '' AS last_error_code, 0 AS required_device_count,
            0 AS delivered_device_count, NULL AS mentions_json";
        let projection = conn.query_row(sql, [], map_verdict_page_row).unwrap();
        assert_eq!(projection.last_error_code, None);
        assert_eq!(projection.mentions_json, "");
    }
}
