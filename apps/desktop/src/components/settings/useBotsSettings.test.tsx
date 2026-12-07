// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { UIProvider } from '@peers-touch/ui';
import { BotsSurface } from '@peers-touch/ui-composite/bots';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enSettings from '../../../../../packages/locales/en/settings.json';
import zhSettings from '../../../../../packages/locales/zh-CN/settings.json';

import { useBotsSettings } from './useBotsSettings';

const f = vi.hoisted(() => ({
  api: { botList: vi.fn(), botCreate: vi.fn(), botSetState: vi.fn(), botRotateSecret: vi.fn(),
    botAgentBindingSet: vi.fn(), botAgentBindingDelete: vi.fn(), pickImageFile: vi.fn(),
    botUploadAvatar: vi.fn(), botSetProfile: vi.fn() },
  settings: { agents: [{ id: 'helper', name: 'Helper' }], error: null as string | null, loadAgents: vi.fn() },
  session: { sessionEpoch: 1 },

  error: vi.fn(), success: vi.fn(),
  loadPeerProfile: vi.fn(),
}));
vi.mock('../../services/desktop_api', () => ({ api: f.api }));
vi.mock('../../store/settings', () => ({ useSettingsStore: Object.assign(
  (selector: (state: typeof f.settings) => unknown) => selector(f.settings), { getState: () => f.settings }) }));
vi.mock('../../store/session', () => ({ useSessionStore: Object.assign(
  (selector: (state: typeof f.session) => unknown) => selector(f.session), { getState: () => f.session }) }));

vi.mock('../../ui/feedback', () => ({ notifyError: f.error, notifySuccess: f.success }));
vi.mock('../../store/socialChat', () => ({ useSocialChatStore: { getState: () => ({ loadPeerProfile: f.loadPeerProfile }) } }));
const bot = { botPtid: 'build', name: 'Build', publishingId: 'program/build', state: 2, rateLimitPerMinute: 60 };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
let root: Root, container: HTMLDivElement, host: ReturnType<typeof useBotsSettings>;
const i18n = createInstance();
function Harness() {
  host = useBotsSettings();
  return <BotsSurface model={host.model} intents={host.intents}
    locale={i18n.language.startsWith('zh') ? 'zh' : 'en'} />;
}
const render = () => act(() => root.render(
  <I18nextProvider i18n={i18n}><UIProvider><Harness /></UIProvider></I18nextProvider>,
));

