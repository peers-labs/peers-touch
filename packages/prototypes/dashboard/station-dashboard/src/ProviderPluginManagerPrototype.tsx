import { useEffect, useState } from 'react';
import {
  ProviderPluginManagerSurface, ProviderPluginKind, ProviderPluginStatus, ProviderPluginErrorCategory,
  ProviderPluginEnrollmentState,
  type ProviderPluginGroup, type ProviderPluginManagerState, type ProviderPluginManagerActions,
} from '@peers-touch/ui-composite/ai-provider-settings';
import en from '../../../../locales/en/dashboard.json';
import zh from '../../../../locales/zh-CN/dashboard.json';

function translate(key: string, values?: Record<string, string | number>) {
  const dictionary = new URLSearchParams(location.search).get('lang') === 'en' ? en : zh;
  const value = key.split('.').reduce<unknown>((part, name) =>
    part && typeof part === 'object' ? (part as Record<string, unknown>)[name] : undefined, dictionary);
  return typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''))
    : String(values?.defaultValue ?? key);
}
function sample(): ProviderPluginGroup[] {
  const long = new URLSearchParams(location.search).get('long');
  const id = long ? 'enterprise-provider-with-a-long-name-for-localization-and-narrow-layout' : 'llmbox';
  return [{ plugin_id: id, active_version: '0.1.0', versions: [{
    plugin_id: id, version: '0.1.0', kind: ProviderPluginKind.Model, status: ProviderPluginStatus.Active,
    name: 'LLMBox', capabilities: ['connect', 'list_models', 'generate', 'stream', 'cancel'],
    protocols: ['1'], restart_count: 0, last_error: ProviderPluginErrorCategory.None,
    sha256: 'prototype-only', installed_at_unix: '0', activated_at_unix: '0',
    // The active generation is a legacy admission row: the shared surface
    // shows the live legacy count warning and the legacy/state tags.
    enrollment_required: false,
    enrollment_state: ProviderPluginEnrollmentState.Legacy,
  }] }];
}
export function ProviderPluginManagerPrototype() {
  const phase = new URLSearchParams(location.search).get('phase');
  const uiTheme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
  const [state, setState] = useState<ProviderPluginManagerState>({
    groups: phase === 'empty' || phase === 'loading' ? [] : sample(), loading: phase === 'loading',
    error: null, uploading: false, busyId: null,
    job: phase && !['empty', 'loading'].includes(phase) ? {
      job_id: 'prototype-job', phase, progress_percent: phase === 'failed' ? 60 : 0,
      plugin_id: 'llmbox', version: '0.2.0', error: phase === 'failed' ? ProviderPluginErrorCategory.ManifestInvalid : ProviderPluginErrorCategory.None,
      error_message: '',
    } : null,
  });
  useEffect(() => {
    if (!state.uploading) return;
    const timer = window.setTimeout(() => setState(current => ({
      ...current, uploading: false, groups: sample(),
      job: { job_id: 'prototype-upload', phase: 'done', progress_percent: 100, plugin_id: 'llmbox',
        version: '0.1.0', error: ProviderPluginErrorCategory.None, error_message: '' },
    })), 200);
    return () => window.clearTimeout(timer);
  }, [state.uploading]);
  const actions: ProviderPluginManagerActions = {
    refresh: () => setState(current => ({ ...current, loading: false, error: null })),
    upload: file => setState(current => ({
      ...current, uploading: true, error: null,
      job: { job_id: 'prototype-upload', phase: 'received', progress_percent: 0, plugin_id: file.name,
        version: '', error: ProviderPluginErrorCategory.None, error_message: '' },
    })),
    act: async (action, group, version) => setState(current => ({
      ...current, groups: action === 'uninstall' ? current.groups.filter(item => item.plugin_id !== group.plugin_id)
        : current.groups.map(item => item.plugin_id !== group.plugin_id ? item : {
          ...item, active_version: version.version, versions: item.versions.map(row => ({
            ...row, status: row.version === version.version ? ProviderPluginStatus.Active : ProviderPluginStatus.Disabled,
            restart_count: action === 'restart' ? row.restart_count + 1 : row.restart_count,
          })),
        }),
    })),
    deactivate: group => setState(current => ({ ...current, groups: current.groups.map(item =>
      item.plugin_id !== group.plugin_id ? item : { ...item, active_version: '', versions: item.versions.map(version =>
        ({ ...version, status: ProviderPluginStatus.Disabled })) }) })),
    dismissJob: () => setState(current => ({ ...current, job: null })),
  };
  return <ProviderPluginManagerSurface state={state} actions={actions} t={translate} uiTheme={uiTheme} />;
}
