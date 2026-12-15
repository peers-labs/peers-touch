//! C7 legacy-vocabulary migration and reconciliation (read-only; the live
//! executor projection is not switched until the new kernel is equivalent).

pub mod import;
pub mod legacy;
pub mod legacy_executor;
pub mod legacy_manifest;
pub mod legacy_market;
