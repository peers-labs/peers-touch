export type Revision = string | number;
export interface ProviderRuntimeSettings {
  default_model: string;
  global_prompt?: string;
  startup_args: string[];
  environment: Record<string, string>;
  timeout_seconds: number;
  target_id?: string;
}
export interface ProviderSettingsSource {
  id: string;
  record_id?: string;
  cli_adapter_id?: string;
  name: string;
  enabled: boolean;
  builtin: boolean;
  runtime_kind: string;
  base_url: string;
  version: Revision;
  models: { id: string; display_name: string; enabled: boolean }[];
  runtime_config?: ProviderRuntimeSettings;
  adapter_capabilities?: {
    startup_args: boolean;
    environment: boolean;
    configurable_timeout: boolean;
  };
  show_api_key: boolean;
  api_key_url: string;
  native_account_paths?: string[];
}
export interface ProviderCredentialStatus {
  configured: boolean;
  status: string;
  version: Revision;
  kind?: string;
}
export interface NativeAccountInput {
  record_id: string;
  adapter_id: string;
  target_id: string;
  files: { path: string; content: string }[];
}
export interface ProviderSettingsActions {
  get(provider_id: string): Promise<{ provider: ProviderSettingsSource }>;
  update(provider_id: string, version: Revision, values: {
    display_name: string; enabled: boolean; base_url?: string; runtime_config?: ProviderRuntimeSettings;
  }): Promise<{ provider: ProviderSettingsSource }>;
  setCredential(provider_id: string, api_key: string): Promise<unknown>;
  setNativeAccount(provider_id: string, account: NativeAccountInput): Promise<unknown>;
  deleteCredential(provider_id: string, version: Revision): Promise<unknown>;
  remove(provider_id: string, version: Revision): Promise<unknown>;
}
