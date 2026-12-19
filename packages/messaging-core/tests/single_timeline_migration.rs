#![cfg(feature = "native-sqlite")]

//! Real SQLite coverage for the ADR-3 20261029 -> 20261217 single-timeline
//! rebuild. The synthetic schema tests cover gating; these exercises the actual
//! backfill SQL, reconciliation, FTS rebuild and idempotent re-open.

use messaging_core::store::{
    ensure_messaging_schema, MessagingSchemaBackend, CURRENT_SCHEMA_IDENTITY,
};
use rusqlite::Connection;

struct SqliteBackend(Connection);

impl MessagingSchemaBackend for SqliteBackend {
    fn execute_batch(&self, sql: &str) -> Result<(), String> {
        self.0.execute_batch(sql).map_err(|e| e.to_string())
    }

    fn table_exists(&self, table: &str) -> Result<bool, String> {
        let count: i64 = self
            .0
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(count > 0)
    }

    fn column_exists(&self, table: &str, column: &str) -> Result<bool, String> {
        let mut stmt = self
            .0
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|e| e.to_string())?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        Ok(columns.iter().any(|name| name == column))
    }

    fn query_i64(&self, sql: &str) -> Result<i64, String> {
        self.0
            .query_row(sql, [], |row| row.get(0))
            .map_err(|e| e.to_string())
    }
}

fn build_legacy_store() -> Connection {
    let conn = Connection::open_in_memory().expect("open db");
    populate_legacy(&conn);
    conn
}

fn populate_legacy(conn: &Connection) {
    conn.execute_batch(
        r#"
        CREATE TABLE messaging_device_identity (id INTEGER PRIMARY KEY);
        CREATE TABLE messaging_schema_baseline (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            identity INTEGER NOT NULL CHECK(identity = 20261029)
        );
        INSERT INTO messaging_schema_baseline(id, identity) VALUES (1, 20261029);

        CREATE TABLE messaging_pending_messages (
            conversation_id TEXT NOT NULL,
            conversation_kind INTEGER NOT NULL,
            command_kind INTEGER NOT NULL DEFAULT 1,
            message_id TEXT NOT NULL,
            sender_ptid TEXT NOT NULL,
            sender_device_id TEXT NOT NULL,
            send_intent_id TEXT NOT NULL DEFAULT '',
            plaintext TEXT NOT NULL,
            reply_to_message_id TEXT NOT NULL DEFAULT '',
            thread_root_message_id TEXT NOT NULL DEFAULT '',
            state TEXT NOT NULL,
            attempt_count INTEGER NOT NULL,
            next_attempt_at_unix_ms INTEGER NOT NULL,
            last_error_code TEXT NOT NULL,
            created_at_unix_ms INTEGER NOT NULL,
            mentions_json TEXT NOT NULL DEFAULT '',
            PRIMARY KEY(conversation_id, message_id)
        );

        CREATE TABLE messaging_message_projections (
            conversation_id TEXT NOT NULL,
            event_id TEXT NOT NULL,
            event_sequence INTEGER NOT NULL,
            message_id TEXT NOT NULL,
            sender_ptid TEXT NOT NULL,
            sender_device_id TEXT NOT NULL,
            plaintext TEXT NOT NULL,
            delivery_state TEXT NOT NULL,
            committed_at_unix_ms INTEGER NOT NULL,
            reply_to_message_id TEXT,
            thread_root_message_id TEXT,
            edited_text TEXT,
            edited_at_unix_ms INTEGER,
            retracted INTEGER NOT NULL DEFAULT 0,
            hidden_for_actor INTEGER NOT NULL DEFAULT 0,
            moderated INTEGER NOT NULL DEFAULT 0,
            moderation_reason_code TEXT,
            mentions_json TEXT NOT NULL DEFAULT '',
            PRIMARY KEY(conversation_id, event_id)
        );
        "#,
    )
    .expect("legacy scaffolding");

    // Authority-only row.
    conn.execute(
        "INSERT INTO messaging_message_projections(
            conversation_id, event_id, event_sequence, message_id,
            sender_ptid, sender_device_id, plaintext, delivery_state,
            committed_at_unix_ms, mentions_json)
         VALUES ('c1','ev-a',10,'msg-a','ptid-a','dev-a','hello authority','accepted',1000,'[]')",
        [],
    )
    .unwrap();

    // In-flight pending-only row.
    conn.execute(
        "INSERT INTO messaging_pending_messages(
            conversation_id, conversation_kind, message_id, sender_ptid,
            sender_device_id, send_intent_id, plaintext, state, attempt_count,
            next_attempt_at_unix_ms, last_error_code, created_at_unix_ms)
         VALUES ('c1',1,'msg-b','ptid-a','dev-a','intent-b','still sending','submitted',2,0,'',500)",
        [],
    )
    .unwrap();

    // Overlap row present in both tables (crash window): authority wins state,
    // pending transport counters are merged.
    conn.execute(
        "INSERT INTO messaging_message_projections(
            conversation_id, event_id, event_sequence, message_id,
            sender_ptid, sender_device_id, plaintext, delivery_state,
            committed_at_unix_ms)
         VALUES ('c1','ev-c',30,'msg-c','ptid-a','dev-a','overlap body','accepted',900)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO messaging_pending_messages(
            conversation_id, conversation_kind, message_id, sender_ptid,
            sender_device_id, plaintext, state, attempt_count, next_attempt_at_unix_ms,
            last_error_code, created_at_unix_ms)
         VALUES ('c1',1,'msg-c','ptid-a','dev-a','overlap body','retry_wait',3,1234,'transient',800)",
        [],
    )
    .unwrap();

    // Edited authority row: FTS must index edited_text, not the original.
    conn.execute(
        "INSERT INTO messaging_message_projections(
            conversation_id, event_id, event_sequence, message_id,
            sender_ptid, sender_device_id, plaintext, delivery_state,
            committed_at_unix_ms, edited_text)
         VALUES ('c1','ev-d',40,'msg-d','ptid-a','dev-a','original wording','accepted',1100,'edited keyword zephyr')",
        [],
    )
    .unwrap();

    // Retracted row: must be excluded from the rebuilt FTS index.
    conn.execute(
        "INSERT INTO messaging_message_projections(
            conversation_id, event_id, event_sequence, message_id,
            sender_ptid, sender_device_id, plaintext, delivery_state,
            committed_at_unix_ms, retracted)
         VALUES ('c1','ev-e',50,'msg-e','ptid-a','dev-a','retracted quantum','accepted',1200,1)",
        [],
    )
    .unwrap();
}

