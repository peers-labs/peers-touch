import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { HOOK_LOCALES, type HookManagementActions, type HookTranslate } from '@peers-touch/ui-composite/agent-hooks';
import { AgentHooksSection } from './AgentHooksSection';
import { SettingsContainer } from './SettingsLayout';
import { useSettingsStore } from '../../store/settings';
import { useSessionStore } from '../../store/session';
import { useAgentCapabilityStore } from '../../store/agentCapabilities';
import { hookAgents, hookCapabilities, hookExecutors, hookModels, hookRules, hookRuns } from '../../services/agentHooksProjection';

export function AgentHooksPanel() {
  const state = useSettingsStore(useShallow(store => ({
    agents: store.agents, rules: store.hookRules, runs: store.hookRuns,
    models: store.hookModels, servers: store.hookMCPServers, loaded: store.hookLoaded,
    error: store.hookError,
  })));
  const actorPtid = useSessionStore(store => store.currentUser?.actorPtid ?? '');
  const snapshots = useAgentCapabilityStore(store => store.commandSnapshotsByAgentId);
  const { t: translate, i18n } = useTranslation('settings');
  const t = useMemo<HookTranslate>(() => (key, values) => translate(key, {
    defaultValue: HOOK_LOCALES[i18n.resolvedLanguage ?? i18n.language]?.[key] ?? HOOK_LOCALES.en[key] ?? key,
    ...values, interpolation: { prefix: '{', suffix: '}' },
  }), [translate, i18n.resolvedLanguage, i18n.language]);
  const view = useMemo(() => {
    const agents = hookAgents(state.agents);
    return {
      agents, rules: hookRules(state.rules, actorPtid), runs: hookRuns(state.runs),
      models: hookModels(state.models), executors: hookExecutors(state.models),
      capabilities: hookCapabilities(snapshots, agents, state.servers, actorPtid),
      loading: !state.loaded && !state.error, error: state.error ?? undefined,
    };
  }, [state, actorPtid, snapshots]);
  const actions = useMemo<HookManagementActions>(() => ({
    save: (...args) => useSettingsStore.getState().saveHook(...args),
    remove: (...args) => useSettingsStore.getState().removeHook(...args),
    select: (...args) => useSettingsStore.getState().selectHooks(...args),
    decide: (...args) => useSettingsStore.getState().decideHook(...args),
  }), []);
  return <SettingsContainer tier="wide"><AgentHooksSection view={view} actions={actions} t={t} /></SettingsContainer>;
}
