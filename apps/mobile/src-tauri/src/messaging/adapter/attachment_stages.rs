//! Durable completed composer sources. Partial byte streams stay engine-local.
use super::MobileMessagingStore;
use messaging_core::proto::chat::AttachmentSourceStageRecord;
use prost::Message;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::{Component, Path};

const MAX_STAGE_COUNT: i64 = 128;
const MAX_STAGE_BYTES: i64 = 512 * 1024 * 1024;

#[derive(Debug)]
pub(crate) struct AdoptedComposerMessage {
    pub message_id: String,
    pub plaintext: String,
    pub reply_to_message_id: String,
    pub thread_root_message_id: String,
    pub attachment_ids: Vec<String>,
}

pub(super) fn initialize(connection: &Connection) -> Result<(), String> {
    connection.execute_batch(
        "CREATE TABLE IF NOT EXISTS mobile_attachment_source_stages(
            stage_id TEXT PRIMARY KEY NOT NULL,
            conversation_id TEXT NOT NULL,
            source_local_ref TEXT UNIQUE NOT NULL,
            plaintext_size INTEGER NOT NULL,
            record_bytes BLOB NOT NULL
        );",
    ).map_err(|error| error.to_string())
}

impl MobileMessagingStore {
    /// An iOS data container can move while its encrypted database is retained.
    /// Rebind only this profile's engine-managed sources and cache, atomically,
    /// before startup cleanup or workers inspect their durable ownership.
    pub(crate) fn rebind_attachment_paths(&self, root: &Path) -> Result<(), String> {
        self.with_transaction(|transaction| {
            for (table, column) in [
                ("mobile_attachment_source_stages", "source_local_ref"),
                ("messaging_attachment_transfers", "source_local_ref"),
                ("messaging_attachment_transfers", "partial_local_ref"),
                ("messaging_attachment_projections", "local_cache_path"),
            ] {
                let paths = {
                    let mut statement = transaction.prepare(&format!(
                        "SELECT DISTINCT {column} FROM {table}
                         WHERE {column} IS NOT NULL AND {column} <> ''",
                    )).map_err(|error| error.to_string())?;
                    let rows = statement.query_map([], |row| row.get::<_, String>(0))
                        .map_err(|error| error.to_string())?;
                    rows.collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())?
                };
                for old in paths {
                    if let Some(current) = relocated_attachment_path(&old, root)? {
                        transaction.execute(
                            &format!("UPDATE {table} SET {column}=?1 WHERE {column}=?2"),
                            params![current, old],
                        ).map_err(|error| error.to_string())?;
                    }
                }
            }
            Ok(())
        })
    }

    pub(crate) fn save_attachment_source_stage(
        &self,
        source: &str,
        record: &AttachmentSourceStageRecord,
    ) -> Result<(), String> {
        if source.is_empty() || record.stage_id.len() != 26 || record.conversation_id.is_empty()
            || record.plaintext_size == 0 || record.plaintext_sha256.len() != 32
        {
            return Err("mobile attachment source commitment is invalid".into());
        }
        let size = i64::try_from(record.plaintext_size)
            .map_err(|_| "mobile attachment source size overflow")?;
        self.with_transaction(|transaction| {
            let (count, bytes): (i64, i64) = transaction.query_row(
                "SELECT COUNT(*), COALESCE(SUM(plaintext_size), 0)
                 FROM mobile_attachment_source_stages WHERE stage_id != ?1",
                params![record.stage_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).map_err(|error| error.to_string())?;
            if count >= MAX_STAGE_COUNT || size > MAX_STAGE_BYTES - bytes {
                return Err("FILE_DRAFT_CAPACITY".into());
            }
            transaction.execute(
                "INSERT INTO mobile_attachment_source_stages
                 (stage_id, source_local_ref, plaintext_size, record_bytes, conversation_id)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![record.stage_id, source, size, record.encode_to_vec(), record.conversation_id],
            ).map_err(|error| error.to_string())?;
            Ok(())
        })
    }

    pub(crate) fn conversation_attachment_source_stages(
        &self,
        conversation_id: &str,
    ) -> Result<Vec<AttachmentSourceStageRecord>, String> {
        let connection = self.connection.lock()
            .map_err(|_| "mobile messaging store lock poisoned")?;
        let mut statement = connection.prepare(
            "SELECT record_bytes FROM mobile_attachment_source_stages
             WHERE conversation_id=?1 ORDER BY stage_id",
        ).map_err(|error| error.to_string())?;
        let rows = statement.query_map(params![conversation_id], |row| row.get::<_, Vec<u8>>(0))
            .map_err(|error| error.to_string())?;
        rows.map(|row| {
            let bytes = row.map_err(|error| error.to_string())?;
            let record = AttachmentSourceStageRecord::decode(bytes.as_slice())
                .map_err(|_| "FILE_DRAFT_INVALID".to_string())?;
            if record.conversation_id != conversation_id {
                return Err("FILE_DRAFT_INVALID".into());
            }
            Ok(record)
        }).collect()
    }

    // Transfer adoption is committed with the native message draft. Its existing
    // source reference recovers the submission even before the web envelope saves.
    pub(crate) fn attachment_source_message(
        &self,
        conversation_id: &str,
        source: &str,
    ) -> Result<Option<String>, String> {
        self.connection.lock().map_err(|_| "mobile messaging store lock poisoned")?
            .query_row(
                "SELECT message_id FROM messaging_attachment_transfers
                 WHERE conversation_id=?1 AND source_local_ref=?2",
                params![conversation_id, source], |row| row.get(0),
            ).optional().map_err(|error| error.to_string())
    }

    pub(crate) fn adopted_composer_message(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Option<AdoptedComposerMessage>, String> {
        let connection = self.connection.lock()
            .map_err(|_| "mobile messaging store lock poisoned")?;
        let mut message = connection.query_row(
            "SELECT message_id, plaintext, reply_to_message_id, thread_root_message_id
             FROM messaging_pending_messages WHERE conversation_id=?1 AND message_id=?2
             UNION ALL
             SELECT message_id, plaintext, reply_to_message_id, thread_root_message_id
             FROM messaging_message_projections WHERE conversation_id=?1 AND message_id=?2
             LIMIT 1",
            params![conversation_id, message_id],
            |row| Ok(AdoptedComposerMessage {
                message_id: row.get(0)?, plaintext: row.get(1)?,
                reply_to_message_id: row.get(2)?, thread_root_message_id: row.get(3)?,
                attachment_ids: Vec::new(),
            }),
        ).optional().map_err(|error| error.to_string())?;
        if let Some(message) = &mut message {
            let mut statement = connection.prepare(
                "SELECT attachment_id FROM messaging_attachment_transfers
                 WHERE conversation_id=?1 AND message_id=?2 ORDER BY attachment_id",
            ).map_err(|error| error.to_string())?;
            message.attachment_ids = statement.query_map(params![conversation_id, message_id], |row| row.get(0))
                .map_err(|error| error.to_string())?
                .collect::<Result<Vec<String>, _>>().map_err(|error| error.to_string())?;
        }
        Ok(message)
    }

    pub(crate) fn attachment_source_stage(
        &self,
        stage_id: &str,
    ) -> Result<Option<AttachmentSourceStageRecord>, String> {
        let bytes: Option<Vec<u8>> = self.connection.lock()
            .map_err(|_| "mobile messaging store lock poisoned")?
            .query_row(
                "SELECT record_bytes FROM mobile_attachment_source_stages WHERE stage_id=?1",
                params![stage_id], |row| row.get(0),
            ).optional().map_err(|error| error.to_string())?;
        bytes.map(|bytes| {
            let record = AttachmentSourceStageRecord::decode(bytes.as_slice())
                .map_err(|_| "FILE_DRAFT_INVALID".to_string())?;
            if record.stage_id != stage_id || record.plaintext_sha256.len() != 32 {
                return Err("FILE_DRAFT_INVALID".into());
            }
            Ok(record)
        }).transpose()
    }

    pub(crate) fn owns_attachment_stage_source(&self, source: &str) -> Result<bool, String> {
        self.connection.lock().map_err(|_| "mobile messaging store lock poisoned")?
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM mobile_attachment_source_stages
                 WHERE source_local_ref=?1)",
                params![source], |row| row.get(0),
            ).map_err(|error| error.to_string())
    }

    pub(crate) fn remove_attachment_source_stage(&self, stage_id: &str) -> Result<(), String> {
        self.connection.lock().map_err(|_| "mobile messaging store lock poisoned")?
            .execute("DELETE FROM mobile_attachment_source_stages WHERE stage_id=?1",
                params![stage_id]).map_err(|error| error.to_string())?;
        Ok(())
    }
}

