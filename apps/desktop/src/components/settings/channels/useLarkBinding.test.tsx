// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelAppAuthentication, ChannelBindingInfoSchema, PollChannelProvisioningResponseSchema,
  StartChannelProvisioningResponseSchema, ValidateChannelAppResponseSchema } from '../../../gen/proto/domain/channel/channel_pb';
import { channelActions } from '../../../services/channelActions';
import { useLarkBinding, type LarkBindingHost } from './useLarkBinding';

vi.mock('../../../services/channelActions', () => ({ channelActions: {
  validateApp: vi.fn(), updateBinding: vi.fn(), createBinding: vi.fn(),
  startProvisioning: vi.fn(), pollProvisioning: vi.fn(), cancelProvisioning: vi.fn(),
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
function Harness({ host }: { host: LarkBindingHost }) {
  current = useLarkBinding(host);
  return null;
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
beforeEach(() => {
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
      appName: 'App', appDescription: '', region: 'feishu',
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
