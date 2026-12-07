# Backup and recovery surface

`RecoverySurface` owns the complete Desktop and prototype presentation, including
phrase acknowledgment, upload/protection status, operation-specific feedback and
the restore dialog. Hosts provide scoped state and actions. Phrase words and
restore input are ephemeral; neither belongs in a persisted UI model.

The current behavior contract is
`docs/client/desktop/recovery-interaction-contract.md`. Native recovery remains
the only owner of reserved request bytes, encryption and revision replay.
