import { useEffect, useRef, useState } from 'react';
import type {
  LarkAppMode, LarkBindingAction, LarkBindingDraft, LarkBindingModel,
  LarkBindingPhase, LarkBindingSurfaceProps,
} from '@peers-touch/ui-composite/channels';
import { ChannelAppAuthentication } from '../../../gen/proto/domain/channel/channel_pb';
import { api, type ChannelAppValidation, type ChannelBindingInfo, type ChannelProvisioningSnapshot,
  type ChannelProvisioningStart } from '../../../services/desktop_api';
import { channelActions } from '../../../services/channelActions';
import type { ChannelCreationDraft } from './channelDrafts';

export type LarkBindingHost = {
  onBack: () => void;
  onConnected: (bindingId: string) => void;
} & ({
  binding: ChannelBindingInfo;
  draft?: never;
  onDraftChange?: never;
} | {
  binding?: undefined;
  draft: ChannelCreationDraft;
  onDraftChange: (draft: ChannelCreationDraft) => void;
});

const stopped = new Set(['account_ready', 'ready', 'committed', 'failed', 'cancelled', 'expired', 'reauth_required', 'wait_identity', 'wait_admin']);
const phases: Record<string, LarkBindingPhase> = {
  wait_scan: 'wait_scan', phone_confirm: 'phone_confirm', account_loading: 'account_loading',
  account_ready: 'account_ready', provisioning: 'provisioning',
  wait_admin: 'wait_admin', wait_identity: 'wait_identity', reauth_required: 'reauth_required',
  ready: 'ready', committed: 'ready', failed: 'failed', cancelled: 'cancelled', expired: 'expired',
};
const domainFor = (platform: string) => platform === 'lark'
  ? 'https://open.larksuite.com' : 'https://open.feishu.cn';
const authFor = (draft: LarkBindingDraft) => draft.authentication === 'client_assertion'
  ? ChannelAppAuthentication.CLIENT_ASSERTION : ChannelAppAuthentication.APP_SECRET;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Transient Dialog session. Station owns the durable job; closing cancels it. */
