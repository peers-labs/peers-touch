/**
 * Typed client for the UEA extensibility Tauri commands (C1/C5).
 *
 * The native records serialize with Rust field names (snake_case); command
 * input structs are camelCase via serde. Keep these types aligned with
 * `application/extensibility/install/records.rs`.
 */
import { invoke } from '@tauri-apps/api/core';

export type PluginType =
  | 'applet'
  | 'storefront'
  | 'skill'
  | 'agent'
  | 'mcp'
  | 'provider';

export type SourceKind = 'git' | 'local';
export type InstallState = 'installed' | 'enabled' | 'disabled';

export interface SourceRecord {
  id: string;
  name: string;
  locator: string;
  kind: SourceKind;
  reference?: string | null;
  enabled: boolean;
  added_at: number;
}

export interface RuntimeInstall {
  runtime_id: string;
  kind: string;
  binding: string;
  dir: string;
  consented: boolean;
  enabled: boolean;
}

export interface InstalledRecord {
  id: string;
  name: string;
  plugin_type: PluginType;
  version: string;
  source_id: string;
  revision: string;
  dir: string;
  integrity: string;
  state: InstallState;
  installed_at: number;
  updated_at: number;
  history: Array<{ revision: string; dir: string; integrity: string; installed_at: number }>;
  runtimes: RuntimeInstall[];
  /** Verifier/anchor tier 0..=3 from a validated manifest signature or
   *  catalog registration; absent/null means unknown and the mapper falls
   *  back to the conservative source heuristic. */
  trust_tier?: number | null;
}

/** Result of `extensibility_resolve_applet`: absolute dir + raw applet manifest. */
export interface ResolvedInstalledApplet {
  id: string;
  version: string;
  pluginType: PluginType;
  state: InstallState;
  trustTier?: number | null;
  directory: string;
  manifest: Record<string, unknown> | null;
}

/**
 * One entry from `extensibility_list_store_entries`: the kernel read model
 * over every registered tap's manifests. `subdir` is the tap-relative
 * directory passed back to `installFromSource`; it is present for entries
 * discovered from a materialised tap.
 */
export interface StoreCatalogEntry {
  id: string;
  type: PluginType | string;
  name: string;
  description: string;
  version: string;
  sourceId: string;
  revision: string;
  installed: boolean;
  updateAvailable: boolean;
  permissions: string[];
  subdir?: string;
}

/** One discovered plugin/manifest projected from a registered tap. Mirrors the
 *  Rust `store_catalog::entry_to_store_json` camelCase shape. */
export interface SourcePluginEntry {
  id: string;
  type: PluginType | string;
  name: string;
  description?: string;
  version?: string;
  sourceId: string;
  revision?: string;
  installed?: boolean;
  updateAvailable?: boolean;
  permissions?: string[];
}

export interface InstallSourcePluginInput {
  sourceId: string;
  pluginId: string;
  /** Pin the catalog revision; omitted falls back to the source reference. */
  revision?: string;
}

export interface RegisterSourceInput {
  /** Omit to let the kernel mint a short opaque id from the locator. */
  id?: string;
  name: string;
  /** Omit to infer git/local from the locator protocol/path. */
  kind?: SourceKind;
  locator: string;
  reference?: string;
}

export interface InstallPluginInput {
  kind: SourceKind;
  locator: string;
  reference?: string;
  pluginSubdir?: string;
  sourceId?: string;
}

export interface RegisterInstallationInput {
  pluginId: string;
  stationBaseUrl: string;
  /** Short-TTL D15 admin/owner bearer token from the Station session. */
  bearerToken: string;
  consent?: boolean;
  enabled?: boolean;
  capabilities?: Record<string, boolean>;
}

export interface RegistrationAck {
  allowed: boolean;
  code?: string | null;
  reason?: string | null;
  installed?: { pluginId?: string; pluginVersion?: string; installationId?: string } | null;
}

