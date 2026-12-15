import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';

import { extensibilityApi, type InstallPluginInput, type SourceKind } from '../../extensibility/api';
import {
  installAndRegister,
  type InstallOrchestratorApi,
} from '../../extensibility/install-and-register';
import { syncUeaApplets } from '../../extensibility/ueaAppletBridge';
import { SettingsSection } from './SettingsLayout';

export interface InstallFormValues {
  kind: SourceKind;
  locator: string;
  reference: string;
  pluginSubdir: string;
  registerToStation: boolean;
}

export const INITIAL_INSTALL_FORM: InstallFormValues = {
  kind: 'local',
  locator: '',
  reference: '',
  pluginSubdir: '',
  registerToStation: false,
};

/** Pure mapping from trimmed form values to the kernel install input. */
export function formToInstallInput(values: InstallFormValues): InstallPluginInput {
  const input: InstallPluginInput = {
    kind: values.kind,
    locator: values.locator.trim(),
  };
  const reference = values.reference.trim();
  if (reference) input.reference = reference;
  const pluginSubdir = values.pluginSubdir.trim();
  if (pluginSubdir) input.pluginSubdir = pluginSubdir;
  return input;
}

type SubmitState =
  | { phase: 'idle' }
  | { phase: 'working' }
  | { phase: 'done'; registered: boolean }
  | { phase: 'error'; message: string };

/**
 * Source install form for the UEA kernel. The optional `api` lets tests inject
 * a fake; production uses the Tauri client. Registration is an explicit opt-in
 * (the checkbox is the owner consent).
 */
export function InstallPluginForm({
  api = extensibilityApi,
  onInstalled,
}: {
  readonly api?: InstallOrchestratorApi;
  readonly onInstalled?: () => void;
}) {
  const { t } = useTranslation('settings');
  const [values, setValues] = useState<InstallFormValues>(INITIAL_INSTALL_FORM);
  const [state, setState] = useState<SubmitState>({ phase: 'idle' });

  const update = <K extends keyof InstallFormValues>(key: K, value: InstallFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (state.phase === 'working') return;
    setState({ phase: 'working' });
    try {
      const result = await installAndRegister(api, formToInstallInput(values), {
        registerToStation: values.registerToStation,
      });
      setState({ phase: 'done', registered: result.registered || !values.registerToStation });
      setValues((prev) => ({ ...prev, locator: '', reference: '', pluginSubdir: '' }));
      onInstalled?.();
      // Project the new applet into the runtime catalog so it is launchable
      // immediately from the Applets page without an app restart.
      void syncUeaApplets();
    } catch (cause) {
      setState({
        phase: 'error',
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  const working = state.phase === 'working';
  const fieldStyle = {
    width: '100%',
    boxSizing: 'border-box' as const,
    padding: '7px 10px',
    borderRadius: 8,
    border: '1px solid #d7ddd9',
    fontSize: 13,
    marginTop: 4,
  };
  const labelStyle = { fontSize: 12, fontWeight: 600, opacity: 0.8 } as const;

  return (
    <SettingsSection
      icon={<Download size={18} />}
      title={t('settings.extensions.installTitle')}
      subtitle={t('settings.extensions.installSubtitle')}
    >
      <form data-pt-install-form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>
          <label htmlFor="pt-install-kind" style={labelStyle}>
            {t('settings.extensions.installKind')}
          </label>
          <select
            id="pt-install-kind"
            data-pt-install-kind
            value={values.kind}
            onChange={(e) => update('kind', e.target.value as SourceKind)}
            style={fieldStyle}
          >
            <option value="local">{t('settings.extensions.installKindLocal')}</option>
            <option value="git">{t('settings.extensions.installKindGit')}</option>
          </select>
        </div>

        <div>
          <label htmlFor="pt-install-locator" style={labelStyle}>
            {t('settings.extensions.installLocator')}
          </label>
          <input
            id="pt-install-locator"
            data-pt-install-locator
            type="text"
            required
            value={values.locator}
            placeholder={
              values.kind === 'git'
                ? t('settings.extensions.installLocatorPlaceholderGit')
                : t('settings.extensions.installLocatorPlaceholderLocal')
            }
            onChange={(e) => update('locator', e.target.value)}
            style={fieldStyle}
          />
        </div>

        {values.kind === 'git' ? (
          <div>
            <label htmlFor="pt-install-reference" style={labelStyle}>
              {t('settings.extensions.installReference')}
            </label>
            <input
              id="pt-install-reference"
              data-pt-install-reference
              type="text"
              value={values.reference}
              onChange={(e) => update('reference', e.target.value)}
              style={fieldStyle}
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="pt-install-subdir" style={labelStyle}>
            {t('settings.extensions.installSubdir')}
          </label>
          <input
            id="pt-install-subdir"
            data-pt-install-subdir
            type="text"
            value={values.pluginSubdir}
            onChange={(e) => update('pluginSubdir', e.target.value)}
            style={fieldStyle}
          />
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            data-pt-install-register
            checked={values.registerToStation}
            onChange={(e) => update('registerToStation', e.target.checked)}
          />
          {t('settings.extensions.installRegister')}
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="submit"
            data-pt-install-submit
            disabled={working}
            style={{
              fontSize: 13, padding: '8px 18px', borderRadius: 999,
              border: 'none', background: '#2f6a50', color: '#fff', cursor: 'pointer',
            }}
          >
            {working ? t('settings.extensions.installWorking') : t('settings.extensions.installSubmit')}
          </button>
          {state.phase === 'done' ? (
            <span data-pt-install-done style={{ fontSize: 12, color: '#2f6a50' }}>
              {state.registered
                ? t('settings.extensions.installDone')
                : t('settings.extensions.installRegistrationPending')}
            </span>
          ) : null}
          {state.phase === 'error' ? (
            <span data-pt-install-error style={{ fontSize: 12, color: '#b42318' }}>
              {t('settings.extensions.installFailed')}: {state.message}
            </span>
          ) : null}
        </div>
      </form>
    </SettingsSection>
  );
}
