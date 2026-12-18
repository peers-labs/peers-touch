pub const MESSAGING_SCHEMA_SQL: &str = r#"
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS messaging_device_identity (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    device_signing_seed BLOB NOT NULL CHECK(length(device_signing_seed) = 32),
    actor_identity_public_key BLOB NOT NULL CHECK(length(actor_identity_public_key) = 32),
    actor_identity_key_fingerprint BLOB NOT NULL CHECK(length(actor_identity_key_fingerprint) = 32),
    device_signing_public_key BLOB NOT NULL CHECK(length(device_signing_public_key) = 32),
    actor_cross_signature BLOB NOT NULL CHECK(length(actor_cross_signature) = 64),
    signing_key_id TEXT NOT NULL,
    profile_version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_recovery_state (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_pending_recovery_revision (
    station_peer_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    request_bytes BLOB NOT NULL,
    recovery_master BLOB NOT NULL CHECK(length(recovery_master) = 32),
    recovery_epoch INTEGER NOT NULL CHECK(recovery_epoch > 0),
    receipt_verified INTEGER NOT NULL DEFAULT 0 CHECK(receipt_verified IN (0, 1)),
    PRIMARY KEY(station_peer_id, actor_ptid, device_id)
);
CREATE TABLE IF NOT EXISTS messaging_restored_recovery_master (
    station_peer_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    revision_id TEXT NOT NULL CHECK(length(revision_id) > 0),
    recovery_epoch INTEGER NOT NULL CHECK(recovery_epoch > 0),
    recovery_master BLOB NOT NULL CHECK(length(recovery_master) = 32),
    publication_bound INTEGER NOT NULL CHECK(publication_bound IN (0, 1)),
    PRIMARY KEY(station_peer_id, actor_ptid, device_id)
);
CREATE TABLE IF NOT EXISTS messaging_conversations (
    conversation_id TEXT PRIMARY KEY,
    authority_station_id TEXT NOT NULL,
    federation_id TEXT NOT NULL,
    kind INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    avatar_object_id TEXT NOT NULL DEFAULT '',
    owner_ptid TEXT NOT NULL,
    membership_epoch INTEGER NOT NULL,
    mls_epoch INTEGER NOT NULL,
    active INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL,
    recovery_ready INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messaging_conversation_members (
    conversation_id TEXT NOT NULL,
    ptid TEXT NOT NULL,
    role INTEGER NOT NULL,
    home_station_peer_id TEXT NOT NULL DEFAULT '',
    muted INTEGER NOT NULL DEFAULT 0,
    muted_until_unix_ms INTEGER,
    active INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, ptid),
    FOREIGN KEY(conversation_id)
        REFERENCES messaging_conversations(conversation_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS messaging_prekey_bundle (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    signed_prekey_id INTEGER NOT NULL,
    signed_prekey_private BLOB NOT NULL CHECK(length(signed_prekey_private) = 32),
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    one_time_prekey_high_watermark INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messaging_one_time_prekeys (
    prekey_id INTEGER PRIMARY KEY,
    private_key BLOB NOT NULL CHECK(length(private_key) = 32),
    state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS direct_sessions (
    session_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    self_ptid TEXT NOT NULL,
    self_device_id TEXT NOT NULL,
    peer_ptid TEXT NOT NULL,
    peer_device_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    protocol_version INTEGER NOT NULL,
    established INTEGER NOT NULL,
    peer_identity_key BLOB NOT NULL CHECK(length(peer_identity_key) = 32),
    root_key BLOB NOT NULL CHECK(length(root_key) = 32),
    self_private_key BLOB NOT NULL CHECK(length(self_private_key) = 32),
    self_public_key BLOB NOT NULL CHECK(length(self_public_key) = 32),
    peer_ratchet_public_key BLOB,
    send_chain_key BLOB,
    receive_chain_key BLOB,
    send_counter INTEGER NOT NULL,
    receive_counter INTEGER NOT NULL,
    previous_counter INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL,
    UNIQUE(
        conversation_id, self_ptid, self_device_id,
        peer_ptid, peer_device_id, generation
    )
);
CREATE TABLE IF NOT EXISTS direct_skipped_message_keys (
    session_id TEXT NOT NULL,
    peer_ratchet_public_key BLOB NOT NULL CHECK(length(peer_ratchet_public_key) = 32),
    counter INTEGER NOT NULL,
    message_key BLOB NOT NULL CHECK(length(message_key) = 32),
    PRIMARY KEY(session_id, peer_ratchet_public_key, counter),
    FOREIGN KEY(session_id) REFERENCES direct_sessions(session_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS direct_session_bootstraps (
    session_id TEXT PRIMARY KEY,
    init_bytes BLOB NOT NULL,
    FOREIGN KEY(session_id) REFERENCES direct_sessions(session_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_direct_sessions_endpoint_generation
    ON direct_sessions(
        conversation_id, self_ptid, self_device_id,
        peer_ptid, peer_device_id, generation
    );
CREATE TABLE IF NOT EXISTS messaging_mls_groups (
    conversation_id TEXT PRIMARY KEY,
    session_state BLOB NOT NULL,
    membership_epoch INTEGER NOT NULL,
    mls_epoch INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_retired_checkpoints (
    conversation_id TEXT PRIMARY KEY,
    transition_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    retirement_sequence INTEGER NOT NULL,
    retirement_hash BLOB NOT NULL CHECK(length(retirement_hash) = 32),
    endpoint_ptid TEXT NOT NULL,
    endpoint_device_id TEXT NOT NULL,
    membership_epoch INTEGER NOT NULL,
    mls_epoch INTEGER NOT NULL,
    retired_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_pending_transitions (
    conversation_id TEXT PRIMARY KEY,
    transition_id TEXT NOT NULL,
    command_id TEXT NOT NULL,
    transition_state BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_actor_identity (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    identity_state BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_join_provider_pool (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    provider_pool_state BLOB NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_key_packages (
    package_id TEXT PRIMARY KEY,
    data BLOB NOT NULL,
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_mls_applied_transitions (
    conversation_id TEXT NOT NULL,
    transition_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_sequence INTEGER NOT NULL,
    transition_kind INTEGER NOT NULL,
    from_membership_epoch INTEGER NOT NULL,
    to_membership_epoch INTEGER NOT NULL,
    from_mls_epoch INTEGER NOT NULL,
    to_mls_epoch INTEGER NOT NULL,
    applied_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, transition_id),
    UNIQUE(conversation_id, event_sequence)
);
CREATE TABLE IF NOT EXISTS messaging_local_commands (
    command_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    command_bytes BLOB NOT NULL,
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_membership_intents (
    intent_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    action INTEGER NOT NULL,
    target_ptid TEXT NOT NULL,
    target_device_id TEXT NOT NULL,
    role TEXT NOT NULL,
    state TEXT NOT NULL,
    command_id TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messaging_membership_intents_pending
    ON messaging_membership_intents(state, created_at_unix_ms);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_messaging_membership_intents_active_conversation
    ON messaging_membership_intents(conversation_id)
    WHERE state IN ('pending_plan', 'prepared', 'superseded');
-- ADR-3 (MPU-20261217): the single timeline/content table. One row per
-- (conversation_id, message_id): the local send-admission row is inserted at
-- submit time and the authoritative event promotes the SAME row via UPSERT.
-- The former messaging_pending_messages and messaging_message_projections
-- tables are merged by the 20261029 -> 20261217 rebuild migration. Transport
-- ledgers (outbox/attempts/send_intents/delivery_devices) stay separate.
CREATE TABLE IF NOT EXISTS messaging_messages (
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    conversation_kind INTEGER NOT NULL DEFAULT 1,
    command_kind INTEGER NOT NULL DEFAULT 1,
    sender_ptid TEXT NOT NULL,
    sender_device_id TEXT NOT NULL,
    send_intent_id TEXT NOT NULL DEFAULT '',
    plaintext TEXT NOT NULL DEFAULT '',
    reply_to_message_id TEXT NOT NULL DEFAULT '',
    thread_root_message_id TEXT NOT NULL DEFAULT '',
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_attempt_at_unix_ms INTEGER NOT NULL DEFAULT 0,
    last_error_code TEXT NOT NULL DEFAULT '',
    created_at_unix_ms INTEGER NOT NULL,
    mentions_json TEXT NOT NULL DEFAULT '',
    event_id TEXT NOT NULL DEFAULT '',
    event_sequence INTEGER,
    committed_at_unix_ms INTEGER,
    -- Single unified lifecycle/verdict column. The legacy pending.state values
    -- were already surfaced AS delivery_state by the UNION; the rebuild maps
    -- them verbatim. Transport retry counters stay orthogonal columns.
    delivery_state TEXT NOT NULL DEFAULT 'pending',
    edited_text TEXT,
    edited_at_unix_ms INTEGER,
    retracted INTEGER NOT NULL DEFAULT 0,
    hidden_for_actor INTEGER NOT NULL DEFAULT 0,
    moderated INTEGER NOT NULL DEFAULT 0,
    moderation_reason_code TEXT,
    PRIMARY KEY(conversation_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_messaging_messages_thread
    ON messaging_messages(
        conversation_id, thread_root_message_id, created_at_unix_ms, message_id
    );
CREATE INDEX IF NOT EXISTS idx_messaging_messages_retry
    ON messaging_messages(delivery_state, next_attempt_at_unix_ms);
-- MP-D33: one user send action (device-scoped intent) admits exactly one
-- message. The partial index ignores legacy/empty-intent rows. It backs the
-- idempotent read-before-create in submit_message; the Station wire contract
-- is intentionally unchanged.
CREATE UNIQUE INDEX IF NOT EXISTS uidx_messaging_messages_send_intent
    ON messaging_messages(sender_device_id, send_intent_id)
    WHERE send_intent_id <> '';
-- MP-D33 durable admission ledger. Pending message rows are deleted on
-- commit, but the (device, send intent) -> message binding must survive so a
-- late duplicate or ambiguous IPC answer still resolves to the one admitted
-- message instead of creating a second one.
CREATE TABLE IF NOT EXISTS messaging_send_intents (
    sender_device_id TEXT NOT NULL,
    send_intent_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    conversation_kind INTEGER NOT NULL,
    message_id TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(sender_device_id, send_intent_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS messaging_command_attempts (
    command_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    delivery_plan_sha256 BLOB NOT NULL CHECK(length(delivery_plan_sha256) = 32),
    -- MP-D34: required recipient devices in the immutable delivery plan
    -- (originator actor excluded; matches the authority required_recipient
    -- set). 0 only for legacy/non-message attempts; the sender verdict uses it
    -- as the local x/N denominator, never as a delivery fact by itself.
    required_device_count INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    FOREIGN KEY(command_id) REFERENCES messaging_local_commands(command_id)
);
CREATE TABLE IF NOT EXISTS messaging_interaction_intents (
    command_id TEXT PRIMARY KEY,
    intent_id TEXT NOT NULL,
    replaces_command_id TEXT NOT NULL DEFAULT '',
    conversation_id TEXT NOT NULL,
    target_message_id TEXT NOT NULL,
    interaction_kind TEXT NOT NULL,
    edited_text TEXT,
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    FOREIGN KEY(command_id) REFERENCES messaging_local_commands(command_id)
);
CREATE TABLE IF NOT EXISTS messaging_conversation_command_intents (
    command_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    intent_kind TEXT NOT NULL
        CHECK(intent_kind IN ('update', 'dissolve')),
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    FOREIGN KEY(command_id) REFERENCES messaging_local_commands(command_id)
);
CREATE INDEX IF NOT EXISTS idx_messaging_conversation_command_intents_pending
    ON messaging_conversation_command_intents(state, created_at_unix_ms);
CREATE TABLE IF NOT EXISTS messaging_member_authority_intents (
    command_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    action INTEGER NOT NULL,
    target_ptid TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    FOREIGN KEY(command_id) REFERENCES messaging_local_commands(command_id)
);
CREATE INDEX IF NOT EXISTS idx_messaging_member_authority_intents_pending
    ON messaging_member_authority_intents(state, created_at_unix_ms);
CREATE TABLE IF NOT EXISTS messaging_command_outbox (
    command_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    command_bytes BLOB NOT NULL,
    admission_context_sha256 BLOB NOT NULL DEFAULT X''
        CHECK(length(admission_context_sha256) IN (0, 32)),
    state TEXT NOT NULL,
    attempt_count INTEGER NOT NULL,
    next_attempt_at_unix_ms INTEGER NOT NULL,
    last_error_code TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    FOREIGN KEY(command_id) REFERENCES messaging_local_commands(command_id)
);
CREATE INDEX IF NOT EXISTS idx_messaging_command_outbox_due
    ON messaging_command_outbox(state, next_attempt_at_unix_ms);
CREATE TABLE IF NOT EXISTS messaging_inbox_items (
    item_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    lane_sequence INTEGER NOT NULL,
    consumer_epoch INTEGER NOT NULL,
    payload_sha256 BLOB NOT NULL CHECK(length(payload_sha256) = 32),
    payload BLOB NOT NULL,
    state TEXT NOT NULL,
    claimed_at_unix_ms INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messaging_inbox_lane
    ON messaging_inbox_items(lane_sequence);
-- MP-D34: per-device delivered facts projected from inbound MessageReceipt
-- inbox items. The originator consumes these for the local x/N verdict;
-- counts are projection-only (never sent back, never a wire fact), and a
-- missing row set means "no fact" rather than "not delivered".
CREATE TABLE IF NOT EXISTS messaging_message_delivery_devices (
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    consumer_ptid TEXT NOT NULL,
    consumer_device_id TEXT NOT NULL,
    delivered_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(
        conversation_id, message_id, consumer_ptid, consumer_device_id
    )
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_messaging_delivery_devices_message
    ON messaging_message_delivery_devices(conversation_id, message_id);
CREATE TABLE IF NOT EXISTS messaging_consumption_markers (
    item_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    payload_sha256 BLOB NOT NULL CHECK(length(payload_sha256) = 32),
    consumed_at_unix_ms INTEGER NOT NULL
);
-- Local dead-letter ledger for inbox items that failed deterministic content
-- validation. The raw payload stays in messaging_inbox_items and the lane
-- cursor advances normally (normal ack), so a poison conversation cannot
-- head-of-line-block every other conversation; the record keeps the reason
-- and receipt for inspection or later reprocessing.
CREATE TABLE IF NOT EXISTS messaging_rejected_items (
    item_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    lane_sequence INTEGER NOT NULL,
    consumer_epoch INTEGER NOT NULL,
    payload_sha256 BLOB NOT NULL CHECK(length(payload_sha256) = 32),
    reject_code TEXT NOT NULL,
    reject_detail TEXT NOT NULL DEFAULT '',
    receipt_id TEXT NOT NULL,
    receipt_bytes BLOB NOT NULL,
    rejected_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_lane_cursor (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    lane_sequence INTEGER NOT NULL,
    consumer_epoch INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_authority_heads (
    conversation_id TEXT PRIMARY KEY,
    event_sequence INTEGER NOT NULL,
    event_hash BLOB NOT NULL CHECK(length(event_hash) = 32),
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_authority_events (
    conversation_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_sequence INTEGER NOT NULL,
    event_hash BLOB NOT NULL CHECK(length(event_hash) = 32),
    committed_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, event_sequence),
    UNIQUE(conversation_id, event_id)
);
-- ADR-3: messaging_message_projections is merged into messaging_messages.
-- Fresh installs never create the legacy table; 20261029 databases are rebuilt
-- by the versioned migration in this module.
CREATE TABLE IF NOT EXISTS messaging_service_messages (
    conversation_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_sequence INTEGER NOT NULL,
    message_id TEXT NOT NULL,
    sender_ptid TEXT NOT NULL,
    sender_device_id TEXT NOT NULL,
    fallback_text TEXT NOT NULL,
    source_namespace TEXT NOT NULL DEFAULT '',
    content_bytes BLOB NOT NULL DEFAULT X'',
    source_context_bytes BLOB NOT NULL DEFAULT X'',
    committed_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, event_id),
    UNIQUE(conversation_id, message_id)
);
CREATE TABLE IF NOT EXISTS message_reactions (
    message_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    reaction TEXT NOT NULL,
    created_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(message_id, actor_ptid, reaction)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS message_pins (
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    pinned_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, message_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS read_cursors (
    conversation_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    last_read_sequence INTEGER NOT NULL DEFAULT 0,
    updated_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, actor_ptid)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS messaging_attachment_transfers (
    attachment_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    authority_station_id TEXT NOT NULL,
    direction INTEGER NOT NULL,
    state INTEGER NOT NULL,
    upload_id TEXT NOT NULL,
    generation INTEGER NOT NULL,
    descriptor_sha256 BLOB NOT NULL CHECK(length(descriptor_sha256) = 32),
    completed_chunk_bitmap BLOB NOT NULL,
    source_local_ref TEXT NOT NULL,
    partial_local_ref TEXT NOT NULL,
    object_key BLOB NOT NULL CHECK(length(object_key) = 32),
    base_nonce BLOB NOT NULL CHECK(length(base_nonce) = 12),
    plaintext_size INTEGER NOT NULL,
    chunk_size INTEGER NOT NULL,
    attempt_count INTEGER NOT NULL,
    next_attempt_at_unix_ms INTEGER NOT NULL,
    last_error_code INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messaging_attachment_transfers_due
    ON messaging_attachment_transfers(state, next_attempt_at_unix_ms);
CREATE TABLE IF NOT EXISTS messaging_attachment_drafts (
    attachment_id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    plaintext_sha256 BLOB NOT NULL CHECK(length(plaintext_sha256) = 32),
    content_kind INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    descriptor_bytes BLOB,
    voice_note_bytes BLOB NOT NULL DEFAULT X'',
    created_at_unix_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messaging_attachment_drafts_message
    ON messaging_attachment_drafts(message_id, attachment_id);
CREATE TABLE IF NOT EXISTS messaging_attachment_projections (
    message_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    storage_ref TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    content_kind INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    plaintext_size INTEGER NOT NULL,
    plaintext_sha256 BLOB NOT NULL CHECK(length(plaintext_sha256) = 32),
    object_key BLOB NOT NULL CHECK(length(object_key) = 32),
    base_nonce BLOB NOT NULL CHECK(length(base_nonce) = 12),
    descriptor_bytes BLOB NOT NULL,
    voice_note_bytes BLOB NOT NULL DEFAULT X'',
    availability_state TEXT NOT NULL,
    local_cache_path TEXT,
    PRIMARY KEY(message_id, attachment_id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS messaging_message_search_fts USING fts5(
    conversation_id UNINDEXED,
    message_id UNINDEXED,
    plaintext,
    attachment_filenames,
    tokenize = 'unicode61'
);
CREATE TABLE IF NOT EXISTS chat_storage_policy (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    station_peer_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    retention_preset INTEGER NOT NULL CHECK(retention_preset IN (1, 2, 3, 4)),
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_retention_floor (
    station_peer_id TEXT NOT NULL,
    actor_ptid TEXT NOT NULL,
    device_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    pruned_through_sequence INTEGER NOT NULL,
    authority_event_hash BLOB NOT NULL CHECK(length(authority_event_hash) = 32),
    policy_cutoff_unix_ms INTEGER,
    reason TEXT NOT NULL CHECK (reason IN ('policy', 'manual_clear')),
    updated_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(station_peer_id, actor_ptid, device_id, conversation_id)
);
CREATE TABLE IF NOT EXISTS message_redaction_tombstones (
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('hidden_for_actor', 'retracted')),
    authority_sequence INTEGER NOT NULL,
    authority_event_hash BLOB NOT NULL CHECK(length(authority_event_hash) = 32),
    applied_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(conversation_id, message_id, kind)
);
CREATE TABLE IF NOT EXISTS chat_cleanup_journal (
    operation_id TEXT PRIMARY KEY,
    scope_kind TEXT NOT NULL CHECK (
        scope_kind IN ('cache', 'conversation', 'retention', 'actor_hide', 'retract')
    ),
    conversation_id TEXT,
    scope_revision TEXT NOT NULL,
    state TEXT NOT NULL CHECK (
        state IN (
            'planned', 'deleting_rows', 'deleting_files',
            'compacting', 'compaction_pending', 'paused_scope_inactive',
            'succeeded', 'failed_retryable', 'failed_terminal', 'cancelled'
        )
    ),
    estimated_reclaimable_bytes INTEGER NOT NULL,
    physical_bytes_before INTEGER NOT NULL,
    physical_bytes_after INTEGER,
    retention_preset INTEGER,
    policy_cutoff_unix_ms INTEGER,
    last_error_code TEXT,
    created_at_unix_ms INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_cleanup_journal_resume
    ON chat_cleanup_journal(scope_kind, scope_revision, updated_at_unix_ms DESC);
CREATE TABLE IF NOT EXISTS chat_cleanup_items (
    operation_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    item_kind TEXT NOT NULL CHECK (
        item_kind IN ('projection', 'fts', 'interaction', 'transfer', 'file')
    ),
    target_ref TEXT NOT NULL,
    expected_size_bytes INTEGER NOT NULL,
    expected_digest BLOB CHECK(expected_digest IS NULL OR length(expected_digest) = 32),
    state TEXT NOT NULL CHECK (
        state IN (
            'pending', 'deleted', 'skipped_protected',
            'failed_retryable', 'failed_terminal'
        )
    ),
    last_error_code TEXT,
    updated_at_unix_ms INTEGER NOT NULL,
    PRIMARY KEY(operation_id, item_id),
    FOREIGN KEY(operation_id) REFERENCES chat_cleanup_journal(operation_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS messaging_trust (
    peer_ptid TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    verified_at_unix_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messaging_receipt_outbox (
    receipt_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    receipt_bytes BLOB NOT NULL,
    state TEXT NOT NULL,
    last_error_code TEXT NOT NULL DEFAULT '',
    created_at_unix_ms INTEGER NOT NULL,
    updated_at_unix_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messaging_schema_baseline (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    identity INTEGER NOT NULL CHECK(identity = 20261217)
);
INSERT OR IGNORE INTO messaging_schema_baseline(id, identity)
VALUES (1, 20261217);
"#;

/// Current canonical schema identity (ADR-3 single timeline table).
pub const CURRENT_SCHEMA_IDENTITY: i64 = 20261217;
/// Previous frozen baseline whose two content tables are rebuilt into the
/// `messaging_messages` table by the versioned migration.
pub const LEGACY_SCHEMA_IDENTITY: i64 = 20261029;

pub trait MessagingSchemaBackend {
    fn execute_batch(&self, sql: &str) -> Result<(), String>;
    fn table_exists(&self, table: &str) -> Result<bool, String>;
    fn column_exists(&self, table: &str, column: &str) -> Result<bool, String>;
    fn query_i64(&self, sql: &str) -> Result<i64, String>;
}

/// Additive, single-writer schema migrations for databases already on the
/// frozen canonical baseline. Each tuple is `(table, column, ddl)`; the column
/// check runs inside the schema transaction, so each migration applies at
/// most once. New columns MUST be additive (`NOT NULL DEFAULT` on existing
/// rows); destructive changes require a new baseline, never an entry here.
const ADDITIVE_COLUMN_MIGRATIONS: &[(&str, &str, &str)] = &[
    (
        // Original outbox owns the immutable approved native send context.
        // Empty means an ordinary UI command, never an Agent replay locator.
        "messaging_command_outbox",
        "admission_context_sha256",
        "ALTER TABLE messaging_command_outbox \
         ADD COLUMN admission_context_sha256 BLOB NOT NULL DEFAULT X'' \
         CHECK(length(admission_context_sha256) IN (0, 32))",
    ),
    (
        // MP-D33: device-local send-intent idempotency.
        "messaging_pending_messages",
        "send_intent_id",
        "ALTER TABLE messaging_pending_messages \
         ADD COLUMN send_intent_id TEXT NOT NULL DEFAULT ''",
    ),
    (
        // MP-D34: immutable required-device denominator for x/N verdicts.
        "messaging_command_attempts",
        "required_device_count",
        "ALTER TABLE messaging_command_attempts \
         ADD COLUMN required_device_count INTEGER NOT NULL DEFAULT 0",
    ),
    (
        // @mentions: compact JSON of the in-ciphertext mention set so retries
        // re-encode the same private body. Empty string = no mentions.
        "messaging_pending_messages",
        "mentions_json",
        "ALTER TABLE messaging_pending_messages \
         ADD COLUMN mentions_json TEXT NOT NULL DEFAULT ''",
    ),
    (
        // @mentions: denormalized mention set for the read/projection path so
        // renderers and the local mention-notification gate need not re-decode.
        "messaging_message_projections",
        "mentions_json",
        "ALTER TABLE messaging_message_projections \
         ADD COLUMN mentions_json TEXT NOT NULL DEFAULT ''",
    ),
];

/// Backfill the unified table from the two legacy content tables. The canonical
/// batch has already created the empty `messaging_messages` table and the FTS
/// table. Authority rows land first; in-flight pending rows then insert or, on
/// the rare overlap (crash window), merge only transport columns and never
/// overwrite authority event/content/moderation fields.
const LEGACY_REBUILD_BACKFILL_SQL: &str = r#"
INSERT INTO messaging_messages (
    conversation_id, message_id, conversation_kind, command_kind,
    sender_ptid, sender_device_id, send_intent_id, plaintext, mentions_json,
    reply_to_message_id, thread_root_message_id, created_at_unix_ms,
    committed_at_unix_ms, event_id, event_sequence, delivery_state,
    attempt_count, next_attempt_at_unix_ms, last_error_code,
    edited_text, edited_at_unix_ms, retracted, hidden_for_actor,
    moderated, moderation_reason_code
)
SELECT
    j.conversation_id, j.message_id, COALESCE(c.kind, 1), 1,
    j.sender_ptid, j.sender_device_id, '', j.plaintext,
    COALESCE(j.mentions_json, ''), COALESCE(j.reply_to_message_id, ''),
    COALESCE(j.thread_root_message_id, ''), j.committed_at_unix_ms,
    j.committed_at_unix_ms, j.event_id, j.event_sequence, j.delivery_state,
    0, 0, '', j.edited_text, j.edited_at_unix_ms, j.retracted,
    j.hidden_for_actor, j.moderated, j.moderation_reason_code
FROM messaging_message_projections j
LEFT JOIN messaging_conversations c ON c.conversation_id = j.conversation_id;

-- In-flight pending rows that have no authority row yet become new rows.
INSERT INTO messaging_messages (
    conversation_id, message_id, conversation_kind, command_kind,
    sender_ptid, sender_device_id, send_intent_id, plaintext, mentions_json,
    reply_to_message_id, thread_root_message_id, created_at_unix_ms,
    committed_at_unix_ms, event_id, event_sequence, delivery_state,
    attempt_count, next_attempt_at_unix_ms, last_error_code,
    edited_text, edited_at_unix_ms, retracted, hidden_for_actor,
    moderated, moderation_reason_code
)
SELECT
    p.conversation_id, p.message_id, p.conversation_kind, p.command_kind,
    p.sender_ptid, p.sender_device_id, COALESCE(p.send_intent_id, ''),
    p.plaintext, COALESCE(p.mentions_json, ''),
    COALESCE(p.reply_to_message_id, ''), COALESCE(p.thread_root_message_id, ''),
    p.created_at_unix_ms, NULL, '', NULL, p.state,
    p.attempt_count, p.next_attempt_at_unix_ms, COALESCE(p.last_error_code, ''),
    NULL, NULL, 0, 0, 0, NULL
FROM messaging_pending_messages p
WHERE NOT EXISTS (
    SELECT 1 FROM messaging_messages m
    WHERE m.conversation_id = p.conversation_id
      AND m.message_id = p.message_id
);

-- Rare overlap (crash window): the authority row already exists. Merge only
-- transport columns; never overwrite authority state/event/content.
UPDATE messaging_messages
SET conversation_kind = (
        SELECT p.conversation_kind FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id),
    command_kind = (
        SELECT p.command_kind FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id),
    send_intent_id = (
        SELECT COALESCE(p.send_intent_id, '') FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id),
    attempt_count = (
        SELECT p.attempt_count FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id),
    next_attempt_at_unix_ms = (
        SELECT p.next_attempt_at_unix_ms FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id),
    last_error_code = (
        SELECT COALESCE(p.last_error_code, '') FROM messaging_pending_messages p
        WHERE p.conversation_id = messaging_messages.conversation_id
          AND p.message_id = messaging_messages.message_id)
WHERE EXISTS (
    SELECT 1 FROM messaging_pending_messages p
    WHERE p.conversation_id = messaging_messages.conversation_id
      AND p.message_id = messaging_messages.message_id
);

DELETE FROM messaging_message_search_fts;
-- Mirror the live refresh indexer: edited text wins, and retracted /
-- actor-hidden / moderated rows are not indexed (the refresh path deletes
-- their FTS row and inserts nothing).
INSERT INTO messaging_message_search_fts (
    conversation_id, message_id, plaintext, attachment_filenames
)
SELECT
    m.conversation_id, m.message_id, COALESCE(m.edited_text, m.plaintext),
    COALESCE((
        SELECT group_concat(a.filename, ' ')
        FROM messaging_attachment_projections a
        WHERE a.message_id = m.message_id
    ), '')
FROM messaging_messages m
WHERE m.retracted = 0
  AND m.hidden_for_actor = 0
  AND m.moderated = 0;
"#;

/// Drop the legacy content tables and rebuild the baseline table so its CHECK
/// accepts the new identity. Runs only after the Rust reconciliation passes.
const LEGACY_REBUILD_FINALIZE_SQL: &str = r#"
DROP TABLE messaging_pending_messages;
DROP TABLE messaging_message_projections;
CREATE TABLE messaging_schema_baseline_v2 (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    identity INTEGER NOT NULL CHECK(identity = 20261217)
);
INSERT INTO messaging_schema_baseline_v2(id, identity) VALUES (1, 20261217);
DROP TABLE messaging_schema_baseline;
ALTER TABLE messaging_schema_baseline_v2 RENAME TO messaging_schema_baseline;
"#;

/// Audited delivery lifecycle vocabulary. The legacy pending transport states
/// (`pending`/`submitted`/`retry_wait`/`failed`) were already read as
/// `delivery_state` through the old UNION; the authority verdict states are
/// `accepted`/`delivered`/`read` (ranked) plus MP-D34 aggregate labels.
pub const DELIVERY_STATE_PENDING: &str = "pending";
pub const DELIVERY_STATE_DRAFT: &str = "draft";
pub const DELIVERY_STATE_SUBMITTED: &str = "submitted";
pub const DELIVERY_STATE_RETRY_WAIT: &str = "retry_wait";
pub const DELIVERY_STATE_FAILED: &str = "failed";
pub const DELIVERY_STATE_ACCEPTED: &str = "accepted";
pub const DELIVERY_STATE_DELIVERED: &str = "delivered";
pub const DELIVERY_STATE_READ: &str = "read";

/// Normalize a legacy/raw state into the canonical column spelling. The
/// vocabulary is shared verbatim with the old UNION, so recognized values pass
/// through; only empty input collapses to `pending`. Unknown forward-compatible
/// labels are preserved rather than guessed into a wrong state.
pub fn normalize_delivery_state(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        DELIVERY_STATE_PENDING.to_string()
    } else {
        trimmed.to_string()
    }
}

pub fn ensure_messaging_schema<B: MessagingSchemaBackend>(backend: &B) -> Result<(), String> {
    let has_store = backend.table_exists("messaging_device_identity")?;
    let has_baseline = backend.table_exists("messaging_schema_baseline")?;
    if has_store != has_baseline {
        return Err(
            "messaging schema is outside the canonical baseline; reset the local database"
                .to_string(),
        );
    }
    let identity = if has_baseline {
        Some(backend.query_i64("SELECT identity FROM messaging_schema_baseline WHERE id = 1")?)
    } else {
        None
    };
    let is_legacy = identity == Some(LEGACY_SCHEMA_IDENTITY);
    if has_baseline && identity != Some(CURRENT_SCHEMA_IDENTITY) && !is_legacy {
        return Err(
            "messaging schema baseline identity is invalid; reset the local database".to_string(),
        );
    }

    backend.execute_batch("PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;")?;
    let installation = (|| {
        // Additive column migrations must precede the canonical batch: the
        // batch creates new indexes that reference the added column, and on
        // an existing database CREATE TABLE IF NOT EXISTS cannot add it.
        for (table, column, ddl) in ADDITIVE_COLUMN_MIGRATIONS {
            if backend.table_exists(table)? && !backend.column_exists(table, column)? {
                backend.execute_batch(ddl)?;
            }
        }
        backend.execute_batch(MESSAGING_SCHEMA_SQL)?;
        if is_legacy {
            migrate_legacy_single_timeline(backend)?;
        }
        validate_canonical_baseline(backend)
    })();
    match installation {
        Ok(()) => backend.execute_batch("COMMIT;"),
        Err(error) => {
            let rollback = backend.execute_batch("ROLLBACK;");
            match rollback {
                Ok(()) => Err(error),
                Err(rollback_error) => Err(format!(
                    "{error}; rollback shared messaging schema installation: {rollback_error}"
                )),
            }
        }
    }
}

/// Rebuild the 20261029 two-table store into the single timeline table. Both a
/// row-count reconciliation and a content fingerprint must match before the
/// legacy tables are dropped; any mismatch returns an error so the outer
/// transaction rolls back.
fn migrate_legacy_single_timeline<B: MessagingSchemaBackend>(backend: &B) -> Result<(), String> {
    backend.execute_batch(LEGACY_REBUILD_BACKFILL_SQL)?;

    let authority_count =
        backend.query_i64("SELECT COUNT(*) FROM messaging_message_projections")?;
    let pending_only_count = backend.query_i64(
        "SELECT COUNT(*) FROM messaging_pending_messages p
         WHERE NOT EXISTS (
             SELECT 1 FROM messaging_message_projections j
             WHERE j.conversation_id = p.conversation_id
               AND j.message_id = p.message_id
         )",
    )?;
    let merged_count = backend.query_i64("SELECT COUNT(*) FROM messaging_messages")?;
    let expected = authority_count + pending_only_count;
    if merged_count != expected {
        return Err(format!(
            "messaging single-timeline migration reconciliation failed: merged={merged_count} expected={expected} (authority={authority_count}, pending_only={pending_only_count})"
        ));
    }

    // Content fingerprint: a bounded polynomial length digest over the columns
    // that define a message's identity/body/relations. It catches column
    // truncation, swaps and lost content that a bare row count cannot. The
    // merged table is authority content plus pending-only content (overlap
    // rows keep the authority content because the overlap UPDATE only touches
    // transport columns), so the source and target fingerprints must agree.
    let authority_fp = backend.query_i64(&format!(
        "SELECT COALESCE(SUM(({CONTENT_FP_EXPR}) % {FP_MOD}), 0) % {FP_MOD} \
         FROM messaging_message_projections j"
    ))?;
    let pending_only_fp = backend.query_i64(&format!(
        "SELECT COALESCE(SUM(({CONTENT_FP_EXPR_P}) % {FP_MOD}), 0) % {FP_MOD} \
         FROM messaging_pending_messages p \
         WHERE NOT EXISTS (SELECT 1 FROM messaging_message_projections j \
                           WHERE j.conversation_id = p.conversation_id \
                             AND j.message_id = p.message_id)"
    ))?;
    let merged_fp = backend.query_i64(&format!(
        "SELECT COALESCE(SUM(({CONTENT_FP_EXPR_M}) % {FP_MOD}), 0) % {FP_MOD} \
         FROM messaging_messages m"
    ))?;
    let expected_fp = (authority_fp + pending_only_fp) % FP_MOD;
    if merged_fp != expected_fp {
        return Err(format!(
            "messaging single-timeline content fingerprint mismatch: merged={merged_fp} expected={expected_fp} (authority={authority_fp}, pending_only={pending_only_fp})"
        ));
    }

    backend.execute_batch(LEGACY_REBUILD_FINALIZE_SQL)
}

/// Modulus keeps the aggregate fingerprint bounded for very large stores.
const FP_MOD: i64 = 1_000_003;
/// Per-row content fingerprint over canonical non-null content columns for the
/// projection source alias `j`.
const CONTENT_FP_EXPR: &str = "(length(j.conversation_id) * 104729 \
     + length(j.message_id) * 1000003 \
     + length(j.plaintext) * 97 \
     + length(COALESCE(j.mentions_json, '')) * 31 \
     + length(COALESCE(j.reply_to_message_id, '')) * 17 \
     + length(COALESCE(j.thread_root_message_id, '')) * 13)";
/// Same fingerprint for the pending source alias `p`.
const CONTENT_FP_EXPR_P: &str = "(length(p.conversation_id) * 104729 \
     + length(p.message_id) * 1000003 \
     + length(p.plaintext) * 97 \
     + length(COALESCE(p.mentions_json, '')) * 31 \
     + length(COALESCE(p.reply_to_message_id, '')) * 17 \
     + length(COALESCE(p.thread_root_message_id, '')) * 13)";
/// Same fingerprint for the merged table alias `m`.
const CONTENT_FP_EXPR_M: &str = "(length(m.conversation_id) * 104729 \
     + length(m.message_id) * 1000003 \
     + length(m.plaintext) * 97 \
     + length(COALESCE(m.mentions_json, '')) * 31 \
     + length(COALESCE(m.reply_to_message_id, '')) * 17 \
     + length(COALESCE(m.thread_root_message_id, '')) * 13)";

fn validate_canonical_baseline<B: MessagingSchemaBackend>(backend: &B) -> Result<(), String> {
    let matching_baselines = backend.query_i64(
        "SELECT COUNT(*) FROM messaging_schema_baseline
         WHERE id = 1 AND identity = 20261217",
    )?;
    if matching_baselines != 1 {
        return Err(
            "messaging schema baseline identity is invalid; reset the local database".to_string(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::BTreeSet;

    struct SyntheticBackend {
        tables: RefCell<BTreeSet<String>>,
        columns: RefCell<BTreeSet<(String, String)>>,
        baseline_rows: Cell<i64>,
        identity: Cell<i64>,
        batches: RefCell<Vec<String>>,
    }

    impl SyntheticBackend {
        fn fresh() -> Self {
            Self {
                tables: RefCell::new(BTreeSet::new()),
                columns: RefCell::new(BTreeSet::new()),
                baseline_rows: Cell::new(0),
                identity: Cell::new(0),
                batches: RefCell::new(Vec::new()),
            }
        }

        fn non_canonical() -> Self {
            let backend = Self::fresh();
            backend
                .tables
                .borrow_mut()
                .insert("messaging_device_identity".to_string());
            backend
        }
    }

    impl MessagingSchemaBackend for SyntheticBackend {
        fn execute_batch(&self, sql: &str) -> Result<(), String> {
            self.batches.borrow_mut().push(sql.to_string());
            if let Some((table, column)) = parse_add_column_ddl(sql) {
                self.columns.borrow_mut().insert((table, column));
            }
            if sql == MESSAGING_SCHEMA_SQL {
                let existed = self.tables.borrow().contains("messaging_pending_messages");
                self.tables
                    .borrow_mut()
                    .insert("messaging_device_identity".to_string());
                self.tables
                    .borrow_mut()
                    .insert("messaging_schema_baseline".to_string());
                self.tables
                    .borrow_mut()
                    .insert("messaging_messages".to_string());
                // CREATE TABLE IF NOT EXISTS adds the column only when the
                // table is newly created; an existing table is untouched.
                if !existed {
                    self.columns.borrow_mut().insert((
                        "messaging_pending_messages".to_string(),
                        "send_intent_id".to_string(),
                    ));
                }
                self.baseline_rows.set(1);
                // A fresh canonical batch installs the current identity; a
                // pre-existing legacy identity is preserved until finalize.
                if self.identity.get() == 0 {
                    self.identity.set(CURRENT_SCHEMA_IDENTITY);
                }
            }
            if sql == LEGACY_REBUILD_FINALIZE_SQL {
                self.identity.set(CURRENT_SCHEMA_IDENTITY);
                self.tables
                    .borrow_mut()
                    .remove("messaging_pending_messages");
                self.tables
                    .borrow_mut()
                    .remove("messaging_message_projections");
            }
            Ok(())
        }

        fn table_exists(&self, table: &str) -> Result<bool, String> {
            Ok(self.tables.borrow().contains(table))
        }

        fn column_exists(&self, table: &str, column: &str) -> Result<bool, String> {
            Ok(self
                .columns
                .borrow()
                .contains(&(table.to_string(), column.to_string())))
        }

        fn query_i64(&self, sql: &str) -> Result<i64, String> {
            if sql.contains("SELECT identity FROM messaging_schema_baseline") {
                return Ok(self.identity.get());
            }
            if sql.contains("identity = 20261217") {
                return Ok(if self.identity.get() == CURRENT_SCHEMA_IDENTITY {
                    1
                } else {
                    0
                });
            }
            // The synthetic backend does not model row counts; the migration
            // reconciliation compares three counts that all default to zero.
            Ok(0)
        }
    }

    fn parse_add_column_ddl(sql: &str) -> Option<(String, String)> {
        let tail = sql
            .strip_prefix("ALTER TABLE ")
            .filter(|_| sql.contains("ADD COLUMN"))?;
        let mut parts = tail.split_whitespace();
        let table = parts.next()?;
        let add_keyword = parts.next()?;
        let column_keyword = parts.next()?;
        if add_keyword != "ADD" || column_keyword != "COLUMN" {
            return None;
        }
        let column = parts.next()?;
        Some((table.to_string(), column.to_string()))
    }

    #[test]
    fn fresh_store_installs_the_canonical_baseline() {
        let backend = SyntheticBackend::fresh();

        ensure_messaging_schema(&backend).expect("fresh install");

        assert_eq!(
            backend.batches.borrow().as_slice(),
            [
                "PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;",
                MESSAGING_SCHEMA_SQL,
                "COMMIT;",
            ],
        );
    }

    #[test]
    fn existing_store_without_baseline_requires_reset() {
        let backend = SyntheticBackend::non_canonical();

        let error = ensure_messaging_schema(&backend).expect_err("reset required");

        assert!(error.contains("reset the local database"));
        assert!(backend.batches.borrow().is_empty());
    }

    #[test]
    fn invalid_baseline_identity_requires_reset() {
        let backend = SyntheticBackend::fresh();
        backend
            .tables
            .borrow_mut()
            .extend(["messaging_device_identity", "messaging_schema_baseline"].map(str::to_string));

        let error = ensure_messaging_schema(&backend).expect_err("reset required");

        assert!(error.contains("baseline identity is invalid"));
        assert!(backend.batches.borrow().is_empty());
    }

    #[test]
    fn baseline_store_without_additive_columns_gets_migrations() {
        // Simulate a frozen-baseline DB created before MP-D33/MP-D34: tables
        // exist and the baseline row is valid, but the additive columns are
        // absent.
        let backend = SyntheticBackend::fresh();
        backend.tables.borrow_mut().extend(
            [
                "messaging_device_identity",
                "messaging_schema_baseline",
                "messaging_pending_messages",
                "messaging_command_attempts",
            ]
            .map(str::to_string),
        );
        backend.identity.set(LEGACY_SCHEMA_IDENTITY);

        ensure_messaging_schema(&backend).expect("additive migration");

        let batches = backend.batches.borrow();
        assert!(
            batches
                .iter()
                .any(|sql| sql.contains("ALTER TABLE messaging_pending_messages")
                    && sql.contains("send_intent_id")),
            "expected additive send_intent_id migration, got: {batches:?}"
        );
        assert!(backend.columns.borrow().contains(&(
            "messaging_pending_messages".to_string(),
            "send_intent_id".to_string()
        )));
        assert!(
            batches
                .iter()
                .any(|sql| sql.contains("ALTER TABLE messaging_command_attempts")
                    && sql.contains("required_device_count")),
            "expected additive required_device_count migration, got: {batches:?}"
        );
        assert!(backend.columns.borrow().contains(&(
            "messaging_command_attempts".to_string(),
            "required_device_count".to_string()
        )));

        // A second run must not re-issue the ALTER.
        drop(batches);
        backend.batches.borrow_mut().clear();
        ensure_messaging_schema(&backend).expect("idempotent re-run");
        assert!(
            !backend
                .batches
                .borrow()
                .iter()
                .any(|sql| sql.contains("ALTER TABLE")),
            "additive migration must apply once"
        );
    }
}