export const extensibilityApi = {
  kernelInfo: () =>
    invoke<{ root: string; schema: string }>('extensibility_kernel_info'),

  listSources: () => invoke<SourceRecord[]>('extensibility_list_sources'),

  listStoreEntries: () =>
    invoke<StoreCatalogEntry[]>('extensibility_list_store_entries'),

  registerSource: (input: RegisterSourceInput) =>
    invoke<SourceRecord>('extensibility_register_source', { input }),

  removeSource: (id: string) => invoke<boolean>('extensibility_remove_source', { id }),

  /** Re-register the pinned official tap after the owner removed it. The
   *  canonical identity stays owned by the Rust kernel. */
  restoreOfficialSource: () =>
    invoke<SourceRecord>('extensibility_restore_official_source'),

  listInstalled: () => invoke<InstalledRecord[]>('extensibility_list_installed'),

  getInstalled: (id: string) => invoke<InstalledRecord | null>('extensibility_get_installed', { id }),

  /** Absolute materialised directory + parsed manifest for an installed applet. */
  resolveApplet: (id: string) => invoke<ResolvedInstalledApplet>('extensibility_resolve_applet', { id }),

  install: (input: InstallPluginInput) =>
    invoke<InstalledRecord>('extensibility_install', { input }),

  installFromSource: (sourceId: string, pluginSubdir = '.') =>
    invoke<InstalledRecord>('extensibility_install_from_source', {
      input: { sourceId, pluginSubdir },
    }),

  /** Discover every installable plugin manifest in one registered source. */
  listSourceEntries: (sourceId: string) =>
    invoke<SourcePluginEntry[]>('extensibility_list_source_entries', {
      input: { sourceId },
    }),

  /** Install a discovered plugin by id; the host resolves its tap subdir. */
  installSourcePlugin: (input: InstallSourcePluginInput) =>
    invoke<InstalledRecord>('extensibility_install_source_plugin', { input }),

  uninstall: (id: string) => invoke<boolean>('extensibility_uninstall', { id }),

  registerInstallation: (input: RegisterInstallationInput) =>
    invoke<RegistrationAck>('extensibility_register_installation', { input }),

  // Bootstrap registration with the owner's Station session JWT (creates the
  // first catalog policy on a clean Station); `bearerToken` is the session JWT.
  registerHostInstallation: (input: RegisterInstallationInput) =>
    invoke<RegistrationAck>('extensibility_register_host_installation', { input }),

  // Session-backed variant: the native layer resolves the active window's
  // Station JWT and origin, so the installer never handles secrets/URLs.
  registerHostForActiveSession: (input: {
    pluginId: string;
    consent?: boolean;
    enabled?: boolean;
    capabilities?: Record<string, boolean>;
  }) =>
    invoke<RegistrationAck>('extensibility_register_host_for_active_session', { input }),

  setState: (id: string, state: InstallState) =>
    invoke<InstalledRecord>('extensibility_set_state', { input: { id, state } }),

  rollback: (id: string) => invoke<InstalledRecord>('extensibility_rollback', { id }),

  setRuntimeConsent: (pluginId: string, runtimeId: string, consented: boolean) =>
    invoke<InstalledRecord>('extensibility_set_runtime_consent', {
      input: { pluginId, runtimeId, consented },
    }),

  // ---- supervised D17 backend runtimes ----
  runtimeStart: (pluginId: string, runtimeId: string) =>
    invoke<{ baseUrl: string; running: boolean }>('extensibility_runtime_start', {
      input: { pluginId, runtimeId },
    }),

  runtimeStop: (pluginId: string, runtimeId: string) =>
    invoke<boolean>('extensibility_runtime_stop', { input: { pluginId, runtimeId } }),

  runtimeStatus: (pluginId: string, runtimeId: string) =>
    invoke<boolean>('extensibility_runtime_status', { input: { pluginId, runtimeId } }),

  runtimeProxy: (input: RuntimeProxyInput) =>
    invoke<{ status: number; body: string }>('extensibility_runtime_proxy', { input }),
};

export interface RuntimeProxyInput {
  pluginId: string;
  runtimeId: string;
  method: string;
  path: string;
  body?: string;
  allowedPaths: string[];
}
