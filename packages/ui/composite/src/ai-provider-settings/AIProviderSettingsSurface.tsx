import { useRef, useState } from 'react';
import {
  Alert, AutoComplete, Button, Collapse, Form, Input, InputNumber, Popconfirm,
  Segmented, Switch, Typography, Upload, type UploadFile,
} from 'antd';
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
  const [form] = Form.useForm();
  const [key, setKey] = useState('');
  const [files, setFiles] = useState<UploadFile[]>([]);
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
  const refreshCredentialVersion = async () => {
    const result = await actions.get(provider.id);
    // A credential-only revision does not discard a configuration draft.
    // Concurrent configuration edits still require explicit reload.
    if (current() && configurationKey(result.provider) === configurationKey(baseline)) setBaseline(result.provider);
  };
  const save = async () => {
    const values = await form.validateFields().catch(() => null);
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
      if (current()) { setBaseline(result.provider); form.setFieldsValue(formValues(result.provider)); }
    });
  };
  const saveAccount = () => run(async () => {
    // Capture the original record/config identity before asynchronous local reads.
    const account = {
      record_id: provider.record_id || '', adapter_id: provider.cli_adapter_id || '',
      target_id: baseline.runtime_config?.target_id || '',
    };
    let contents;
    try { contents = await readNativeAccountFiles(files.flatMap((item) => item.originFileObj ? [item.originFileObj] : []), paths); }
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
      {error && <Alert type="error" showIcon title={error} />}
      {stale && <Alert type="warning" title={t('ai.configurationChanged')} action={
        <Button disabled={busy} onClick={() => {
          setBaseline(provider); form.setFieldsValue(formValues(provider)); setFiles([]); setKey(''); setError('');
        }}>{t('ai.reloadConfiguration')}</Button>
      } />}
      <Form form={form} layout="vertical" initialValues={formValues(baseline)} disabled={busy}>
        <div className="ptc-ai-settings-grid">
          <Form.Item name="name" label={t('name')} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="enabled" label={t('ai.enabledForUsers')} valuePropName="checked"><Switch /></Form.Item>
        </div>
        {!cli && <Form.Item name="base_url" label={t('ai.baseUrl')} rules={[{ required: true }, { type: 'url' }]}><Input placeholder="https://api.example.com/v1" /></Form.Item>}
        {cli && <>
          <Form.Item name="default_model" label={t('ai.nativeModel')} extra={t('ai.nativeModelHint')}>
            <AutoComplete allowClear placeholder={t('ai.nativeModelDefault')} options={provider.models.filter((model) => model.enabled).map((model) => ({
              value: model.id, label: model.display_name || model.id,
            }))} filterOption={(input, option) => String(option?.value || '').toLowerCase().includes(input.toLowerCase())} />
          </Form.Item>
          <Collapse ghost items={[{ key: 'runtime', forceRender: true, label: t('ai.advancedConfiguration'), children: <>
            <Form.Item name="global_prompt" label={t('ai.globalPrompt')}><Input.TextArea rows={3} maxLength={32000} /></Form.Item>
            {provider.adapter_capabilities?.startup_args && <Form.Item name="startup_args" label={t('ai.startupArgs')} extra={t('ai.startupHint')}><Input.TextArea rows={2} /></Form.Item>}
            {provider.adapter_capabilities?.environment && <Form.Item name="environment" label={t('ai.environment')} extra={t('ai.environmentHint')}><Input.TextArea rows={3} /></Form.Item>}
            {provider.adapter_capabilities?.configurable_timeout && <Form.Item name="timeout_seconds" label={t('ai.timeout')} rules={[{ required: true, type: 'integer', min: 10, max: 3600 }]}><InputNumber min={10} max={3600} precision={0} /></Form.Item>}
          </> }]} />
        </>}
        <Button type="primary" loading={busy} disabled={stale} onClick={() => void save()}>{t('ai.saveConfiguration')}</Button>
      </Form>
      <section className="ptc-ai-settings-credential" aria-label={t('ai.credential')}>
        <Typography.Title level={5}>{t('ai.credential')}</Typography.Title>
        <Typography.Paragraph type="secondary">
          {t(credential?.configured ? credential.kind === 'native_account' ? 'ai.nativeAccountStored' : 'ai.credentialStored' : 'ai.noCredential')}
          {' '}{t('ai.credentialHint')}
        </Typography.Paragraph>
        {accountSupported && keySupported && <Segmented block disabled={busy} value={method} onChange={(value) => setMethod(value as 'account' | 'key')}
          options={[{ value: 'account', label: t('ai.nativeAccount') }, { value: 'key', label: t('ai.apiKey') }]} />}
        {accountSupported && (!keySupported || method === 'account') ? <div className="ptc-ai-settings-input">
          <Typography.Paragraph>{t('ai.nativeAccountHint')}</Typography.Paragraph>
          <Typography.Paragraph type="secondary">
            {t('ai.nativeAccountAllowed', { names: paths.map((path) => path.split('/').pop()).join(', ') })}
          </Typography.Paragraph>
          <Upload multiple beforeUpload={() => false} fileList={files} disabled={busy || stale}
            onChange={({ fileList }) => { setFiles(fileList); setError(''); }}>
            <Button disabled={busy || stale}>{t('ai.chooseAccountFiles')}</Button>
          </Upload>
          <div className="ptc-ai-settings-actions">
            <Button type="primary" loading={busy} disabled={!files.length || stale || !provider.record_id || !provider.cli_adapter_id}
              onClick={() => void saveAccount()}>{t('ai.saveNativeAccount')}</Button>
          </div>
        </div> : keySupported ? <div className="ptc-ai-settings-input">
          <label htmlFor={`credential-${provider.id}`}>{t('ai.apiKey')}</label>
          <Input.Password id={`credential-${provider.id}`} value={key} onChange={(e) => setKey(e.target.value)}
            disabled={busy || stale} autoComplete="new-password" placeholder={t('ai.newKey')} />
          {provider.api_key_url && <Button type="link" href={provider.api_key_url} target="_blank" rel="noopener noreferrer">{t('ai.getKey')}</Button>}
          <div className="ptc-ai-settings-actions">
            <Button type="primary" loading={busy} disabled={!key.trim() || stale} onClick={() => void run(async () => {
              await actions.setCredential(provider.id, key);
              if (current()) setKey('');
              await refreshCredentialVersion();
            })}>{t('ai.saveCredential')}</Button>
          </div>
        </div> : <Alert type="warning" showIcon title={t('ai.accountConnectionUnavailable')} />}
        {credential?.configured && <Popconfirm title={t('ai.removeCredentialConfirm')} description={t('ai.removeCredentialHint')}
          onConfirm={() => run(async () => {
            await actions.deleteCredential(provider.id, credential.version);
            if (current()) { setFiles([]); setKey(''); }
            await refreshCredentialVersion();
          })}><Button danger disabled={busy || stale}>{t('ai.removeCredential')}</Button></Popconfirm>}
      </section>
      {!provider.builtin && <Popconfirm title={t('ai.deleteConfirm')} description={t('ai.deleteHint')}
        onConfirm={() => run(() => actions.remove(provider.id, provider.version))}>
        <Button danger disabled={busy}>{t('ai.delete')}</Button>
      </Popconfirm>}
    </div>
  );
}
