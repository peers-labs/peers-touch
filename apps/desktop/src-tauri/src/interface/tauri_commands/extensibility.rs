//! Tauri command surface for the UEA local install kernel (C1/C5).
//!
//! These commands expose the Desktop-extensible install/records plane to the
//! trusted shell UI. They are local-only; remote plugin access still goes
//! through the D15 gateway. A process-wide [`PluginInstallKernel`] keeps the
//! records read-modify-write lock unique across command threads.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{Manager, State, Window};

use crate::application::extensibility::install::composition::set_runtime_consent;
use crate::application::extensibility::install::{
    InstallRequest, InstallState, PluginInstallKernel, SourceKind, SourceSpec,
};
use crate::application::session_resolver;
use crate::state::AppState;

fn kernel() -> Result<&'static PluginInstallKernel, String> {
    Ok(crate::application::extensibility::shared_install_kernel())
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| format!("serialize extensibility result: {error}"))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterSourceInput {
    /// Optional explicit id. When omitted/empty the kernel mints a short id
    /// from the locator digest plus a random salt.
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    /// Optional `"git"` or `"local"`; inferred from the locator when omitted.
    #[serde(default)]
    pub kind: Option<String>,
    pub locator: String,
    #[serde(default)]
    pub reference: Option<String>,
}

fn default_git() -> String {
    "git".to_string()
}

fn parse_kind(kind: &str) -> SourceKind {
    match kind.trim().to_ascii_lowercase().as_str() {
        "local" | "dir" | "directory" => SourceKind::Local,
        _ => SourceKind::Git,
    }
}

#[tauri::command]
pub fn extensibility_list_sources() -> Result<Value, String> {
    to_value(kernel()?.list_sources().map_err(|e| e.to_string())?)
}

/// Read-only catalog of every plugin advertised by registered taps. This is
/// the same `store.listEntries` read model the storefront applet uses, exposed
/// to the trusted shell plugin market so it can offer real source installs.
/// Each entry carries the tap-relative `subdir` the installer accepts.
#[tauri::command]
pub fn extensibility_list_store_entries() -> Result<Value, String> {
    let entries =
        crate::application::extensibility::store_catalog::collect_store_entries(kernel()?, None)
            .map_err(|error| error.to_string())?;
    to_value(entries)
}

#[tauri::command]
pub fn extensibility_register_source(input: RegisterSourceInput) -> Result<Value, String> {
    let kernel = kernel()?;
    let explicit_id = input
        .id
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty());
    // P2-3 defence in depth: the reserved official id may only ever point at
    // the pinned tap (any transport spelling, see is_official_locator). The
    // trusted settings UI mints ids; this blocks a compromised/trusted caller
    // from binding the reserved id to an arbitrary locator.
    if let Some(id) = explicit_id.as_deref() {
        if id == crate::application::extensibility::install::OFFICIAL_SOURCE_ID
            && !crate::application::extensibility::store_gateway::is_official_locator(
                &input.locator,
            )
        {
            return Err(format!(
                "source id {id:?} is reserved for the pinned official tap and requires its canonical locator"
            ));
        }
    }
    let kind = input
        .kind
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(parse_kind)
        .or_else(|| Some(crate::application::extensibility::install::infer_source_kind(&input.locator)));
    let source = if let Some(id) = explicit_id {
        kernel
            .register_source(
                id,
                input.name,
                kind.unwrap_or(SourceKind::Git),
                input.locator,
                input.reference,
            )
            .map_err(|e| e.to_string())?
    } else {
        kernel
            .add_source_auto(input.name, input.locator, kind, input.reference)
            .map_err(|e| e.to_string())?
    };
    to_value(source)
}