export function useLarkBinding(host: LarkBindingHost): Pick<LarkBindingSurfaceProps, 'model' | 'intents'> {
  const [mode, setMode] = useState<LarkAppMode>(host.binding ? 'existing' : 'managed');
  const [entry, setEntry] = useState<'account' | 'direct'>(host.binding ? 'direct' : 'account');
  const [draft, setDraft] = useState<LarkBindingDraft>({
    name: host.binding?.name ?? host.draft?.name ?? '',
    platform: (host.binding?.region ?? host.draft?.region) === 'lark' ? 'lark' : 'feishu',
    appId: host.binding?.providerAppId ?? '', appSecret: '',
    authentication: host.binding?.authentication === ChannelAppAuthentication.CLIENT_ASSERTION
      ? 'client_assertion' : 'app_secret',
  });
  const [start, setStart] = useState<ChannelProvisioningStart | null>(null);
  const [snapshot, setSnapshot] = useState<ChannelProvisioningSnapshot | null>(null);
  const [accountSnapshot, setAccountSnapshot] = useState<ChannelProvisioningSnapshot | null>(null);
  const [validation, setValidation] = useState<ChannelAppValidation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const session = useRef({ open: true, revision: 0, running: false, start: null as ChannelProvisioningStart | null });

  useEffect(() => {
    session.current.open = true;
    return () => {
      session.current.open = false;
      session.current.revision++;
      const active = session.current.start;
      if (active) void channelActions.cancelProvisioning(active.sessionId, active.jobId).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!start || stopped.has(snapshot?.status ?? '')) return;
    let cancelled = false;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const next = await channelActions.pollProvisioning(start.sessionId, start.jobId);
        if (!cancelled && session.current.open) {
          setSnapshot(next);
          if (next.account) setAccountSnapshot(next);
          setError(next.errorMessage || '');
        }
      } catch (cause) {
        if (!cancelled && session.current.open) setError(errorText(cause));
      } finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(poll, 1_200);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [start, snapshot?.status]);

  const perform = async (operation: () => Promise<void>) => {
    if (session.current.running || !session.current.open) return;
    const revision = session.current.revision;
    session.current.running = true;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (cause) {
      if (session.current.open && revision === session.current.revision) setError(errorText(cause));
    } finally {
      session.current.running = false;
      if (session.current.open && revision === session.current.revision) setBusy(false);
    }
  };
  const cancel = async () => {
    const active = session.current.start;
    if (active) await channelActions.cancelProvisioning(active.sessionId, active.jobId);
    session.current.start = null;
    setStart(null);
    setSnapshot(null);
    setAccountSnapshot(null);
  };
  const begin = async (resume: boolean) => {
    if (host.binding) return;
    const next = await channelActions.startProvisioning({
      appName: draft.name.trim(), appDescription: host.draft.description.trim(),
      region: draft.platform, authentication: authFor(draft),
      jobId: resume ? start?.jobId : undefined,
    });
    if (!session.current.open) {
      await channelActions.cancelProvisioning(next.sessionId, next.jobId);
      return;
    }
    session.current.start = next;
    setStart(next);
    setSnapshot(null);
  };
  const continueSetup = async () => {
    if (!start || snapshot?.status !== 'account_ready') return;
    const revision = session.current.revision;
    await channelActions.continueProvisioning({
      sessionId: start.sessionId, jobId: start.jobId,
      appId: mode === 'existing' ? draft.appId : '', appName: draft.name.trim(),
    });
    if (session.current.open && revision === session.current.revision) {
      setSnapshot({ ...snapshot, status: 'provisioning', errorMessage: '' });
    }
  };
  const check = async () => {
    const revision = session.current.revision;
    setValidation(null);
    const result = await channelActions.validateApp({
      providerKind: 'lark', providerAppId: draft.appId.trim(),
      appSecret: draft.authentication === 'app_secret' ? draft.appSecret : '',
      authentication: authFor(draft), domain: domainFor(draft.platform), region: draft.platform,
    });
    if (session.current.open && revision === session.current.revision) {
      setValidation(result);
      if (!result.valid) setError(result.errorMessage);
    }
  };
  const connect = async () => {
    let bindingId: string | undefined;
    if (start) {
      const revision = session.current.revision;
      try {
        const result = await channelActions.confirmProvisioning({
          sessionId: start.sessionId, jobId: start.jobId, pluginId: 'lark', providerKind: 'lark',
          domain: domainFor(draft.platform), agentId: '', enabled: true, name: snapshot?.bot?.appName || draft.name.trim(),
        });
        bindingId = result.binding?.bindingId;
      } catch (cause) {
        // Confirmation may move the durable job into an explicit recovery
        // state. Read it once so the retained app exposes the retry action.
        try {
          const latest = await channelActions.pollProvisioning(start.sessionId, start.jobId);
          if (session.current.open && revision === session.current.revision) {
            setSnapshot(latest);
            if (latest.account) setAccountSnapshot(latest);
          }
        } catch { /* Preserve the original confirmation error and draft. */ }
        throw cause;
      }
    } else if (validation?.valid && host.binding) {
      const result = await channelActions.updateBinding(host.binding.bindingId, {
        providerAppId: draft.appId.trim(), domain: domainFor(draft.platform), region: draft.platform,
        authentication: authFor(draft),
        appSecret: draft.authentication === 'app_secret' ? draft.appSecret : '',
      });
      bindingId = result.bindingId;
    } else if (validation?.valid) {
      const result = await channelActions.createBinding({
        pluginId: 'lark', providerKind: 'lark', providerAppId: draft.appId.trim(),
        domain: domainFor(draft.platform), agentId: '', enabled: true,
        appSecret: draft.authentication === 'app_secret' ? draft.appSecret : '',
        authentication: authFor(draft), name: validation.appName, description: '',
        region: draft.platform, appMode: 'custom',
      });
      bindingId = result.bindingId;
    }
    if (!bindingId) throw new Error('channels.provisioning.bindingMissing');
    session.current.start = null;
    if (session.current.open) host.onConnected(bindingId);
  };
  const onAction = (action: LarkBindingAction) => {
    if (action === 'close') {
      session.current.open = false;
      const active = session.current.start;
      session.current.start = null;
      host.onBack();
      if (active) void channelActions.cancelProvisioning(active.sessionId, active.jobId).catch(() => {});
    } else if (action === 'console' && snapshot?.consoleUrl) {
      void api.openExternalUrl(snapshot.consoleUrl);
    } else if (action === 'identity-help') {
      void api.openExternalUrl('https://bytedance.larkoffice.com/wiki/F0vOwhcxAi5zWqkHmzScvJU6n3U');
    } else {
      void perform(async () => {
        if (action === 'begin') await begin(false);
        else if (action === 'retry') await begin(true);
        else if (action === 'continue') await continueSetup();
        else if (action === 'check') await check();
        else if (action === 'connect') await connect();
        else if (action === 'direct') { setEntry('direct'); setMode('existing'); }
        else if (action === 'back' || action === 'change-account') {
          await cancel();
          setEntry('account'); setMode('managed'); setValidation(null);
          setDraft(current => ({ ...current, appId: '', appSecret: '' }));
        }
      });
    }
  };
  const onField: LarkBindingSurfaceProps['intents']['onField'] = (field, value) => {
    if (session.current.running) return;
    session.current.revision++;
    setDraft(current => ({ ...current, [field]: value,
      ...(field === 'authentication' ? { appSecret: '' } : {}) }));
    setValidation(null);
    setError('');
    if (!host.binding && field === 'name') host.onDraftChange({ ...host.draft, name: value as string });
    if (!host.binding && field === 'platform') host.onDraftChange({ ...host.draft, region: value as ChannelCreationDraft['region'] });
  };
  const model: LarkBindingModel = {
    open: true, purpose: host.binding ? 'replace' : 'create', mode, entry, draft, busy, error,
    phase: start ? phases[snapshot?.status ?? 'wait_scan'] ?? 'provisioning' : 'form',
    qrValue: start?.qrPayload, consoleUrl: snapshot?.consoleUrl,
    account: accountSnapshot?.account ? { name: accountSnapshot.account.name, tenantName: accountSnapshot.account.tenantName } : undefined,
    applications: accountSnapshot?.applications.map(app => ({ appId: app.appId, name: app.name })),
    assertionEnabled: accountSnapshot?.tenantAssertionEnabled,
    stationAssertionConfigured: accountSnapshot?.stationAssertionConfigured,
    appIdentity: snapshot?.bot ? { appId: snapshot.bot.appId, name: snapshot.bot.appName } : undefined,
    serviceIdentity: validation?.serviceIdentity
      ? { name: validation.serviceIdentity, ready: validation.valid } : undefined,
    validation: validation ? { valid: validation.valid,
      detail: validation.checks.map(item => item.recoveryAction).filter(Boolean).join(' · ')
        || validation.errorMessage || validation.appName } : undefined,
    steps: snapshot?.steps.map(step => ({ id: step.stepId, label: step.label,
      state: step.status === 'complete' || step.status === 'failed' || step.status === 'active'
        ? step.status : 'pending' })),
  };
  return { model, intents: { onField, onAction, onMode: next => {
    if (host.binding || session.current.running) return;
    session.current.revision++;
    setMode(next); setValidation(null); setError(''); setDraft(current => ({ ...current, appSecret: '' }));
  } } };
}
