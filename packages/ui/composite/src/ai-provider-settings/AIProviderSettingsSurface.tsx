import { useRef, useState } from 'react';
import {
  Alert, Autocomplete, Button, Collapsible, ConfirmAction, Field, FilePickButton,
  Form, FormField, IconButton, Link, NumberField, PasswordField, Segmented,
  Switch, Text, TextArea, TextField, useFormController, useFormValue,
} from '@peers-touch/ui';
import { NativeAccountInputError, readNativeAccountFiles } from './native-account-input';
import type { ProviderCredentialStatus, ProviderRuntimeSettings, ProviderSettingsActions, ProviderSettingsSource } from './settings.types';
import './settings.css';

type Translate = (key: string, values?: Record<string, string | number>) => string;
interface Props {
  provider: ProviderSettingsSource;
  credential: ProviderCredentialStatus | null;
  actions: ProviderSettingsActions;
  busy: boolean;
  error: string;
  setError: (value: string) => void;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  current: () => boolean;
  t: Translate;
}
function formValues(provider: ProviderSettingsSource) {
  return {
    name: provider.name, enabled: provider.enabled, base_url: provider.base_url,
    default_model: provider.runtime_config?.default_model || '',
    global_prompt: provider.runtime_config?.global_prompt || '',
    startup_args: (provider.runtime_config?.startup_args || []).join('\n'),
    environment: Object.entries(provider.runtime_config?.environment || {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n'),
    timeout_seconds: provider.runtime_config?.timeout_seconds || 120,
  };
}
function configurationKey(provider: ProviderSettingsSource) {
  return JSON.stringify({
    values: formValues(provider), record: provider.record_id, adapter: provider.cli_adapter_id,
    runtime: provider.runtime_kind, target: provider.runtime_config?.target_id || '',
  });
}

/** Complete settings UI. Hosts provide authorized data/actions, never another form. */
export function AIProviderSettingsSurface({ provider, credential, actions, busy, error, setError, run, current, t }: Props) {
  const form = useFormController(formValues(provider));
  const model = useFormValue<string>(form, 'default_model') || '';
  const [key, setKey] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [baseline, setBaseline] = useState(provider);
  const latest = useRef(provider);
  latest.current = provider;
  const configurationCurrent = () => current() && latest.current.id === provider.id &&
    String(latest.current.version) === String(provider.version);
  const cli = provider.runtime_kind === 'cli';
  const paths = provider.native_account_paths || [];
  const accountSupported = cli && paths.length > 0;
  const keySupported = !cli || provider.show_api_key || Boolean(provider.api_key_url);
  const [method, setMethod] = useState<'account' | 'key'>(accountSupported && credential?.kind !== 'api_key' ? 'account' : 'key');
  const stale = String(provider.version) !== String(baseline.version);
  const unavailable = (disabled: boolean, reason = t('ai.configurationChanged')) =>
    disabled ? { kind: 'disabled' as const, reason: busy ? t('ai.pending') : reason } : undefined;
  const refreshCredentialVersion = async () => {
    const result = await actions.get(provider.id);
    // A credential-only revision does not discard a configuration draft.
    // Concurrent configuration edits still require explicit reload.
    if (current() && configurationKey(result.provider) === configurationKey(baseline)) setBaseline(result.provider);
  };
  const save = async () => {
    const values = await form.validate().catch(() => null);
    if (!values || !configurationCurrent() || stale || busy) return;
    let runtime_config: ProviderRuntimeSettings | undefined;
    if (cli) {
      try {
        const startup_args = (values.startup_args || '').split('\n').filter((line: string) => line.trim());
        const environment: Record<string, string> = Object.create(null);
        for (const line of (values.environment || '').split('\n').filter((item: string) => item.trim())) {
          const separator = line.indexOf('=');
          const name = line.slice(0, separator).trim();
          if (separator < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || Object.prototype.hasOwnProperty.call(environment, name)) throw new Error();
          environment[name] = line.slice(separator + 1);
        }
        runtime_config = {
          default_model: values.default_model || '', global_prompt: values.global_prompt || '',
          startup_args, environment, timeout_seconds: values.timeout_seconds,
          target_id: baseline.runtime_config?.target_id || '',
        };
      } catch { setError(t('ai.invalidRuntime')); return; }
    }
    await run(async () => {
      const result = await actions.update(provider.id, baseline.version, {
        display_name: values.name, enabled: values.enabled,
        ...(cli ? { runtime_config } : { base_url: values.base_url }),
      });
      if (current()) { setBaseline(result.provider); form.reset(formValues(result.provider)); }
    });
  };
  const saveAccount = () => run(async () => {
    // Capture the original record/config identity before asynchronous local reads.
    const account = {
      record_id: provider.record_id || '', adapter_id: provider.cli_adapter_id || '',
      target_id: baseline.runtime_config?.target_id || '',
    };
    let contents;
    try { contents = await readNativeAccountFiles(files, paths); }
    catch (e) {
      if (e instanceof NativeAccountInputError) throw new Error(t(`ai.nativeAccountError.${e.reason}`));
      throw e;
    }
    if (!configurationCurrent()) return;
    await actions.setNativeAccount(provider.id, { ...account, files: contents });
    if (current()) setFiles([]);
    await refreshCredentialVersion();
  });
  return (
    <div className="ptc-ai-settings">
      {error && <Alert tone="danger" title={error} />}
      {stale && <Alert tone="warning" title={t('ai.configurationChanged')} action={
        <Button actionId="ai.settings.reload" availability={unavailable(busy)} onActivate={() => {
          setBaseline(provider); form.reset(formValues(provider)); setFiles([]); setKey(''); setError('');
        }}>{t('ai.reloadConfiguration')}</Button>
      } />}
      <Form controller={form} className="ptc-ai-settings-form" disabled={busy} onCommit={() => void save()}>
        <div className="ptc-ai-settings-grid">
          <FormField name="name" label={t('name')} rules={[{ required: true, message: t('ai.requiredField') }]}><TextField /></FormField>
          <FormField name="enabled" label={t('ai.enabledForUsers')} valueKind="checked"><Switch /></FormField>
        </div>
        {!cli && <FormField name="base_url" label={t('ai.baseUrl')} rules={[
          { required: true, message: t('ai.requiredField') },
          { validate: value => {
            try {
              const url = new URL(String(value));
              return ['http:', 'https:', 'ftp:'].includes(url.protocol) && url.hostname ? undefined : t('ai.invalidUrl');
            } catch { return t('ai.invalidUrl'); }
          } },
        ]}><TextField placeholder="https://api.example.com/v1" /></FormField>}
        {cli && <>
          <Field label={t('ai.nativeModel')} description={t('ai.nativeModelHint')}>
            <Autocomplete label={t('ai.nativeModel')} clearable clearLabel={t('ai.clearNativeModel')}
              disabled={busy} placeholder={t('ai.nativeModelDefault')}
              projection={{ queryId: 0, query: model, state: 'ready', items: provider.models
                .filter(option => option.enabled && option.id.toLowerCase().includes(model.toLowerCase()))
                .map(option => ({ value: option.id, label: option.display_name || option.id })) }}
              onQueryChange={value => form.setValues({ default_model: value })}
              onSelect={value => form.setValues({ default_model: value })} />
          </Field>
          <Collapsible keepMounted title={t('ai.advancedConfiguration')}>
            <div className="ptc-ai-settings-form">
              <FormField name="global_prompt" label={t('ai.globalPrompt')}><TextArea rows={3} maxLength={32000} /></FormField>
              {provider.adapter_capabilities?.startup_args && <FormField name="startup_args" label={t('ai.startupArgs')} description={t('ai.startupHint')}><TextArea rows={2} /></FormField>}
              {provider.adapter_capabilities?.environment && <FormField name="environment" label={t('ai.environment')} description={t('ai.environmentHint')}><TextArea rows={3} /></FormField>}
              {provider.adapter_capabilities?.configurable_timeout && <FormField name="timeout_seconds" label={t('ai.timeout')} rules={[
                { required: true, message: t('ai.requiredField') },
                { validate: value => typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 3600 ? undefined : t('ai.invalidTimeout') },
              ]}><NumberField min={10} max={3600} precision={0} /></FormField>}
            </div>
          </Collapsible>
        </>}
        <div className="ptc-ai-settings-actions">
          <Button actionId="ai.settings.save" emphasis="primary" execution={busy ? 'pending' : 'idle'}
            executionLabel={t('ai.pending')} availability={unavailable(stale)}
            onActivate={() => void save()}>{t('ai.saveConfiguration')}</Button>
        </div>
      </Form>
      <section className="ptc-ai-settings-credential" aria-label={t('ai.credential')}>
        <h3>{t('ai.credential')}</h3>
        <p><Text tone="secondary">
          {t(credential?.configured ? credential.kind === 'native_account' ? 'ai.nativeAccountStored' : 'ai.credentialStored' : 'ai.noCredential')}
          {' '}{t('ai.credentialHint')}
        </Text></p>
        {accountSupported && keySupported && <Segmented fullWidth disabled={busy} value={method} onValueChange={setMethod}
          options={[{ value: 'account', label: t('ai.nativeAccount') }, { value: 'key', label: t('ai.apiKey') }]} />}
        {accountSupported && (!keySupported || method === 'account') ? <div className="ptc-ai-settings-input">
          <p><Text>{t('ai.nativeAccountHint')}</Text></p>
          <p><Text tone="secondary">
            {t('ai.nativeAccountAllowed', { names: paths.map((path) => path.split('/').pop()).join(', ') })}
          </Text></p>
          <FilePickButton actionId="ai.account.choose" multiple availability={unavailable(busy || stale)}
            onFiles={picked => { setFiles(previous => [...previous, ...picked]); setError(''); }}>
            {t('ai.chooseAccountFiles')}
          </FilePickButton>
          <ul className="ptc-ai-settings-files">
            {files.map((file, index) => <li key={`${index}-${file.name}`}>
              <Text truncate>{file.name}</Text>
              <IconButton actionId={`ai.account.remove.${index}`} iconId="close" emphasis="quiet"
                label={t('ai.removeAccountFile', { name: file.name })} availability={unavailable(busy || stale)}
                onActivate={() => setFiles(previous => previous.filter((_, item) => item !== index))} />
            </li>)}
          </ul>
          <div className="ptc-ai-settings-actions">
            <Button actionId="ai.account.save" emphasis="primary" execution={busy ? 'pending' : 'idle'}
              executionLabel={t('ai.pending')} availability={unavailable(!files.length || stale || !provider.record_id || !provider.cli_adapter_id,
                stale ? t('ai.configurationChanged') : t('ai.chooseAccountFiles'))}
              onActivate={() => void saveAccount()}>{t('ai.saveNativeAccount')}</Button>
          </div>
        </div> : keySupported ? <div className="ptc-ai-settings-input">
          <Field fieldId={`credential-${provider.id}`} label={t('ai.apiKey')}>
            <PasswordField value={key} onValueChange={setKey} revealLabels={{ show: t('ai.showKey'), hide: t('ai.hideKey') }}
              disabled={busy || stale} autoComplete="new-password" placeholder={t('ai.newKey')} />
          </Field>
          {provider.api_key_url && <Link href={provider.api_key_url} target="_blank" rel="noopener noreferrer">{t('ai.getKey')}</Link>}
          <div className="ptc-ai-settings-actions">
            <Button actionId="ai.credential.save" emphasis="primary" execution={busy ? 'pending' : 'idle'}
              executionLabel={t('ai.pending')} availability={unavailable(!key.trim() || stale, stale ? t('ai.configurationChanged') : t('ai.newKey'))}
              onActivate={() => void run(async () => {
              await actions.setCredential(provider.id, key);
              if (current()) setKey('');
              await refreshCredentialVersion();
            })}>{t('ai.saveCredential')}</Button>
          </div>
        </div> : <Alert tone="warning" title={t('ai.accountConnectionUnavailable')} />}
        {credential?.configured && <ConfirmAction actionId="ai.credential.remove.confirm"
          confirmLabel={t('ai.removeCredential')} cancelLabel={t('cancel')} closeLabel={t('cancel')}
          title={t('ai.removeCredentialConfirm')} description={t('ai.removeCredentialHint')}
          onConfirm={() => run(async () => {
            await actions.deleteCredential(provider.id, credential.version);
            if (current()) { setFiles([]); setKey(''); }
            await refreshCredentialVersion();
          })}><Button actionId="ai.credential.remove" tone="danger" availability={unavailable(busy || stale)}>{t('ai.removeCredential')}</Button></ConfirmAction>}
      </section>
      {!provider.builtin && <ConfirmAction actionId="ai.settings.delete.confirm"
        confirmLabel={t('ai.delete')} cancelLabel={t('cancel')} closeLabel={t('cancel')}
        title={t('ai.deleteConfirm')} description={t('ai.deleteHint')}
        onConfirm={() => run(() => actions.remove(provider.id, provider.version))}>
        <Button actionId="ai.settings.delete" tone="danger" availability={unavailable(busy)}>{t('ai.delete')}</Button>
      </ConfirmAction>}
    </div>
  );
}