fn state_of(
    conn: &Connection,
    message_id: &str,
) -> (String, Option<i64>, i64, String, Option<i64>) {
    conn.query_row(
        "SELECT delivery_state, event_sequence, attempt_count, last_error_code, committed_at_unix_ms
         FROM messaging_messages WHERE conversation_id='c1' AND message_id=?1",
        [message_id],
        |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        },
    )
    .unwrap()
}

#[test]
fn legacy_two_table_store_rebuilds_into_single_timeline() {
    let conn = build_legacy_store();
    let backend = SqliteBackend(conn);

    ensure_messaging_schema(&backend).expect("legacy migration");

    let conn = &backend.0;
    assert_eq!(
        backend
            .query_i64("SELECT identity FROM messaging_schema_baseline WHERE id=1")
            .unwrap(),
        CURRENT_SCHEMA_IDENTITY
    );
    assert!(!backend.table_exists("messaging_pending_messages").unwrap());
    assert!(!backend
        .table_exists("messaging_message_projections")
        .unwrap());
    assert!(backend.table_exists("messaging_messages").unwrap());
    assert_eq!(
        backend
            .query_i64("SELECT COUNT(*) FROM messaging_messages")
            .unwrap(),
        5
    );

    // Authority row promotes with event metadata and committed timestamp.
    let a = state_of(conn, "msg-a");
    assert_eq!(a.0, "accepted");
    assert_eq!(a.1, Some(10));
    assert_eq!(a.2, 0);
    assert_eq!(a.4, Some(1000));

    // Pending-only row keeps transport state and counters, no event.
    let b = state_of(conn, "msg-b");
    assert_eq!(b.0, "submitted");
    assert_eq!(b.1, None);
    assert_eq!(b.2, 2);

    // Overlap: authority state/event preserved, transport counters merged.
    let c = state_of(conn, "msg-c");
    assert_eq!(c.0, "accepted");
    assert_eq!(c.1, Some(30));
    assert_eq!(c.2, 3);
    assert_eq!(c.3, "transient");
    assert_eq!(c.4, Some(900));

    // FTS was rebuilt from the unified table and is searchable.
    let hits: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM messaging_message_search_fts
             WHERE messaging_message_search_fts MATCH 'hello'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(hits, 1);

    // Edited text wins for FTS indexing; the original wording is not indexed.
    let edited_hits: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM messaging_message_search_fts
             WHERE messaging_message_search_fts MATCH 'zephyr'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(edited_hits, 1);
    let original_hits: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM messaging_message_search_fts
             WHERE messaging_message_search_fts MATCH 'wording'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(original_hits, 0);

    // Retracted rows are excluded from FTS.
    let retracted_hits: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM messaging_message_search_fts
             WHERE messaging_message_search_fts MATCH 'quantum'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(retracted_hits, 0);

    // Re-open / re-run is idempotent and keeps the same row count.
    ensure_messaging_schema(&backend).expect("idempotent re-run");
    assert_eq!(
        backend
            .query_i64("SELECT COUNT(*) FROM messaging_messages")
            .unwrap(),
        5
    );
}

