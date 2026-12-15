//! Projections from the extensibility kernel to the legacy tool/capability
//! shapes consumed by `tools_list`, advertisements and the executor worker.
//!
//! These adapters are the canonical post-cutover path: imported legacy
//! manifests ([`legacy_import`]), discovered MCP tools ([`mcp`]) and the
//! registry/identity mapping ([`registry`]).

pub mod legacy_import;
pub mod mcp;
pub mod registry;