/// Re-register the pinned official tap after the owner removed it. The
/// canonical id/name/locator are owned by the kernel (never duplicated in the
/// renderer); explicit user deletion is respected and does not auto-resurrect,
/// but this deliberate restore action is always available.
#[tauri::command]
pub fn extensibility_restore_official_source() -> Result<Value, String> {
    let kernel = kernel()?;
    let source = kernel
        .register_source(
            crate::application::extensibility::install::OFFICIAL_SOURCE_ID,
            crate::application::extensibility::install::OFFICIAL_SOURCE_NAME,
            SourceKind::Git,
            crate::application::extensibility::install::OFFICIAL_SOURCE_LOCATOR,
            None,
        )
        .map_err(|e| e.to_string())?;
    to_value(source)
}

#[tauri::command]
pub fn extensibility_remove_source(id: String) -> Result<bool, String> {
    kernel()?.remove_source(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn extensibility_list_installed() -> Result<Value, String> {
    to_value(kernel()?.list_installed().map_err(|e| e.to_string())?)
}

#[tauri::command]
pub fn extensibility_get_installed(id: String) -> Result<Value, String> {
    let record = kernel()?.get_installed(&id).map_err(|e| e.to_string())?;
    to_value(record)
}

/// Resolve one installed applet record to its absolute materialised directory
/// plus the parsed applet manifest. The frontend applet runtime (`AppletManager`)
/// needs an absolute asset path; `dir` in records.json is intentionally relative
/// so the store stays relocatable (and may live under a `PEERS_STORAGE_ROOT`
/// override that the renderer cannot infer).
#[tauri::command]
pub fn extensibility_resolve_applet(
    id: String,
    app: tauri::AppHandle,
) -> Result<Value, String> {
    let record = kernel()?
        .get_installed(&id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("installed plugin not found: {id}"))?;
    let directory = kernel()?.root().join(&record.dir);
    // The applet runtime reads the bundle + integrity files through the asset
    // protocol (`convertFileSrc`). The static tauri scope is empty, so grant
    // exactly this materialised revision directory (recursive), mirroring the
    // avatar/attachment scope grants.
    app.asset_protocol_scope()
        .allow_directory(&directory, true)
        .map_err(|e| format!("allow applet asset dir {}: {e}", directory.display()))?;
    let mut manifest: Option<Value> = None;
    for file_name in ["applet.manifest.json", "manifest.json", "applet.json"] {
        let candidate = directory.join(file_name);
        if candidate.is_file() {
            let raw = std::fs::read_to_string(&candidate)
                .map_err(|e| format!("read {}: {e}", candidate.display()))?;
            manifest = Some(
                serde_json::from_str::<Value>(&raw)
                    .map_err(|e| format!("parse {}: {e}", candidate.display()))?,
            );
            break;
        }
    }
    Ok(json!({
        "id": record.id,
        "version": record.version,
        "pluginType": record.plugin_type.as_str(),
        "state": record.state.as_str(),
        "trustTier": record.trust_tier,
        "directory": directory.to_string_lossy(),
        "manifest": manifest,
    }))
}

/// Read the first parseable applet/plugin manifest in a materialised install
/// directory. Mirrors the candidate order used by [`extensibility_resolve_applet`].
fn read_installed_manifest(directory: &std::path::Path) -> Option<Value> {
    for file_name in ["applet.manifest.json", "manifest.json", "applet.json", "plugin.json"] {
        let candidate = directory.join(file_name);
        if candidate.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&candidate) {
                if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                    return Some(value);
                }
            }
        }
    }
    None
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPluginInput {
    #[serde(default = "default_git")]
    pub kind: String,
    pub locator: String,
    #[serde(default)]
    pub reference: Option<String>,
    /// Tap-relative subdirectory containing plugin.json ("." for root).
    #[serde(default = "default_subdir")]
    pub plugin_subdir: String,
    #[serde(default)]
    pub source_id: Option<String>,
}

fn default_subdir() -> String {
    ".".to_string()
}

