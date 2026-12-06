import { useRef, useState } from 'react';
import {
  AIProviderSettingsSurface, type ProviderCredentialStatus, type ProviderSettingsActions,
  type ProviderSettingsSource,
} from '@peers-touch/ui-composite/ai-provider-settings';
import en from '../../../../locales/en/dashboard.json';
import zh from '../../../../locales/zh-CN/dashboard.json';

function translate(key: string, values?: Record<string, string | number>) {
  const dictionary = new URLSearchParams(location.search).get('lang') === 'en' ? en : zh;
  const value = key.split('.').reduce<unknown>((value, part) =>
    value && typeof value === 'object' ? (value as Record<string, unknown>)[part] : undefined, dictionary);
  return typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] || '')) : key;
}
export function AIProviderSettingsPrototype() {
  const query = new URLSearchParams(location.search);
  const [provider, setProvider] = useState<ProviderSettingsSource>({
    id: 'prototype-codex', record_id: 'prototype-record', cli_adapter_id: 'codex-cli',
    name: 'Codex', enabled: true, builtin: true,
    runtime_kind: query.get('mode') === 'http' ? 'http' : 'cli', base_url: 'https://api.example.com/v1', version: '1',
    models: [], runtime_config: { default_model: '', startup_args: [], environment: {}, timeout_seconds: 120 },
    adapter_capabilities: { startup_args: true, environment: true, configurable_timeout: true },
    show_api_key: true, api_key_url: '', native_account_paths: ['codex/auth.json', 'codex/config.toml'],
  });
  const [credential, setCredential] = useState<ProviderCredentialStatus | null>(
    query.get('stored') ? { configured: true, status: 'configured', version: '1', kind: 'native_account' } : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(provider);
  latest.current = provider;
  const setSource = (next: ProviderSettingsSource) => { latest.current = next; setProvider(next); };
  const credentialRevision = () => setSource({ ...latest.current, version: String(Number(latest.current.version) + 1) });
  const actions: ProviderSettingsActions = {
    get: async () => ({ provider: latest.current }),
    update: async (_id, _version, values) => {
      const next = { ...provider, name: values.display_name, enabled: values.enabled, ...values, version: String(Number(provider.version) + 1) };
      setSource(next); return { provider: next };
    },
    setCredential: async () => { credentialRevision(); setCredential({ configured: true, status: 'configured', version: '2', kind: 'api_key' }); },
    setNativeAccount: async () => { credentialRevision(); setCredential({ configured: true, status: 'configured', version: '2', kind: 'native_account' }); },
    deleteCredential: async () => { credentialRevision(); setCredential(null); },
    remove: async () => {},
  };
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await action(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
    finally { setBusy(false); }
  };
  return <AIProviderSettingsSurface provider={provider} credential={credential} actions={actions}
    busy={busy} error={error} setError={setError} run={run} current={() => true} t={translate} />;
}
