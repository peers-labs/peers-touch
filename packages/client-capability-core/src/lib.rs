//! Original client capability semantics, composed by a native host.
//! This library does not select a device, start a worker or grant execution.

pub mod command;
pub mod control;
pub mod fenced_executor;
pub mod proto;
pub mod receipt_ledger;
pub mod receipt_reporter;
pub mod recovery_signer;
pub mod resource_registry;
pub mod storage;