#[tauri::command]
pub fn extensibility_install(input: InstallPluginInput) -> Result<Value, String> {
    let spec = SourceSpec {
        kind: parse_kind(&input.kind),
        locator: input.locator,
        reference: input.reference,
    };
    let mut request = InstallRequest::new(spec, input.plugin_subdir);
    if let Some(source_id) = input.source_id.filter(|value| !value.is_empty()) {
        request = request.with_source_id(source_id);
    }
    let record = kernel()?.install(request).map_err(|e| e.to_string())?;
    to_value(record)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallFromSourceInput {
    pub source_id: String,
    #[serde(default = "default_subdir")]
    pub plugin_subdir: String,
}

#[tauri::command]
pub fn extensibility_install_from_source(input: InstallFromSourceInput) -> Result<Value, String> {
    let record = kernel()?
        .install_from_source(&input.source_id, input.plugin_subdir)
        .map_err(|e| e.to_string())?;
    to_value(record)
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListSourceEntriesInput {
    /// Optional tap id; when omitted every registered source is scanned.
    #[serde(default)]
    pub source_id: Option<String>,
}

/// First-party settings read model: discover every `plugin.json` in a
/// registered tap through the same transport/scanner as the store gateway.
/// This is a read-only projection and never writes install state.
#[tauri::command]
pub fn extensibility_list_source_entries(
    input: Option<ListSourceEntriesInput>,
) -> Result<Value, String> {
    let source_id = input
        .and_then(|value| value.source_id)
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let entries = crate::application::extensibility::store_catalog::collect_store_entries(
        kernel()?,
        source_id.as_deref(),
    )?;
    Ok(Value::Array(entries))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSourcePluginInput {
    pub source_id: String,
    pub plugin_id: String,
    /// Optional catalog revision to pin; falls back to the source reference.
    #[serde(default)]
    pub revision: Option<String>,
}

/// Install one discovered plugin by id from a registered source. The tap-relative
/// subdirectory is resolved host-side (catalog mapping first, manifest walk
/// fallback), mirroring the authorized `store.install` gateway arm so the trusted
/// settings UI never supplies or trusts a client-built path.
#[tauri::command]
pub fn extensibility_install_source_plugin(
    input: InstallSourcePluginInput,
) -> Result<Value, String> {
    let kernel = kernel()?;
    let source_id = input.source_id.trim();
    let plugin_id = input.plugin_id.trim();
    if source_id.is_empty() || plugin_id.is_empty() {
        return Err("sourceId and pluginId are required".to_string());
    }

    let subdir = match crate::application::extensibility::store_gateway::resolve_install_subdir(
        plugin_id,
        source_id,
        None,
    ) {
        Ok(subdir) => subdir,
        Err(_) => {
            crate::application::extensibility::store_catalog::find_plugin_subdir(
                kernel, source_id, plugin_id,
            )?
            .ok_or_else(|| {
                format!("could not locate plugin {plugin_id:?} in source {source_id:?}")
            })?
        }
    };

    let source = kernel
        .store()
        .get_source(source_id)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("source {source_id:?} is not registered"))?;
    let revision = input
        .revision
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .or(source.reference.clone());
    let spec = SourceSpec {
        kind: source.kind,
        locator: source.locator.clone(),
        reference: revision,
    };
    let record = kernel
        .install(InstallRequest::new(spec, subdir).with_source_id(source.id.clone()))
        .map_err(|error| error.to_string())?;
    to_value(record)
}

#[tauri::command]
pub fn extensibility_uninstall(id: String) -> Result<bool, String> {
    kernel()?.uninstall(&id).map_err(|e| e.to_string())
}

/// Project an installed local record to the user's Station admin gateway
/// (UEA-B3 / D15). The caller supplies the Station base URL and a short-TTL
/// admin bearer token from its authenticated Station session; the kernel stays
/// network-agnostic and this is the explicit registration orchestration seam.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterInstallationInput {
    pub plugin_id: String,
    pub station_base_url: String,
    pub bearer_token: String,
    #[serde(default)]
    pub consent: bool,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub capabilities: std::collections::BTreeMap<String, bool>,
}

#[tauri::command]
pub fn extensibility_register_installation(
    input: RegisterInstallationInput,
) -> Result<Value, String> {
    let record = kernel()?
        .get_installed(&input.plugin_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("plugin {} is not installed", input.plugin_id))?;
    let target =
        crate::application::extensibility::station_registration::RegistrationTarget::new(
            input.station_base_url,
            input.bearer_token,
        );
    let options =
        crate::application::extensibility::station_registration::RegistrationOptions {
            consent: input.consent,
            enabled: input.enabled,
            capabilities: input.capabilities,
            ..Default::default()
        };
    let ack = crate::application::extensibility::station_registration::register_record(
        &target, &record, &options,
    )
    .map_err(|e| e.to_string())?;
    to_value(ack)
}

/// Bootstrap-register an installed record through the owner session-JWT Host
/// control route (`/host/plugins/install`). Unlike
/// [`extensibility_register_installation`], `bearer_token` is the user's
/// Station session JWT, not a short-TTL delegated admin token; this creates the
/// first catalog policy on a clean Station and breaks the issue→install cycle.
#[tauri::command]
pub fn extensibility_register_host_installation(
    input: RegisterInstallationInput,
) -> Result<Value, String> {
    let record = kernel()?
        .get_installed(&input.plugin_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("plugin {} is not installed", input.plugin_id))?;
    let target =
        crate::application::extensibility::station_registration::RegistrationTarget::new(
            input.station_base_url,
            input.bearer_token,
        );
    let options =
        crate::application::extensibility::station_registration::RegistrationOptions {
            consent: input.consent,
            enabled: input.enabled,
            capabilities: input.capabilities,
            ..Default::default()
        };
    let ack = crate::application::extensibility::station_registration::register_host_record(
        &target, &record, &options,
    )
    .map_err(|e| e.to_string())?;
    to_value(ack)
}

/// Session-backed bootstrap registration: resolve the owner Station session
/// JWT and the active Station origin from the originating window/AppState, so
/// the install→register orchestration never handles a token or URL in the UI.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveSessionHostRegisterInput {
    pub plugin_id: String,
    #[serde(default)]
    pub consent: bool,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub capabilities: BTreeMap<String, bool>,
}