fn relocated_attachment_path(source: &str, root: &Path) -> Result<Option<String>, String> {
    let profile = root.file_name().and_then(|value| value.to_str())
        .ok_or("mobile attachment profile path is invalid")?;
    if root.parent().and_then(Path::file_name) != Some(std::ffi::OsStr::new("attachments")) {
        return Err("mobile attachment root is invalid".into());
    }
    let marker = format!("/attachments/{profile}/");
    let Some((container, relative)) = source.rsplit_once(&marker) else { return Ok(None) };
    if !Path::new(container).is_absolute() {
        return Ok(None);
    }
    let mut components = Path::new(relative).components();
    let managed = matches!(components.next(), Some(Component::Normal(name))
        if name == "sources" || name == "cache");
    let leaf = matches!(components.next(), Some(Component::Normal(name))
        if name.to_str().is_some_and(|name| !name.is_empty()
            && name.bytes().all(|byte| byte.is_ascii_alphanumeric()
                || matches!(byte, b'.' | b'-' | b'_'))));
    if !managed || !leaf || components.next().is_some() {
        return Ok(None);
    }
    let current = root.join(relative).to_str()
        .ok_or("mobile attachment path is not UTF-8")?.to_string();
    Ok((current != source).then_some(current))
}

#[cfg(test)]
mod tests {
    use super::{relocated_attachment_path, MobileMessagingStore};
    use rusqlite::Connection;
    use std::path::Path;

