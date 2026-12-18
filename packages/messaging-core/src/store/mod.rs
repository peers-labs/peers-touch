#[cfg(feature = "native-sqlite")]
pub mod direct_checkpoint;
#[cfg(feature = "native-sqlite")]
pub mod projection;
pub mod repository;
pub mod schema;

#[cfg(feature = "native-sqlite")]
pub use projection::{
    get_optional, map_union_timeline_row, map_verdict_page_row, COL_STATE, COL_TIMESTAMP,
};

pub use repository::{
    DirectOutboundEditCommit, DirectOutboundRepository, DirectOutboundSendCommit,
    DirectOutboundSession, DirectSessionAdvance, MessagingRepository, MlsInboundRepository,
    MlsKeyPackageRepository, MlsOutboundEditCommit, MlsOutboundRepository, MlsOutboundSendCommit,
    MlsStartupRepository, MlsTransitionRepository, MlsTransitionSendCommit,
    PendingSenderProjection,
};
pub use schema::{
    ensure_messaging_schema, normalize_delivery_state, MessagingSchemaBackend,
    CURRENT_SCHEMA_IDENTITY, LEGACY_SCHEMA_IDENTITY, MESSAGING_SCHEMA_SQL,
};