#[tauri::command]
pub fn extensibility_register_host_for_active_session(
    input: ActiveSessionHostRegisterInput,
    state: State<'_, Arc<AppState>>,
    window: Window,
) -> Result<Value, String> {
    let jwt = session_resolver::token_for_window(state.inner(), &window)
        .filter(|token| !token.trim().is_empty())
        .ok_or_else(|| "no active Station session for this window".to_string())?;
    let origin = state
        .station
        .client()
        .active_endpoint_origin()
        .ok_or_else(|| "no active Station endpoint origin".to_string())?;
    let record = kernel()?
        .get_installed(&input.plugin_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("plugin {} is not installed", input.plugin_id))?;
    let target =
        crate::application::extensibility::station_registration::RegistrationTarget::new(
            origin, jwt,
        );
    let mut options =
        crate::application::extensibility::station_registration::RegistrationOptions {
            consent: input.consent,
            enabled: input.enabled,
            capabilities: input.capabilities,
            ..Default::default()
        };
    // The UI only carries consent/enabled. Project the manifest-declared
    // capabilities/roles/rules so a manifest-admin app is not registered with a
    // bare grant (the C6 dashboard gap). Explicit caller capabilities win.
    if options.capabilities.is_empty() {
        if let Some(manifest) = read_installed_manifest(&kernel()?.root().join(&record.dir)) {
            let derived =
                crate::application::extensibility::station_registration::options_from_manifest(
                    &manifest,
                );
            options.capabilities = derived.capabilities;
            options.capability_roles = derived.capability_roles;
            options.rules = derived.rules;
        }
    }
    let ack = crate::application::extensibility::station_registration::register_host_record(
        &target, &record, &options,
    )
    .map_err(|e| e.to_string())?;
    to_value(ack)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetStateInput {
    pub id: String,
    /// "installed" | "enabled" | "disabled".
    pub state: String,
}

#[tauri::command]
pub fn extensibility_set_state(input: SetStateInput) -> Result<Value, String> {
    let state = match input.state.trim().to_ascii_lowercase().as_str() {
        "enabled" => InstallState::Enabled,
        "disabled" => InstallState::Disabled,
        _ => InstallState::Installed,
    };
    let record = kernel()?
        .set_state(&input.id, state)
        .map_err(|e| e.to_string())?;
    to_value(record)
}

#[tauri::command]
pub fn extensibility_rollback(id: String) -> Result<Value, String> {
    let record = kernel()?.rollback(&id).map_err(|e| e.to_string())?;
    to_value(record)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeConsentInput {
    pub plugin_id: String,
    pub runtime_id: String,
    pub consented: bool,
}

#[tauri::command]
pub fn extensibility_set_runtime_consent(input: RuntimeConsentInput) -> Result<Value, String> {
    let store = kernel()?.store();
    let record = set_runtime_consent(store, &input.plugin_id, &input.runtime_id, input.consented)
        .map_err(|e| e.to_string())?;
    to_value(record)
}

/// Lightweight health probe used by the frontend to confirm the kernel is live.
#[tauri::command]
pub fn extensibility_kernel_info() -> Result<Value, String> {
    let kernel = kernel()?;
    Ok(json!({
        "root": kernel.root().to_string_lossy(),
        "schema": "peers.plugin/v1",
    }))
}

// ---- supervised D17 backend runtimes -------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStartInput {
    pub plugin_id: String,
    pub runtime_id: String,
}

#[tauri::command]
pub fn extensibility_runtime_start(input: RuntimeStartInput) -> Result<Value, String> {
    let base_url = crate::application::extensibility::runtime::registry::start(
        kernel()?.store(),
        &input.plugin_id,
        &input.runtime_id,
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({ "baseUrl": base_url, "running": true }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStopInput {
    pub plugin_id: String,
    pub runtime_id: String,
}

#[tauri::command]
pub fn extensibility_runtime_stop(input: RuntimeStopInput) -> Result<bool, String> {
    Ok(crate::application::extensibility::runtime::registry::stop(
        &input.plugin_id,
        &input.runtime_id,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatusInput {
    pub plugin_id: String,
    pub runtime_id: String,
}

#[tauri::command]
pub fn extensibility_runtime_status(input: RuntimeStatusInput) -> Result<bool, String> {
    Ok(
        crate::application::extensibility::runtime::registry::is_running(
            &input.plugin_id,
            &input.runtime_id,
        ),
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProxyInput {
    pub plugin_id: String,
    pub runtime_id: String,
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub body: Option<String>,
    /// Allowlist templates for this runtime (from its manifest service paths).
    #[serde(default)]
    pub allowed_paths: Vec<String>,
}

#[tauri::command]
pub fn extensibility_runtime_proxy(input: RuntimeProxyInput) -> Result<Value, String> {
    let proxy = crate::application::extensibility::runtime::registry::proxy_for(
        &input.plugin_id,
        &input.runtime_id,
        input.allowed_paths,
    )
    .map_err(|e| e.to_string())?;
    let mut headers = reqwest::header::HeaderMap::new();
    if input.body.is_some() {
        headers.insert(
            reqwest::header::CONTENT_TYPE,
            reqwest::header::HeaderValue::from_static("application/json"),
        );
    }
    let response = proxy
        .forward(
            &input.method,
            &input.path,
            input.body.map(|b| b.into_bytes()),
            headers,
        )
        .map_err(|e| e.to_string())?;
    let body_text = String::from_utf8_lossy(&response.body).into_owned();
    Ok(json!({ "status": response.status, "body": body_text }))
}
