// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { createRoot, type Root } from 'react-dom/client';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelAppAuthentication, ChannelBindingInfoSchema, ContinueChannelProvisioningResponseSchema, PollChannelProvisioningResponseSchema,
  StartChannelProvisioningResponseSchema, ValidateChannelAppResponseSchema } from '../../../gen/proto/domain/channel/channel_pb';
import { channelActions } from '../../../services/channelActions';
import { useLarkBinding, type LarkBindingHost } from './useLarkBinding';
import englishChannels from '../../../../../../packages/locales/en/channels.json';

vi.mock('../../../services/channelActions', () => ({ channelActions: {
  validateApp: vi.fn(), updateBinding: vi.fn(), createBinding: vi.fn(),
  startProvisioning: vi.fn(), pollProvisioning: vi.fn(), cancelProvisioning: vi.fn(),
  continueProvisioning: vi.fn(), confirmProvisioning: vi.fn(),
} }));
vi.mock('../../../services/desktop_api', () => ({ api: { openExternalUrl: vi.fn() } }));

let root: Root;
let container: HTMLDivElement;
let current: ReturnType<typeof useLarkBinding>;
const binding = create(ChannelBindingInfoSchema, {
  bindingId: 'existing-binding', providerAppId: 'cli_before', name: 'Custom name',
  region: 'feishu', agentId: 'keep-agent', authentication: ChannelAppAuthentication.APP_SECRET,
});
const connected = vi.fn();
const testI18n = createInstance();
function Model({ host }: { host: LarkBindingHost }) {
  current = useLarkBinding(host);
  return null;
}
function Harness({ host }: { host: LarkBindingHost }) {
  return <I18nextProvider i18n={testI18n}><Model host={host} /></I18nextProvider>;
}
function render(host: LarkBindingHost) {
  act(() => root.render(<Harness host={host} />));
}
async function action(name: Parameters<typeof current.intents.onAction>[0]) {
  await act(async () => { current.intents.onAction(name); });
}
function field<K extends keyof typeof current.model.draft>(key: K, value: typeof current.model.draft[K]) {
  act(() => current.intents.onField(key, value));
}
beforeEach(async () => {
  await testI18n.init({ lng: 'en', keySeparator: false, resources: { en: { channels: englishChannels } } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.mocked(channelActions.validateApp).mockResolvedValue(create(ValidateChannelAppResponseSchema, {
    valid: true, appName: 'Provider name', serviceIdentity: 'station.service',
  }));
  vi.mocked(channelActions.updateBinding).mockResolvedValue(binding);
  vi.mocked(channelActions.cancelProvisioning).mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Lark binding host actions', () => {
  it.each(['close', 'unmount'] as const)(
    'does not restart account login after %s while cancellation is pending', async retirement => {
      vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
        sessionId: 'account-session', jobId: 'account-job',
      }));
      vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
        status: 'account_ready', account: { name: 'Saved developer', tenantName: 'Enterprise' },
      }));
      await act(async () => { render({ draft: { name: 'Bot', description: '', region: 'feishu' },
        onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected }); });
      const starts = vi.mocked(channelActions.startProvisioning).mock.calls.length;
      let finish!: () => void;
      vi.mocked(channelActions.cancelProvisioning).mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
      await action('change-account');
      expect(channelActions.cancelProvisioning).toHaveBeenCalledWith('account-session', 'account-job');
      if (retirement === 'close') await action('close');
      else act(() => root.render(null));
      await act(async () => { finish(); });
      expect(channelActions.startProvisioning).toHaveBeenCalledTimes(starts);
      expect(channelActions.startProvisioning).not.toHaveBeenCalledWith(expect.objectContaining({ forceLogin: true }));
      expect(connected).not.toHaveBeenCalled();
    },
  );

  it('keeps app edits and connection intents disabled until the account is ready', async () => {
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'login-session', jobId: 'login-job', qrPayload: 'scan',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'wait_scan',
    }));
    await act(async () => { render({ draft: { name: '', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected }); });
    field('name', 'Premature app');
    act(() => current.intents.onMode('existing'));
    await current.intents.onAvatarFiles([new File(['image'], 'avatar.png', { type: 'image/png' })]);
    await action('direct');
    await action('check');
    await action('continue');
    await action('connect');
    expect(current.model.entry).toBe('account');
    expect(current.model.mode).toBe('managed');
    expect(current.model.draft.name).toBe('');
    expect(current.model.draft.avatarDataUrl).toBe('');
    expect(channelActions.validateApp).not.toHaveBeenCalled();
    expect(channelActions.continueProvisioning).not.toHaveBeenCalled();
    expect(channelActions.confirmProvisioning).not.toHaveBeenCalled();
    expect(channelActions.createBinding).not.toHaveBeenCalled();
  });
  it('retires the account job before validating and creating a direct binding', async () => {
    const account = { name: 'Signed-in developer', tenantName: 'Enterprise' };
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'account-session', jobId: 'account-job',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account,
    }));
    vi.mocked(channelActions.createBinding).mockResolvedValue(create(ChannelBindingInfoSchema, { bindingId: 'direct-binding' }));
    await act(async () => { render({ draft: { name: 'Bot', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected }); });
    await action('direct');
    expect(channelActions.cancelProvisioning).toHaveBeenCalledWith('account-session', 'account-job');
    expect(current.model.entry).toBe('direct');
    expect(current.model.phase).toBe('form');
    expect(current.model.account).toEqual({ ...account, avatarUrl: undefined });
    field('appId', ' cli_direct ');
    field('appSecret', 'direct-secret');
    await action('check');
    await action('connect');
    expect(channelActions.validateApp).toHaveBeenCalledWith(expect.objectContaining({
      providerAppId: 'cli_direct', appSecret: 'direct-secret',
    }));
    expect(channelActions.createBinding).toHaveBeenCalledWith(expect.objectContaining({
      providerAppId: 'cli_direct', appSecret: 'direct-secret', appMode: 'custom',
    }));
    expect(channelActions.confirmProvisioning).not.toHaveBeenCalled();
    expect(connected).toHaveBeenCalledWith('direct-binding');
  });
  it('retains the signed-in account while Back restores its new app job', async () => {
    const account = { name: 'Saved developer', tenantName: 'Enterprise', avatarUrl: 'https://cdn.example/account.png' };
    vi.mocked(channelActions.startProvisioning)
      .mockResolvedValueOnce(create(StartChannelProvisioningResponseSchema, { sessionId: 'old-session', jobId: 'old-job' }))
      .mockResolvedValueOnce(create(StartChannelProvisioningResponseSchema, { sessionId: 'restored-session', jobId: 'restored-job' }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account,
    }));
    await act(async () => { render({ draft: { name: 'Kept name', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected }); });
    await action('direct');
    field('appId', 'cli_direct');
    field('appSecret', 'transient-secret');
    let finishPoll!: (value: Awaited<ReturnType<typeof channelActions.pollProvisioning>>) => void;
    vi.mocked(channelActions.pollProvisioning).mockImplementationOnce(() => new Promise(resolve => { finishPoll = resolve; }));
    await action('back');
    expect(current.model.entry).toBe('account');
    expect(current.model.phase).toBe('account_ready');
    expect(current.model.account).toEqual(account);
    expect(current.model.busy).toBe(true);
    expect(current.model.draft).toMatchObject({ name: 'Kept name', appId: '', appSecret: '' });
    expect(channelActions.startProvisioning).toHaveBeenLastCalledWith(expect.objectContaining({
      restoreOnly: true, forceLogin: false, jobId: undefined,
    }));
    await act(async () => { finishPoll(create(PollChannelProvisioningResponseSchema, { status: 'account_ready', account })); });
    expect(current.model.busy).toBe(false);
  });
  it('submits the selected Bot avatar only for a new app and projects the provider result', async () => {
    vi.useFakeTimers();
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'avatar-session', jobId: 'avatar-job',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account: { name: 'Account', tenantName: 'Enterprise' },
    }));
    vi.mocked(channelActions.continueProvisioning).mockResolvedValue(create(ContinueChannelProvisioningResponseSchema));
    await act(async () => { render({ draft: { name: 'Bot', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected }); });
    field('avatarDataUrl', 'data:image/png;base64,fixture');
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'ready', bot: { appId: 'cli_bot', appName: 'Bot', avatarUrl: 'https://cdn.example/bot.png' },
    }));
    await action('continue');
    expect(channelActions.continueProvisioning).toHaveBeenCalledWith(expect.objectContaining({
      appId: '', avatarDataUrl: 'data:image/png;base64,fixture',
    }));
    expect(current.model.appIdentity?.avatarUrl).toBe('https://cdn.example/bot.png');
    expect(current.model.account?.name).toBe('Account');
  });
  it('localizes a transport operation key when no detailed failure is available', async () => {
    render({ binding, onBack: vi.fn(), onConnected: connected });
    vi.mocked(channelActions.validateApp).mockRejectedValueOnce(new Error('channels.provisioning.continueFailed'));
    await action('check');
    expect(current.model.error).toBe(englishChannels['channels.provisioning.continueFailed']);
    expect(current.model.error).not.toContain('channels.provisioning');
  });
  it('restores the saved account under StrictMode and uses its detected platform', async () => {
    vi.useFakeTimers();
    let starts = 0;
    vi.mocked(channelActions.startProvisioning).mockImplementation(async input => {
      expect(input.restoreOnly).toBe(true);
      starts++;
      return create(StartChannelProvisioningResponseSchema, { sessionId: `restored-${starts}`, jobId: `job-${starts}` });
    });
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', region: 'lark', account: { name: 'Saved account', tenantName: 'Enterprise',
        avatarUrl: 'https://cdn.example/account.png' },
    }));
    const host = { draft: { name: '', description: '', region: 'feishu' as const },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected };
    await act(async () => { root.render(<StrictMode><Harness host={host} /></StrictMode>); });
    expect(current.model.phase).toBe('account_ready');
    expect(current.model.account?.name).toBe('Saved account');
    expect(current.model.account?.avatarUrl).toBe('https://cdn.example/account.png');
    expect(current.model.draft.platform).toBe('lark');
    expect(current.model.busy).toBe(false);
    expect(channelActions.cancelProvisioning).toHaveBeenCalledWith('restored-1', 'job-1');
    expect(channelActions.continueProvisioning).not.toHaveBeenCalled();
  });
  it('reads the continuation failure and retains the signed-in account for retry', async () => {
    vi.useFakeTimers();
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'account-session', jobId: 'account-job',
    }));
    const account = { name: 'Signed-in developer', tenantName: 'Enterprise', avatarUrl: 'https://cdn.example/account.png' };
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account,
    }));
    render({ draft: { name: 'Retained app name', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected });
    await act(async () => {});
    vi.mocked(channelActions.continueProvisioning).mockRejectedValueOnce(new Error('channels.provisioning.continueFailed'));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account, errorMessage: 'Station service identity is not configured',
    }));
    await action('continue');
    expect(current.model.phase).toBe('account_ready');
    expect(current.model.account).toEqual(account);
    expect(current.model.error).toBe('Station service identity is not configured');
    expect(current.model.draft.name).toBe('Retained app name');
    expect(current.model.busy).toBe(false);
    vi.mocked(channelActions.continueProvisioning).mockResolvedValueOnce(create(ContinueChannelProvisioningResponseSchema));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'provisioning', account,
    }));
    await action('continue');
    expect(channelActions.continueProvisioning).toHaveBeenLastCalledWith({
      sessionId: 'account-session', jobId: 'account-job', appId: '', appName: 'Retained app name', avatarDataUrl: '',
    });
    expect(current.model.error).toBe('');
    expect(current.model.phase).toBe('provisioning');
    expect(channelActions.startProvisioning).toHaveBeenCalledTimes(1);
    expect(connected).not.toHaveBeenCalled();
  });
  it('reads the retained recovery state after confirmation fails and retries the same job', async () => {
    vi.useFakeTimers();
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'same-session', jobId: 'same-job', qrPayload: 'scan',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'ready', bot: { appId: 'cli_retained', appName: 'Retained app' },
    }));
    render({ draft: { name: 'App', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected });
    await action('begin');
    expect(current.model.phase).toBe('ready');
    vi.mocked(channelActions.confirmProvisioning).mockRejectedValueOnce(new Error('Service identity expired'));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'wait_identity', bot: { appId: 'cli_retained', appName: 'Retained app' },
      errorMessage: 'Service identity expired',
    }));
    await action('connect');
    expect(current.model.phase).toBe('wait_identity');
    expect(current.model.appIdentity?.appId).toBe('cli_retained');
    expect(current.model.error).toBe('Service identity expired');
    expect(connected).not.toHaveBeenCalled();
    const polls = vi.mocked(channelActions.pollProvisioning).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4_800); });
    expect(channelActions.pollProvisioning).toHaveBeenCalledTimes(polls);
    await action('retry');
    expect(channelActions.startProvisioning).toHaveBeenLastCalledWith(expect.objectContaining({ jobId: 'same-job' }));
    expect(channelActions.createBinding).not.toHaveBeenCalled();
  });
  it('preserves the confirmation error and application when the recovery read is unavailable', async () => {
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'same-session', jobId: 'same-job', qrPayload: 'scan',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValueOnce(create(PollChannelProvisioningResponseSchema, {
      status: 'ready', bot: { appId: 'cli_retained', appName: 'Retained app' },
    })).mockRejectedValue(new Error('Station unreachable'));
    vi.mocked(channelActions.confirmProvisioning).mockRejectedValueOnce(new Error('Service identity expired'));
    render({ draft: { name: 'App', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected });
    await action('begin');
    await action('connect');
    expect(current.model.error).toBe('Service identity expired');
    expect(current.model.appIdentity?.appId).toBe('cli_retained');
    expect(current.model.busy).toBe(false);
    expect(connected).not.toHaveBeenCalled();
  });
  it('stops at account ready and starts an app check only after explicit selection', async () => {
    vi.useFakeTimers();
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(create(StartChannelProvisioningResponseSchema, {
      sessionId: 'login-session', jobId: 'login-job', qrPayload: 'scan',
    }));
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'account_ready', account: { name: 'Account A', tenantName: 'Enterprise' },
      applications: [{ appId: 'cli_existing', name: 'Existing app' }],
    }));
    vi.mocked(channelActions.continueProvisioning).mockResolvedValue({} as never);
    render({ draft: { name: '', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected });
    await action('begin');
    expect(current.model.phase).toBe('account_ready');
    expect(current.model.account?.name).toBe('Account A');
    expect(channelActions.continueProvisioning).not.toHaveBeenCalled();
    const count = vi.mocked(channelActions.pollProvisioning).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4_800); });
    expect(channelActions.pollProvisioning).toHaveBeenCalledTimes(count);
    act(() => current.intents.onMode('existing'));
    field('appId', 'cli_existing');
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, { status: 'provisioning' }));
    await action('continue');
    expect(channelActions.continueProvisioning).toHaveBeenCalledWith({
      sessionId: 'login-session', jobId: 'login-job', appId: 'cli_existing', appName: '', avatarDataUrl: '',
    });
    await action('change-account');
    expect(current.model.account).toBeUndefined();
    expect(current.model.draft.appId).toBe('');
    expect(channelActions.cancelProvisioning).toHaveBeenCalledWith('login-session', 'login-job');
  });
  it('validates and replaces the entered app, platform and authentication on the same binding', async () => {
    render({ binding, onBack: vi.fn(), onConnected: connected });
    expect(current.model.mode).toBe('existing');
    expect(current.model.draft.appSecret).toBe('');
    field('appId', ' cli_after ');
    field('platform', 'lark');
    field('authentication', 'client_assertion');
    await action('check');
    expect(channelActions.validateApp).toHaveBeenCalledWith(expect.objectContaining({
      providerAppId: 'cli_after', authentication: ChannelAppAuthentication.CLIENT_ASSERTION, appSecret: '',
    }));
    await action('connect');
    expect(channelActions.updateBinding).toHaveBeenCalledWith('existing-binding', {
      providerAppId: 'cli_after', region: 'lark', domain: 'https://open.larksuite.com',
      authentication: ChannelAppAuthentication.CLIENT_ASSERTION, appSecret: '',
    });
    expect(channelActions.createBinding).not.toHaveBeenCalled();
    expect(connected).toHaveBeenCalledWith('existing-binding');
  });
  it('invalidates a previous check and clears Secret when switching authentication', async () => {
    render({ binding, onBack: vi.fn(), onConnected: connected });
    field('appSecret', 'transient-secret');
    await action('check');
    field('authentication', 'client_assertion');
    expect(current.model.draft.appSecret).toBe('');
    expect(current.model.validation).toBeUndefined();
    await action('connect');
    expect(channelActions.updateBinding).not.toHaveBeenCalled();
    field('authentication', 'app_secret');
    expect(current.model.draft.appSecret).toBe('');
  });
  it('keeps the draft and current binding after a replacement fails', async () => {
    render({ binding, onBack: vi.fn(), onConnected: connected });
    field('appId', 'cli_after');
    field('appSecret', 'transient-secret');
    await action('check');
    vi.mocked(channelActions.updateBinding).mockRejectedValueOnce(new Error('Messaging permission missing'));
    await action('connect');
    expect(current.model.error).toBe('Messaging permission missing');
    expect(current.model.draft.appId).toBe('cli_after');
    expect(current.model.draft.appSecret).toBe('transient-secret');
    expect(connected).not.toHaveBeenCalled();
    expect(current.model.busy).toBe(false);
  });
  it('stops polling at administrator approval and retries the same durable job', async () => {
    vi.useFakeTimers();
    const started = create(StartChannelProvisioningResponseSchema, {
      sessionId: 'same-session', jobId: 'same-job', qrPayload: 'scan',
    });
    vi.mocked(channelActions.startProvisioning).mockResolvedValue(started);
    vi.mocked(channelActions.pollProvisioning).mockResolvedValue(create(PollChannelProvisioningResponseSchema, {
      status: 'wait_admin', bot: { appId: 'cli_created', appName: 'App' },
    }));
    render({ draft: { name: 'App', description: '', region: 'feishu' },
      onDraftChange: vi.fn(), onBack: vi.fn(), onConnected: connected });
    await action('begin');
    expect(current.model.phase).toBe('wait_admin');
    const polls = vi.mocked(channelActions.pollProvisioning).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4_800); });
    expect(channelActions.pollProvisioning).toHaveBeenCalledTimes(polls);
    await action('retry');
    expect(channelActions.startProvisioning).toHaveBeenLastCalledWith({
      appName: 'App', appDescription: '', region: '', restoreOnly: false, forceLogin: false,
      authentication: ChannelAppAuthentication.APP_SECRET, jobId: 'same-job',
    });
    expect(current.model.appIdentity?.appId).toBe('cli_created');
  });
  it('prevents simultaneous save calls before the rendered busy state updates', async () => {
    render({ binding, onBack: vi.fn(), onConnected: connected });
    field('appSecret', 'transient-secret');
    await action('check');
    await act(async () => {
      current.intents.onAction('connect');
      current.intents.onAction('connect');
    });
    expect(channelActions.updateBinding).toHaveBeenCalledTimes(1);
  });
});