#[test]
fn fresh_store_installs_single_table_without_legacy_tables() {
    let backend = SqliteBackend(Connection::open_in_memory().unwrap());
    ensure_messaging_schema(&backend).expect("fresh install");
    assert!(backend.table_exists("messaging_messages").unwrap());
    assert!(!backend.table_exists("messaging_pending_messages").unwrap());
    assert!(!backend
        .table_exists("messaging_message_projections")
        .unwrap());
    assert_eq!(
        backend
            .query_i64("SELECT identity FROM messaging_schema_baseline WHERE id=1")
            .unwrap(),
        CURRENT_SCHEMA_IDENTITY
    );
}

/// A real SQLite backend that lies about the merged row count, forcing the
/// reconciliation to fail. The migration must roll back atomically: the
/// legacy tables survive, the newly built table disappears, and the baseline
/// stays at 20261029.
struct FlakyCountBackend {
    conn: Connection,
}

impl MessagingSchemaBackend for FlakyCountBackend {
    fn execute_batch(&self, sql: &str) -> Result<(), String> {
        self.conn.execute_batch(sql).map_err(|e| e.to_string())
    }

    fn table_exists(&self, table: &str) -> Result<bool, String> {
        let count: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                [table],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(count > 0)
    }

    fn column_exists(&self, table: &str, column: &str) -> Result<bool, String> {
        let mut stmt = self
            .conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|e| e.to_string())?;
        let columns: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?;
        Ok(columns.iter().any(|name| name == column))
    }

    fn query_i64(&self, sql: &str) -> Result<i64, String> {
        if sql.contains("COUNT(*) FROM messaging_messages") {
            return Ok(999);
        }
        self.conn
            .query_row(sql, [], |row| row.get(0))
            .map_err(|e| e.to_string())
    }
}

#[test]
fn reconciliation_failure_rolls_back_entire_migration() {
    let legacy = build_legacy_store();
    let backend = FlakyCountBackend { conn: legacy };

    let error = ensure_messaging_schema(&backend).expect_err("reconciliation must fail");
    assert!(
        error.contains("reconciliation failed"),
        "unexpected error: {error}"
    );

    // Rollback restored the pre-migration state: legacy tables still present,
    // the new table never committed, baseline unchanged.
    assert!(backend.table_exists("messaging_pending_messages").unwrap());
    assert!(backend
        .table_exists("messaging_message_projections")
        .unwrap());
    assert!(!backend.table_exists("messaging_messages").unwrap());
    assert_eq!(
        backend
            .query_i64("SELECT identity FROM messaging_schema_baseline WHERE id=1")
            .unwrap(),
        20261029
    );
    // Original rows are intact after rollback.
    assert_eq!(
        backend
            .query_i64("SELECT COUNT(*) FROM messaging_message_projections")
            .unwrap(),
        4
    );
    assert_eq!(
        backend
            .query_i64("SELECT COUNT(*) FROM messaging_pending_messages")
            .unwrap(),
        2
    );
}

#[test]
fn file_backed_legacy_store_snapshots_and_persists_migration() {
    // Real upgrade path uses a file database, unlike the in-memory matrix.
    // Verify the app-layer pre-migration `VACUUM INTO` snapshot is a valid
    // legacy copy, the migration commits to disk, and a fresh connection sees
    // the post-migration state.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let db_path = std::env::temp_dir().join(format!(
        "mpu-file-migration-{}-{stamp}.db",
        std::process::id()
    ));
    let bak_path = std::path::PathBuf::from(format!(
        "{}.pre-single-timeline-20261217.bak",
        db_path.display()
    ));

    {
        let conn = Connection::open(&db_path).expect("open file db");
        populate_legacy(&conn);

        // Mirror the application snapshot step before ensure_messaging_schema.
        let snapshot_literal = bak_path.to_string_lossy().replace('\'', "''");
        conn.execute_batch(&format!("VACUUM INTO '{snapshot_literal}'"))
            .expect("vacuum into snapshot");
        assert!(
            bak_path.metadata().map(|m| m.len() > 0).unwrap_or(false),
            "snapshot must be non-empty"
        );
        let snapshot = Connection::open(&bak_path).expect("open snapshot");
        let snapshot_identity: i64 = snapshot
            .query_row(
                "SELECT identity FROM messaging_schema_baseline WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(snapshot_identity, 20261029);
        drop(snapshot);

        let backend = SqliteBackend(conn);
        ensure_messaging_schema(&backend).expect("file migration");
        assert_eq!(
            backend
                .query_i64("SELECT COUNT(*) FROM messaging_messages")
                .unwrap(),
            5
        );
    }

    // A brand-new connection reads the committed migration from disk.
    let reopened = Connection::open(&db_path).expect("reopen migrated db");
    let count: i64 = reopened
        .query_row(
            "SELECT COUNT(*) FROM messaging_messages",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(count, 5);
    let identity: i64 = reopened
        .query_row(
            "SELECT identity FROM messaging_schema_baseline WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(identity, CURRENT_SCHEMA_IDENTITY);
    drop(reopened);

    for path in [
        db_path.clone(),
        db_path.with_extension("db-wal"),
        db_path.with_extension("db-shm"),
        bak_path,
    ] {
        let _ = std::fs::remove_file(path);
    }
}