const settle = () => act(async () => { await Promise.resolve(); });
async function action(action: Parameters<typeof host.intents.onAction>[0], id?: string) {
  await act(async () => { await host.intents.onAction(action, id); });
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  vi.resetAllMocks();
  await i18n.init({ lng: 'en', fallbackLng: 'en', ns: ['settings'], defaultNS: 'settings',
    keySeparator: false, resources: { en: { settings: enSettings }, 'zh-CN': { settings: zhSettings } } });
  f.session.sessionEpoch = 1; f.settings.error = null;

  f.api.botList.mockResolvedValue({ bots: [bot] });
  f.settings.loadAgents.mockResolvedValue({ status: 'loaded' });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe('Bot owner-scoped reads and management', () => {
  it('keeps an unresolved initial list distinct from an acquired empty list', async () => {
    const first = deferred<{ bots: typeof bot[] }>();
    f.api.botList.mockReturnValueOnce(first.promise);
    render();
    expect(host.model.loading).toBe(true);
    await act(async () => { first.resolve({ bots: [] }); });
    expect(host.model.loading).toBe(false);
    expect(host.model.error).toBeNull();
    expect(host.model.bots).toEqual([]);
  });
  it('exposes initial read failure and retries only acquisition', async () => {
    f.api.botList.mockRejectedValueOnce(new Error('Station offline'));
    render(); await settle();
    expect(host.model.error).toContain('Station offline');
    expect(host.model.loading).toBe(false);
    await action('retry');
    expect(host.model.bots).toEqual([bot]);
    expect(f.api.botCreate).not.toHaveBeenCalled();
  });
  it('retains keyed rows while a read is pending and after it fails', async () => {
    render(); await settle();
    const next = deferred<{ bots: typeof bot[] }>();
    f.api.botList.mockReturnValueOnce(next.promise);
    act(() => { void host.intents.onAction('retry'); });
    expect(host.model.bots[0]).toBe(bot);
    expect(host.model.loading).toBe(true);
    await act(async () => { next.reject(new Error('Disconnected')); });
    expect(host.model.bots[0]).toBe(bot);
    expect(host.model.error).toContain('Disconnected');
  });
  it('shows issued credentials immediately and retains created data after read failure', async () => {
    render(); await settle();
    const next = deferred<{ bots: typeof bot[] }>();
    const created = { ...bot, botPtid: 'new', name: 'New' };
    f.api.botCreate.mockResolvedValue({ bot: created, secret: 'pt-test-only:once-only', ingressUrl: '/message-ingress/stable-id' });
    f.api.botList.mockReturnValueOnce(next.promise);
    act(() => host.intents.onName('New'));
    act(() => { void host.intents.onAction('create-submit'); });
    await settle();
    expect(host.model.credential?.secret).toBe('pt-test-only:once-only');
    expect(host.model.credential?.ingressUrl).toBe('/message-ingress/stable-id');
    expect(host.model.bots).toContainEqual(created);
    await act(async () => { next.reject(new Error('Read failed')); });
    expect(host.model.error).toContain('The change was saved');
    expect(host.model.credential?.secret).toBe('pt-test-only:once-only');
    await action('credential-close');
    expect(host.model.credential).toBeNull();
    await action('retry');
    expect(f.api.botCreate).toHaveBeenCalledTimes(1);
  });
  it('uses the returned Bot state even when reconciliation fails', async () => {
    render(); await settle();
    f.api.botSetState.mockResolvedValue({ bot: { ...bot, state: 3 } });
    f.api.botList.mockRejectedValueOnce(new Error('Read failed'));
    await action('disable', 'build');
    expect(host.model.bots[0].state).toBe(3);
    expect(host.model.error).toContain('saved');
  });
  it('prevents overlapping commands and fences an older read after a confirmed write', async () => {
    render(); await settle();
    const old = deferred<{ bots: typeof bot[] }>(), mutation = deferred<{ bot: typeof bot }>();
    f.api.botList.mockReturnValueOnce(old.promise);
    act(() => { void host.intents.onAction('retry'); });
    f.api.botSetState.mockReturnValueOnce(mutation.promise);
    act(() => { void host.intents.onAction('disable', 'build'); });
    await action('enable', 'build');
    expect(f.api.botSetState).toHaveBeenCalledTimes(1);
    f.api.botList.mockResolvedValue({ bots: [{ ...bot, state: 3 }] });
    await act(async () => { mutation.resolve({ bot: { ...bot, state: 3 } }); });
    await act(async () => { old.resolve({ bots: [bot] }); });
    expect(host.model.bots[0].state).toBe(3);
  });
  it('never re-enables or edits a revoked Bot', async () => {
    f.api.botList.mockResolvedValue({ bots: [{ ...bot, state: 4 }] });
    render(); await settle();
    await action('enable', 'build'); await action('avatar', 'build'); await action('bind-open', 'build');
    expect(f.api.botSetState).not.toHaveBeenCalled();
    expect(f.api.pickImageFile).not.toHaveBeenCalled();
    expect(host.model.bindingBot).toBeNull();
  });
  it('preserves a binding draft/version after conflict and explicitly rereads before resubmission', async () => {
    const bound = { ...bot, agentBinding: { agentId: 'helper', enabled: true, version: 4 } };
    f.api.botList.mockResolvedValue({ bots: [bound] });
    render(); await settle(); await action('bind-open', 'build');
    act(() => { host.intents.onAgentId('other'); host.intents.onBindingEnabled(false); });
    expect(f.api.botAgentBindingSet).not.toHaveBeenCalled();
    f.api.botAgentBindingSet.mockRejectedValueOnce(new Error('Version conflict'));
    await action('bind-save');
    expect(f.api.botAgentBindingSet).toHaveBeenCalledWith('build', 'other', false, 4);
    expect(host.model.bindingBot?.agentBinding?.version).toBe(4);
    expect(host.model.draftAgentId).toBe('other');
    expect(host.model.bindingError).toBe('Version conflict');
    f.api.botList.mockResolvedValueOnce({ bots: [{ ...bound, agentBinding: { ...bound.agentBinding, version: 5 } }] });
    await action('binding-reload');
    expect(host.model.bindingBot?.agentBinding?.version).toBe(5);
    expect(host.model.draftAgentId).toBe('other');
    f.api.botAgentBindingSet.mockResolvedValue({ binding: { agentId: 'other', enabled: false, version: 6 } });
    await action('bind-save');
    expect(f.api.botAgentBindingSet).toHaveBeenLastCalledWith('build', 'other', false, 5);
  });
  it('does not advance an open binding draft when an ordinary list retry returns a newer version', async () => {
    const bound = { ...bot, agentBinding: { agentId: 'helper', enabled: true, version: 4 } };
    f.api.botList.mockResolvedValueOnce({ bots: [bound] });
    render(); await settle();
    const read = deferred<{ bots: typeof bound[] }>();
    f.api.botList.mockReturnValueOnce(read.promise);
    act(() => { void host.intents.onAction('retry'); });
    await action('bind-open', 'build');
    act(() => host.intents.onAgentId('other'));
    await act(async () => { read.resolve({ bots: [{ ...bound, agentBinding: { ...bound.agentBinding, version: 5 } }] }); });
    expect(host.model.bots[0].agentBinding?.version).toBe(5);
    expect(host.model.bindingBot?.agentBinding?.version).toBe(4);
    f.api.botAgentBindingSet.mockRejectedValueOnce(new Error('Version conflict'));
    await action('bind-save');
    expect(f.api.botAgentBindingSet).toHaveBeenCalledWith('build', 'other', true, 4);
  });
  it('removes a binding with its expected version and preserves the confirmed result on read failure', async () => {
    f.api.botList.mockResolvedValueOnce({ bots: [{ ...bot, agentBinding: { agentId: 'helper', enabled: false, version: 3 } }] });
    render(); await settle(); await action('bind-open', 'build');
    f.api.botAgentBindingDelete.mockResolvedValue({ deleted: true });
    f.api.botList.mockRejectedValueOnce(new Error('Offline'));
    await action('unbind');
    expect(f.api.botAgentBindingDelete).toHaveBeenCalledWith('build', 3);
    expect(host.model.bots[0].agentBinding).toBeNull();
  });
  it('exposes Agent catalog failure and retries through its existing owner', async () => {
    render(); await settle();
    f.settings.loadAgents.mockResolvedValueOnce({ status: 'failed', error: 'Agent catalog unavailable' });
    await action('bind-open', 'build'); await settle();
    expect(host.model.agentsError).toBe('Agent catalog unavailable');
    f.settings.error = null;
    await action('agents-retry');
    expect(host.model.agentsError).toBeNull();
    expect(f.settings.loadAgents).toHaveBeenCalledTimes(2);
  });
  it('retains the selected avatar when picking is canceled and uploads it before creating', async () => {
    render(); await settle();
    f.api.pickImageFile.mockResolvedValueOnce('/tmp/avatar.png').mockResolvedValueOnce(null);
    await action('pick-avatar'); await action('pick-avatar');
    expect(host.avatarPath).toBe('/tmp/avatar.png');
    act(() => host.intents.onName('Avatar Bot'));
    f.api.botUploadAvatar.mockResolvedValue({ url: '/avatars/uploaded' });
    f.api.botCreate.mockResolvedValue({ bot, secret: 'pt-test-only:issued', ingressUrl: '/message-ingress/fixed' });
    await action('create-submit');
    expect(f.api.botUploadAvatar).toHaveBeenCalledWith('/tmp/avatar.png');
    expect(f.api.botCreate).toHaveBeenCalledWith('Avatar Bot', '/avatars/uploaded');
  });
  it('refreshes the canonical Bot actor profile after a successful avatar edit', async () => {
    render(); await settle();
    f.api.pickImageFile.mockResolvedValue('/tmp/avatar.png');
    f.api.botUploadAvatar.mockResolvedValue({ url: '/avatars/new' });
    f.api.botSetProfile.mockResolvedValue({ bot });
    f.loadPeerProfile.mockResolvedValue(undefined);
    await action('avatar', 'build');
    expect(f.api.botSetProfile).toHaveBeenCalledWith('build', '/avatars/new');
    expect(f.loadPeerProfile).toHaveBeenCalledWith('build', true);
  });
  it('clears old credentials and ignores reads from the outgoing session', async () => {
    render(); await settle();
    f.api.botRotateSecret.mockResolvedValue({ secret: 'pt-test-only:old-session-secret' });
    await action('rotate-open', 'build'); await action('rotate-submit');
    const old = deferred<{ bots: typeof bot[] }>();
    f.api.botList.mockReturnValueOnce(old.promise);
    act(() => { void host.intents.onAction('retry'); });
    f.session.sessionEpoch++;
    f.api.botList.mockResolvedValueOnce({ bots: [] });
    render(); await settle();
    expect(host.model.credential).toBeNull();
    await act(async () => { old.resolve({ bots: [bot] }); });
    expect(host.model.bots).toEqual([]);
  });
  it('does not refetch or lose credentials merely because the UI language changes', async () => {
    render(); await settle();
    f.api.botRotateSecret.mockResolvedValue({ secret: 'pt-test-only:current-secret' });
    await action('rotate-open', 'build'); await action('rotate-submit');
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    await settle();
    expect(host.model.credential?.secret).toBe('pt-test-only:current-secret');
    expect(f.api.botList).toHaveBeenCalledTimes(1);
  });
  it('reprojects a failed acquisition through real settings resources without another read', async () => {
    f.api.botList.mockRejectedValueOnce(new Error('Station offline'));
    render(); await settle();
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Could not load bots. Station offline');
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(container.querySelector('[role=alert]')?.textContent).toBe('机器人加载失败。 Station offline');
    expect(f.api.botList).toHaveBeenCalledTimes(1);
    expect(f.api.botCreate).not.toHaveBeenCalled();
  });
  it('keeps issued credentials and saved data while translating failed readback without another mutation', async () => {
    render(); await settle();
    const created = { ...bot, botPtid: 'new', name: 'New' };
    f.api.botCreate.mockResolvedValue({ bot: created, secret: 'pt-test-only:issued', ingressUrl: '/message-ingress/new' });
    f.api.botList.mockRejectedValueOnce(new Error('Read failed'));
    act(() => host.intents.onName('New'));
    await action('create-submit');
    expect(container.querySelector('[role=alert]')?.textContent).toContain('The change was saved');
    const credential = document.querySelector<HTMLInputElement>('[data-bot-cred-secret]');
    expect(credential?.value).toBe('pt-test-only:issued');
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(container.querySelector('[role=alert]')?.textContent).toContain('操作已保存，但列表更新失败。 Read failed');
    expect(document.querySelector('[data-bot-cred-secret]')).toBe(credential);
    expect(credential?.value).toBe('pt-test-only:issued');
    expect(host.model.bots).toContainEqual(created);
    expect(f.api.botCreate).toHaveBeenCalledTimes(1);
    expect(f.api.botList).toHaveBeenCalledTimes(2);
  });
  it('uses the current settings language for avatar feedback after an asynchronous profile update', async () => {
    render(); await settle();
    const profile = deferred<void>();
    f.api.pickImageFile.mockResolvedValue('/tmp/avatar.png');
    f.api.botUploadAvatar.mockResolvedValue({ url: '/avatars/new' });
    f.api.botSetProfile.mockResolvedValue({ bot });
    f.loadPeerProfile.mockReturnValueOnce(profile.promise);
    act(() => { void host.intents.onAction('avatar', 'build'); });
    await settle();
    await act(async () => { await i18n.changeLanguage('zh-CN'); profile.resolve(); });
    expect(f.success).toHaveBeenCalledWith('头像已更新');
    expect(f.api.botSetProfile).toHaveBeenCalledTimes(1);
    expect(f.api.botList).toHaveBeenCalledTimes(1);
  });

});