    #[test]
    fn relocation_covers_only_managed_paths_in_the_same_profile() {
        let root = Path::new("/new-container/attachments/profile-1");
        for suffix in [
            "sources/01SOURCE.stage",
            "sources/01SOURCE.stage.transfer-01ATTACHMENT.part",
            "cache/01ATTACHMENT",
            "cache/01ATTACHMENT.part",
        ] {
            assert_eq!(
                relocated_attachment_path(&format!("/old-container/attachments/profile-1/{suffix}"), root).unwrap(),
                Some(format!("/new-container/attachments/profile-1/{suffix}")),
            );
        }
        for unchanged in [
            "/new-container/attachments/profile-1/sources/01SOURCE.stage",
            "/old-container/attachments/other-profile/sources/01SOURCE.stage",
            "/tmp/external-source",
            "/old-container/attachments/profile-1/sources/../foreign",
            "/old-container/attachments/profile-1/cache/nested/file",
        ] {
            assert_eq!(relocated_attachment_path(unchanged, root).unwrap(), None);
        }
    }

    #[test]
    fn relocation_rebinds_all_durable_path_columns_without_changing_transfer_state() {
        let store = MobileMessagingStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        {
            let connection = store.connection.lock().unwrap();
            connection.execute_batch(
                "INSERT INTO messaging_attachment_transfers VALUES (
                    'attachment', 'conversation', 'message', 'station', 1, 1, '', 0,
                    zeroblob(32), X'00', '/old/attachments/profile-1/sources/source.stage',
                    '/old/attachments/profile-1/sources/source.stage.transfer-attachment.part',
                    zeroblob(32), zeroblob(12), 17, 1024, 3, 10, 0, 10
                 );
                 INSERT INTO messaging_attachment_projections (
                    message_id, attachment_id, object_id, storage_ref, filename, mime_type,
                    plaintext_size, plaintext_sha256, object_key, base_nonce, descriptor_bytes,
                    availability_state, local_cache_path
                 ) VALUES (
                    'message', 'attachment', 'object', 'ref', 'note.txt', 'text/plain',
                    17, zeroblob(32), zeroblob(32), zeroblob(12), X'01', 'available',
                    '/old/attachments/profile-1/cache/attachment'
                 );",
            ).unwrap();
        }
        let root = Path::new("/new/attachments/profile-1");
        store.rebind_attachment_paths(root).unwrap();
        store.rebind_attachment_paths(root).unwrap();
        let connection = store.connection.lock().unwrap();
        let transfer: (String, String, i64, i64, Vec<u8>) = connection.query_row(
            "SELECT source_local_ref, partial_local_ref, state, attempt_count, completed_chunk_bitmap
             FROM messaging_attachment_transfers", [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        ).unwrap();
        assert_eq!(transfer, (
            "/new/attachments/profile-1/sources/source.stage".into(),
            "/new/attachments/profile-1/sources/source.stage.transfer-attachment.part".into(),
            1, 3, vec![0],
        ));
        let cache: String = connection.query_row(
            "SELECT local_cache_path FROM messaging_attachment_projections", [], |row| row.get(0),
        ).unwrap();
        assert_eq!(cache, "/new/attachments/profile-1/cache/attachment");
    }

    #[test]
    fn relocation_conflict_rolls_back_every_rebound_source() {
        let store = MobileMessagingStore::from_connection(Connection::open_in_memory().unwrap()).unwrap();
        {
            let connection = store.connection.lock().unwrap();
            connection.execute_batch(
                "INSERT INTO mobile_attachment_source_stages VALUES
                 ('first', 'conversation', '/old/attachments/profile-1/sources/a.stage', 1, X'01'),
                 ('second', 'conversation', '/old/attachments/profile-1/sources/b.stage', 1, X'02'),
                 ('conflict', 'conversation', '/new/attachments/profile-1/sources/b.stage', 1, X'03');",
            ).unwrap();
        }
        assert!(store.rebind_attachment_paths(Path::new("/new/attachments/profile-1")).is_err());
        let connection = store.connection.lock().unwrap();
        let first: String = connection.query_row(
            "SELECT source_local_ref FROM mobile_attachment_source_stages WHERE stage_id='first'",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(first, "/old/attachments/profile-1/sources/a.stage");
    }
}
