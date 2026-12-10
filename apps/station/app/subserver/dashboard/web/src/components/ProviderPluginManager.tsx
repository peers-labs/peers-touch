import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ProviderPluginManagerSurface, ProviderPluginStatus, ProviderPluginErrorCategory,
  type ProviderPluginManagerState, type ProviderPluginManagerActions, type ProviderPluginAction,
  type ProviderPluginGroup, type ProviderPluginVersionInfo,
} from '@peers-touch/ui-composite/ai-provider-settings';
import { providerPluginsApi } from '../api/providerPlugins';
import { getAuthEpoch, getAuthToken, onAuthChange } from '../api/client';
import { t } from '../i18n';
import ProviderPluginEnrollment from './ProviderPluginEnrollment';

const initialState: ProviderPluginManagerState = {
  groups: [], loading: true, error: null, job: null, uploading: false, busyId: null,
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const terminal = (phase: string) => ['done', 'failed', 'staged'].includes(phase);

export default function ProviderPluginManager() {
  const [state, setState] = useState(initialState);
  const lifetime = useRef(0);
  const listSequence = useRef(0);
  const jobGeneration = useRef(0);
  const activeJob = useRef<string | null>(null);
  const uploadOwner = useRef<object | null>(null);
  const actionOwner = useRef<object | null>(null);
  const current = useCallback((scope: number, auth: number) =>
    lifetime.current === scope && getAuthEpoch() === auth, []);

  const load = useCallback(async (silent = false) => {
    const scope = lifetime.current, auth = getAuthEpoch(), sequence = ++listSequence.current;
    const accepted = () => current(scope, auth) && sequence === listSequence.current;
    if (!silent) setState(previous => ({ ...previous, loading: true }));
    try {
      const groups = await providerPluginsApi.list();
      if (accepted()) setState(previous => ({ ...previous, groups, loading: false, error: null }));
    } catch (error) {
      if (accepted()) setState(previous => ({ ...previous, loading: false, error: message(error) }));
    }
  }, [current]);

  useEffect(() => {
    ++lifetime.current;
    void load();
    const unsubscribe = onAuthChange(() => {
      ++lifetime.current;
      ++jobGeneration.current;
      activeJob.current = null;
      uploadOwner.current = null;
      actionOwner.current = null;
      setState({ ...initialState, loading: Boolean(getAuthToken()) });
      if (getAuthToken()) void load();
    });
    return () => {
      ++lifetime.current;
      ++jobGeneration.current;
      activeJob.current = null;
      unsubscribe();
    };
  }, [load]);

  const jobId = state.job?.job_id;
  const renderedJobGeneration = jobGeneration.current;
  useEffect(() => {
    if (!jobId) return;
    const scope = lifetime.current, auth = getAuthEpoch(), generation = jobGeneration.current;
    let stopped = false;
    let timer: number | undefined;
    const accepted = () => !stopped && current(scope, auth)
      && generation === jobGeneration.current && activeJob.current === jobId;
    const poll = async () => {
      try {
        const next = await providerPluginsApi.job(jobId);
        if (!accepted()) return;
        if (next.job_id !== jobId) throw new Error(t('ai.configurationChanged'));
        setState(previous => ({ ...previous, job: next, error: null }));
        if (terminal(next.phase)) {
          if (next.phase !== 'failed') void load(true);
          return;
        }
      } catch (error) {
        if (!accepted()) return;
        setState(previous => ({ ...previous, error: message(error) }));
      }
      // A new request starts only after this request settles. Clearing a timer
      // is insufficient: the identity check above also fences in-flight replies.
      if (accepted()) timer = window.setTimeout(() => void poll(), 1000);
    };
    timer = window.setTimeout(() => void poll(), 1000);
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [jobId, renderedJobGeneration, current, load]);

  const recovering = state.groups.some(group => group.versions.some(version =>
    version.status === ProviderPluginStatus.Degraded || version.status === ProviderPluginStatus.Probing));
  useEffect(() => {
    if (!recovering) return;
    let stopped = false;
    let timer: number;
    const refresh = async () => {
      await load(true);
      if (!stopped) timer = window.setTimeout(() => void refresh(), 4000);
    };
    timer = window.setTimeout(() => void refresh(), 4000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [recovering, load]);

  const upload = async (file: File) => {
    if (uploadOwner.current) return;
    const owner = {}, scope = lifetime.current, auth = getAuthEpoch();
    uploadOwner.current = owner;
    const generation = ++jobGeneration.current;
    activeJob.current = null;
    setState(previous => ({ ...previous, job: null, uploading: true, error: null }));
    const accepted = () => current(scope, auth) && jobGeneration.current === generation;
    try {
      const id = await providerPluginsApi.upload(file, true);
      if (!accepted()) return;
      activeJob.current = id;
      setState(previous => ({ ...previous, job: {
        job_id: id, phase: 'received', progress_percent: 0, plugin_id: '', version: '',
        error: ProviderPluginErrorCategory.None, error_message: '',
      } }));
    } catch (error) {
      if (accepted()) setState(previous => ({ ...previous, error: message(error) }));
    } finally {
      if (uploadOwner.current === owner) {
        uploadOwner.current = null;
        if (accepted()) setState(previous => ({ ...previous, uploading: false }));
      }
    }
  };

  const mutate = async (key: string, action: () => Promise<unknown>) => {
    if (actionOwner.current) return;
    const owner = {}, scope = lifetime.current, auth = getAuthEpoch();
    actionOwner.current = owner;
    setState(previous => ({ ...previous, busyId: key, error: null }));
    try {
      await action();
      if (current(scope, auth)) await load(true);
    } catch (error) {
      if (current(scope, auth)) setState(previous => ({ ...previous, error: message(error) }));
      throw error; // ConfirmAction retains its own failure and remains open.
    } finally {
      if (actionOwner.current === owner) {
        actionOwner.current = null;
        if (current(scope, auth)) setState(previous => ({ ...previous, busyId: null }));
      }
    }
  };
  const act = async (action: ProviderPluginAction, group: ProviderPluginGroup, version: ProviderPluginVersionInfo) => {
    try {
      await mutate(`${group.plugin_id}@${version.version}`, () =>
        action === 'activate' ? providerPluginsApi.activate(group.plugin_id, version.version)
          : action === 'restart' ? providerPluginsApi.restart(group.plugin_id, version.version)
            : providerPluginsApi.uninstall(group.plugin_id, version.version, false));
    } catch (error) {
      if (action === 'uninstall') throw error;
    }
  };
  const actions: ProviderPluginManagerActions = {
    refresh: () => void load(),
    upload: file => void upload(file),
    act,
    deactivate: group => void mutate(`${group.plugin_id}:deactivate`, () =>
      providerPluginsApi.deactivate(group.plugin_id)).catch(() => undefined),
    dismissJob: () => {
      ++jobGeneration.current;
      activeJob.current = null;
      setState(previous => ({ ...previous, job: null }));
    },
  };
  return <ProviderPluginManagerSurface state={state} actions={actions} t={t}
    enrollmentPanel={ProviderPluginEnrollment} />;
}
