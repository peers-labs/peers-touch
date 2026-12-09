//! Rebuildable client-storage values inside the original encrypted scope store.
//! No new key vault, database, authority ledger, or cleanup lifecycle.

use super::*;

const MAX_REPLICA_VALUE_BYTES: usize = 32 * 1024 * 1024;
const MAX_REPLICA_TOTAL_BYTES: i64 = 128 * 1024 * 1024;
const MAX_REPLICA_RECORDS: i64 = 4096;

pub(super) fn initialize(connection: &Connection) -> ReliabilityResult<()> {
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS agent_replica (
            cache_key TEXT PRIMARY KEY,
            payload_blob BLOB NOT NULL
         );",
        )
        .map_err(|error| ReliabilityError::io("initialize derived Agent replica", error))
}

impl DraftStore {
    pub(crate) fn replica_get(&self, key: &str) -> ReliabilityResult<Option<String>> {
        validate_replica_key(key, &self.scope)?;
        let guard = self.lock_open()?;
        let encrypted: Option<Vec<u8>> = guard
            .connection
            .query_row(
                "SELECT payload_blob FROM agent_replica WHERE cache_key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|error| ReliabilityError::io("read derived Agent replica", error))?;
        encrypted
            .map(|bytes| {
                let plain = Zeroizing::new(decrypt(
                    &guard.draft_key,
                    &replica_aad(&guard.key_context, key),
                    &bytes,
                )?);
                String::from_utf8(plain.to_vec())
                    .map_err(|_| ReliabilityError::corrupt("Agent replica is not UTF-8"))
            })
            .transpose()
    }

    pub(crate) fn replica_set(&self, key: &str, value: &str) -> ReliabilityResult<()> {
        validate_replica_key(key, &self.scope)?;
        if value.len() > MAX_REPLICA_VALUE_BYTES {
            return Err(ReliabilityError::invalid(
                "Agent replica exceeds the transport payload bound",
            ));
        }
        // The original storage kernel envelope must agree with native scope.
        let envelope: serde_json::Value = serde_json::from_str(value)
            .map_err(|_| ReliabilityError::invalid("Agent replica envelope is not JSON"))?;
        if envelope["schemaVersion"].as_u64() != Some(1)
            || envelope["scope"]["app"].as_str() != Some("mobile")
            || envelope["scope"]["station"].as_str() != Some(self.scope.station_peer_id())
            || envelope["scope"]["actor"].as_str() != Some(self.scope.actor_ptid())
            || !matches!(
                envelope["domain"].as_str(),
                Some("agent.conversation" | "agent.message" | "agent.turn-event" | "agent.cursor")
            )
        {
            return Err(ReliabilityError::authentication(
                "Agent replica envelope scope does not match",
            ));
        }
        let guard = self.lock_open()?;
        let encrypted = encrypt(
            &guard.draft_key,
            &replica_aad(&guard.key_context, key),
            value.as_bytes(),
        )?;
        let transaction = guard
            .connection
            .unchecked_transaction()
            .map_err(|error| ReliabilityError::io("start Agent replica transaction", error))?;
        let (count, bytes): (i64, i64) = transaction.query_row(
            "SELECT COUNT(*), COALESCE(SUM(length(payload_blob)), 0) FROM agent_replica WHERE cache_key != ?1",
            [key], |row| Ok((row.get(0)?, row.get(1)?)),
        ).map_err(|error| ReliabilityError::io("read Agent replica capacity", error))?;
        if count >= MAX_REPLICA_RECORDS || bytes + encrypted.len() as i64 > MAX_REPLICA_TOTAL_BYTES
        {
            return Err(ReliabilityError::invalid("Agent replica capacity reached"));
        }
        transaction
            .execute(
                "INSERT INTO agent_replica (cache_key, payload_blob) VALUES (?1, ?2)
             ON CONFLICT(cache_key) DO UPDATE SET payload_blob = excluded.payload_blob",
                params![key, encrypted],
            )
            .map_err(|error| ReliabilityError::io("write derived Agent replica", error))?;
        transaction
            .commit()
            .map_err(|error| ReliabilityError::io("commit derived Agent replica", error))
    }

    pub(crate) fn replica_remove(&self, key: &str) -> ReliabilityResult<()> {
        validate_replica_key(key, &self.scope)?;
        let guard = self.lock_open()?;
        guard
            .connection
            .execute("DELETE FROM agent_replica WHERE cache_key = ?1", [key])
            .map_err(|error| ReliabilityError::io("remove derived Agent replica", error))?;
        Ok(())
    }

    pub(crate) fn replica_keys(&self, prefix: &str) -> ReliabilityResult<Vec<String>> {
        validate_replica_key(prefix, &self.scope)?;
        let guard = self.lock_open()?;
        let mut statement = guard
            .connection
            .prepare("SELECT cache_key FROM agent_replica ORDER BY cache_key")
            .map_err(|error| ReliabilityError::io("list derived Agent replica", error))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|error| ReliabilityError::io("query derived Agent replica keys", error))?;
        rows.filter_map(|row| match row {
            Ok(key) if key.starts_with(prefix) => Some(Ok(key)),
            Ok(_) => None,
            Err(error) => Some(Err(ReliabilityError::io(
                "read derived Agent replica key",
                error,
            ))),
        })
        .collect()
    }
}

fn validate_replica_key(key: &str, scope: &ExactScope) -> ReliabilityResult<()> {
    let safe = |value: &str| {
        value
            .trim()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                    c
                } else {
                    '_'
                }
            })
            .take(160)
            .collect::<String>()
    };
    let prefix = format!(
        "peers-touch.client-storage.v1:mobile:{}:{}:device:session:process:",
        safe(scope.station_peer_id()),
        safe(scope.actor_ptid())
    );
    // Keys are produced by the existing client-storage owner, never paths.
    if key.len() > 8192
        || !key.starts_with(&prefix)
        || ![
            "agent.conversation",
            "agent.message",
            "agent.turn-event",
            "agent.cursor",
        ]
        .iter()
        .any(|domain| key[prefix.len()..].starts_with(&format!("{domain}:")))
    {
        return Err(ReliabilityError::authentication(
            "Agent replica key is outside its native scope",
        ));
    }
    Ok(())
}

fn replica_aad(context: &ScopeKeyContext, key: &str) -> Vec<u8> {
    let mut aad = b"peers-touch.mobile.agent-replica.v1\0".to_vec();
    aad.extend_from_slice(context.install_epoch());
    aad.extend_from_slice(context.kek_id());
    aad.extend_from_slice(key.as_bytes());
    aad
}
