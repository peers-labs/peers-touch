// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthSurface } from '@peers-touch/ui-composite/auth';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import { useLoginSurface } from './useLoginSurface';
import type { LoginPageProps } from './useLoginController';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  controller: {} as Record<string, any>,
  api: { stationProbe: vi.fn(), stationAdd: vi.fn(), stationList: vi.fn(), stationLocalCandidates: vi.fn() },
  projection: { suggestions: [] } as Record<string, any>,
  projectionListeners: new Set<() => void>(),
  cancelClaimant: vi.fn(),
}));
vi.mock('./useLoginController', () => ({ useLoginController: () => mocks.controller }));
vi.mock('../../services/desktop_api', () => ({ api: mocks.api }));
vi.mock('../../services/xConfig', () => ({
  getXConfigProjection: () => mocks.projection,
  subscribeXConfigProjection: (listener: () => void) => {
    mocks.projectionListeners.add(listener);
    return () => mocks.projectionListeners.delete(listener);
  },
}));
vi.mock('../../services/avatarAssets', () => ({
  avatarAssets: { subscribe: () => () => {}, getSnapshot: () => null, request: () => {} },
  avatarAssetKey: () => '',
}));
vi.mock('../../store/loginApproval', () => ({ isClaimantWaitingStage: (p: any) => p?.state === 1 }));
vi.mock('../../runtimes/loginApprovalRuntime', () => ({ loginApprovalActions: { cancelClaimant: mocks.cancelClaimant } }));
vi.mock('../../i18n', async () => {
  const { createInstance } = await import('i18next');
  const { initReactI18next } = await import('react-i18next');
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    resources: { en: { auth: { ready: 'Ready' } }, 'zh-CN': { auth: { ready: '就绪' } } },
    lng: 'zh-CN', fallbackLng: 'en', defaultNS: 'auth',
    interpolation: { escapeValue: false },
  });
  return { default: instance, changeLanguage: (language: string) => instance.changeLanguage(language) };
});
let root: Root;
let container: HTMLDivElement;
let surface: ReturnType<typeof useLoginSurface>;
const props = {} as LoginPageProps;
function SurfaceHost({ renderSurface = false }: { renderSurface?: boolean }) {
  surface = useLoginSurface(props);
  return renderSurface ? <AuthSurface {...surface} brand={{ logoSrc: '/app-icon.png', name: 'Peers' }} /> : null;
}
function Host({ renderSurface = false }: { renderSurface?: boolean }) {
  return <I18nextProvider i18n={i18n}><SurfaceHost renderSurface={renderSurface} /></I18nextProvider>;
}
async function action(id: Parameters<typeof surface.intents.onAction>[0]) {
  await act(async () => surface.intents.onAction(id));
}
async function field(name: Parameters<typeof surface.intents.onField>[0], value: string) {
  await act(async () => surface.intents.onField(name, value));
}
beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('zh-CN');
  mocks.projection = { suggestions: [] };
  mocks.api.stationLocalCandidates.mockResolvedValue({ candidates: [] });
  const route = { route_id: 'route-home', endpoint_origin: 'https://home.example', health: 'available' };
  const entry = { station_peer_id: 'home', display_name: 'Home', active_route_id: route.route_id, routes: [route] };
  const methods = Object.fromEntries([
    'handleNewAccountLogin', 'handleBackToWelcome', 'handleSelectAccount', 'handlePinSubmit',
    'handleRelinkPinSubmit', 'handleSetPinComplete', 'handleRecoveryNewPinSubmit', 'handleSkipPin',
    'handleForgotPin', 'handleRecoveryCancel', 'handleOAuthConnect', 'handleOAuthCancel',
    'handleEmailLogin', 'handleSubmitInviteCode', 'handleCancelGate', 'handleTabChange', 'setFirstRunProceeded',
  ].map(key => [key, vi.fn().mockResolvedValue(undefined)]));
  mocks.controller = {
    ...methods, loginState: 'logged_out', tab: 'quick', gateStage: 'auth', authState: 'idle',
    visibleAccounts: [], welcomeUser: {}, providers: [{ id: 'google' }, { id: 'github' }],
    stationRegistry: { hydrated: true, entries: [entry], activeStationPeerId: 'home',
      selectRoute: vi.fn().mockResolvedValue(undefined), loadStations: vi.fn().mockResolvedValue(undefined),
      handleRemove: vi.fn().mockResolvedValue(undefined) },
  };
  mocks.api.stationList.mockResolvedValue({ entries: [entry] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Host />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
describe('login adapter business intents', () => {
  it('switches the complete rendered login through real en/zh-CN resources and retains drafts', async () => {
    await field('email', 'user@example.com'); await field('password', 'retained-password');
    await act(async () => { await i18n.changeLanguage('en'); root.render(<Host renderSurface />); });
    expect(container.querySelector('h1')?.textContent).toBe('Sign in to your account');
    await act(async () => container.querySelector<HTMLButtonElement>('[data-action-id="auth.language"]')!.click());
    expect(i18n.language).toBe('zh-CN');
    expect(i18n.resolvedLanguage).toBe('zh-CN');
    expect(container.querySelector('h1')?.textContent).toBe('登录你的账号');
    expect(container.querySelector('[data-action-id="auth.language"]')?.textContent).toBe('EN');
    expect(surface.model.drafts.email).toBe('user@example.com');
    expect(surface.model.drafts.password).toBe('retained-password');
    await act(async () => container.querySelector<HTMLButtonElement>('[data-action-id="auth.language"]')!.click());
    expect(container.querySelector('h1')?.textContent).toBe('Sign in to your account');
    expect(container.querySelector('[data-action-id="auth.language"]')?.textContent).toBe('中');
  });
  async function suggestion(actionable = true) {
    mocks.projection = { suggestions: [{ seed_id: 'signed-team', kind: 'direct_station',
      canonical_origin: 'https://team.example', display_name: 'Team', actionable }] };
    await act(async () => mocks.projectionListeners.forEach(listener => listener()));
    await act(async () => root.render(<Host renderSurface />));
  }
  async function click(id: string) {
    const button = container.querySelector<HTMLButtonElement>(`[data-action-id="${id}"]`);
    expect(button).not.toBeNull();
    await act(async () => button!.click());
  }
  it('projects configured suggestions on first use and preserves signed seed through preview and confirmation', async () => {
    mocks.controller.gateStage = 'station_setup';
    mocks.controller.stationRegistry.entries = [];
    mocks.controller.stationRegistry.activeStationPeerId = '';
    mocks.api.stationList.mockResolvedValue({ entries: [] });
    mocks.api.stationProbe.mockResolvedValue({ stations: [{
      station_peer_id: 'team', route_id: 'team-route', endpoint_origin: 'https://team.example', display_name: 'Team',
    }] });
    await suggestion();
    expect(surface.model.view).toBe('station-add');
    await click('auth.suggestion.signed-team');
    expect(mocks.api.stationProbe).toHaveBeenCalledWith('https://team.example', 'signed-team');
    expect(surface.model.view).toBe('station-preview');
    expect(mocks.api.stationAdd).not.toHaveBeenCalled();
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
    const entry = { station_peer_id: 'team', routes: [{ route_id: 'team-route' }] };
    mocks.api.stationList.mockResolvedValue({ entries: [entry] });
    await click('auth.add-confirm');
    expect(mocks.api.stationAdd).toHaveBeenCalledWith('https://team.example', 'team', 'signed-team');
    expect(mocks.controller.stationRegistry.selectRoute).toHaveBeenCalledWith(entry, entry.routes[0]);
  });
  it.each(['signed identity invalid', 'suggestion expired'])('retains registry and drafts after %s discovery refusal', async reason => {
    const original = structuredClone(mocks.controller.stationRegistry.entries);
    mocks.api.stationProbe.mockRejectedValue(new Error(reason));
    await suggestion(); await action('add-station');
    await click('auth.suggestion.signed-team');
    expect(surface.model.view).toBe('station-add');
    expect(surface.model.drafts.address).toBe('https://team.example');
    expect(surface.model.notice?.detail).toBe(reason);
    expect(mocks.controller.stationRegistry.entries).toEqual(original);
    expect(mocks.api.stationAdd).not.toHaveBeenCalled();
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
  });
  it('refuses an expired catalog suggestion and reacts to current signed projection updates', async () => {
    await suggestion(false); await action('stations');
    expect(container.querySelector('[data-action-id="auth.suggestion.signed-team"]')?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => surface.intents.onStationSuggestion?.('signed-team'));
    expect(mocks.api.stationProbe).not.toHaveBeenCalled();
    expect(surface.model.notice?.key).toBe('suggestionUnavailable');
    await suggestion(true);
    expect(container.querySelector('[data-action-id="auth.suggestion.signed-team"]')?.getAttribute('aria-disabled')).not.toBe('true');
  });
  it('keeps verified selection and saved entries when signed identity changes after preview', async () => {
    const original = structuredClone(mocks.controller.stationRegistry.entries);
    mocks.api.stationProbe.mockResolvedValue({ stations: [{
      station_peer_id: 'team', route_id: 'team-route', endpoint_origin: 'https://team.example',
    }] });
    mocks.api.stationAdd.mockRejectedValueOnce(new Error('Station identity changed after preview'));
    await suggestion(); await action('stations'); await click('auth.suggestion.signed-team');
    await click('auth.add-confirm');
    expect(surface.model.view).toBe('station-preview');
    expect(surface.model.notice?.detail).toBe('Station identity changed after preview');
    expect(mocks.controller.stationRegistry.entries).toEqual(original);
    expect(mocks.controller.stationRegistry.activeStationPeerId).toBe('home');
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
  });
  it('allows offline inspection and removal while refusing activation and preserving failed removal', async () => {
    const entry = { station_peer_id: 'offline', display_name: 'Offline', active_route_id: 'offline-route',
      routes: [{ route_id: 'offline-route', endpoint_origin: 'https://offline.example', health: 'unavailable' }] };
    mocks.controller.stationRegistry.entries.push(entry);
    mocks.controller.stationRegistry.handleRemove.mockRejectedValueOnce(new Error('Could not save registry'))
      .mockImplementationOnce(async () => {
        mocks.controller.stationRegistry.entries = mocks.controller.stationRegistry.entries.filter((e: any) => e !== entry);
      });
    await act(async () => root.render(<Host renderSurface />));
    await action('stations'); await click('auth.station.offline.offline-route');
    expect(surface.model.view).toBe('station-preview');
    expect(container.querySelector('[data-action-id="auth.use-station"]')?.getAttribute('aria-disabled')).toBe('true');
    await action('use-station');
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
    await click('auth.remove-station');
    expect(surface.model.view).toBe('station-preview');
    expect(surface.model.notice?.detail).toBe('Could not save registry');
    expect(mocks.controller.stationRegistry.entries).toContain(entry);
    await click('auth.remove-station');
    expect(surface.model.view).toBe('stations');
    expect(container.querySelector('[data-action-id="auth.station.offline.offline-route"]')).toBeNull();
    await click('auth.station.home.route-home');
    expect(container.querySelector('[data-action-id="auth.remove-station"]')).toBeNull();
  });
  it('checks a Station without saving or switching; confirmation binds the verified identity', async () => {
    mocks.api.stationProbe.mockResolvedValue({ canonical_origin: 'https://new.example',
      stations: [{ station_peer_id: 'new', route_id: 'route-new', display_name: 'New', endpoint_origin: 'https://new.example' }] });
    await action('add-station'); await field('address', 'https://new.example'); await action('check-station');
    expect(surface.model.view).toBe('station-preview');
    expect(mocks.api.stationAdd).not.toHaveBeenCalled();
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
    const entry = { station_peer_id: 'new', routes: [{ route_id: 'route-new' }] };
    mocks.api.stationList.mockResolvedValue({ entries: [entry] });
    await action('add-confirm');
    expect(mocks.api.stationAdd).toHaveBeenCalledWith('https://new.example', 'new');
    expect(mocks.controller.stationRegistry.selectRoute).toHaveBeenCalledWith(entry, entry.routes[0]);
    expect(surface.model.view).toBe('station-added');
  });
  it('keeps address and email drafts when returning from Station management', async () => {
    await field('email', 'user@example.com'); await action('stations'); await action('back');
    expect(surface.model.view).toBe('signin');
    expect(surface.model.drafts.email).toBe('user@example.com');
    expect(surface.model.focus?.target).toBe('station');
  });
  it.each(['ptc1:checked-private-material', 'peers-touch://connect#checked-private-material',
    'https://new.example/path?route=private'])('preserves checked connection input %s through confirmation', async input => {
    mocks.api.stationProbe.mockResolvedValue({ canonical_origin: 'https://new.example',
      stations: [{ station_peer_id: 'new', route_id: 'route-new', endpoint_origin: 'https://new.example' }] });
    await action('add-station'); await field('address', `  ${input}  `); await action('check-station');
    expect(mocks.api.stationProbe).toHaveBeenCalledWith(input);
    expect(surface.model.stationCandidate?.address).toBe('https://new.example');
    expect(surface.model.drafts.address.trim()).toBe(input);
    const entry = { station_peer_id: 'new', routes: [{ route_id: 'route-new' }] };
    mocks.api.stationList.mockResolvedValue({ entries: [entry] });
    await action('add-confirm');
    expect(mocks.api.stationAdd).toHaveBeenCalledWith(input, 'new');
  });
  it('lets the Native parser reject malformed connection material without saving it', async () => {
    mocks.api.stationProbe.mockRejectedValue(new Error('Station connection input is malformed'));
    await action('add-station'); await field('address', 'ptc1:malformed'); await action('check-station');
    expect(surface.model.view).toBe('station-add');
    expect(surface.model.notice?.detail).toBe('Station connection input is malformed');
    expect(mocks.api.stationAdd).not.toHaveBeenCalled();
  });
  it('warns before switching a known current Station with saved accounts and retains the notice after settling', async () => {
    mocks.controller.loginState = 'account_picker';
    mocks.controller.visibleAccounts = [{ accountId: 'saved', name: 'Saved', hasSession: true }];
    const route = { route_id: 'route-new', endpoint_origin: 'https://new.example', health: 'available' };
    const entry = { station_peer_id: 'new', display_name: 'New', active_route_id: route.route_id, routes: [route] };
    mocks.controller.stationRegistry.entries.push(entry);
    mocks.controller.handleNewAccountLogin.mockImplementation(() => { mocks.controller.loginState = 'logged_out'; });
    mocks.controller.stationRegistry.selectRoute.mockImplementation(() => {
      mocks.controller.stationRegistry.activeStationPeerId = 'new';
    });
    mocks.api.stationList.mockResolvedValue({ entries: [entry] });
    await act(async () => root.render(<Host renderSurface />));
    expect(surface.model.accounts[0].stationId).toBeUndefined();
    await action('stations');
    await act(async () => surface.intents.onStation('new', 'route-new'));
    expect(container.textContent).toContain(surface.t('changeCurrentStation'));
    expect(mocks.controller.stationRegistry.selectRoute).not.toHaveBeenCalled();
    await action('use-station');
    await act(async () => root.render(<Host renderSurface />));
    expect(surface.model.view).toBe('signin');
    expect(surface.model.notice?.key).toBe('stationChanged');
    expect(container.textContent).toContain(surface.t('stationChanged'));
    expect(surface.model.accounts[0].id).toBe('saved');
  });
  it.each(['same-station-route', 'unknown-current'])('does not warn for %s', async kind => {
    mocks.controller.visibleAccounts = [{ accountId: 'saved', name: 'Saved', hasSession: true }];
    if (kind === 'unknown-current') mocks.controller.stationRegistry.activeStationPeerId = null;
    await act(async () => root.render(<Host renderSurface />));
    await action('stations');
    await act(async () => surface.intents.onStation('home', 'route-home'));
    expect(container.textContent).not.toContain(surface.t('changeCurrentStation'));
  });
  it.each(['continue', 'revoked'])('prefills email and focuses password for %s reauthentication', async reason => {
    mocks.controller.expiredAccount = { accountId: 'saved', name: 'Saved', email: 'saved@example.com',
      provider: 'email', hasSession: false };
    mocks.controller.tab = 'email'; mocks.controller.reauthReason = reason;
    await act(async () => root.render(<Host />));
    expect(surface.model.drafts.email).toBe('saved@example.com');
    expect(surface.model.focus?.target).toBe('password');
    expect(surface.model.reauth).toBe(true);
    await field('password', 'secret'); await action('submit');
    expect(mocks.controller.handleEmailLogin).toHaveBeenCalledWith('saved@example.com', 'secret');
  });
  it.each(['google', 'github'])('keeps saved %s reauthentication on its original provider', async provider => {
    mocks.controller.expiredAccount = { accountId: 'saved', name: 'Saved', provider, hasSession: false };
    await act(async () => root.render(<Host />));
    expect(surface.model.focus?.target).toBe(`provider.${provider}`);
    await act(async () => surface.intents.onProvider(provider === 'google' ? 'github' : 'google'));
    expect(mocks.controller.handleOAuthConnect).not.toHaveBeenCalled();
    await act(async () => surface.intents.onProvider(provider as 'google' | 'github'));
    expect(mocks.controller.handleOAuthConnect).toHaveBeenCalledWith({ id: provider });
  });
  it('surfaces selection failure and stays on the confirmation instead of reporting success', async () => {
    mocks.controller.stationRegistry.selectRoute.mockRejectedValue(new Error('route rejected'));
    await action('stations');
    await act(async () => surface.intents.onStation('home', 'route-home'));
    await action('use-station');
    expect(surface.model.view).toBe('station-preview');
    expect(surface.model.notice?.detail).toBe('route rejected');
  });
  it('routes PIN recovery submission to reset rather than first-time setup', async () => {
    mocks.controller.loginState = 'pin_recovery_new_pin';
    await act(async () => root.render(<Host />));
    await field('pin', '123456'); await field('confirmPin', '123456'); await action('submit');
    expect(mocks.controller.handleRecoveryNewPinSubmit).toHaveBeenCalledWith('123456');
    expect(mocks.controller.handleSetPinComplete).not.toHaveBeenCalled();
    expect(surface.model.canSkipPin).toBe(false);
  });
  it('cancels the real claimant even while approval is pending', async () => {
    mocks.controller.claimant = { state: 1, comparisonCode: '123456' };
    await act(async () => root.render(<Host />));
    expect(surface.model.view).toBe('approval');
    expect(surface.model.approvalCode).toBe('123456');
    await action('cancel');
    expect(mocks.cancelClaimant).toHaveBeenCalledOnce();
  });
  it('cancels OAuth on Escape/back and retains the originating login method', async () => {
    mocks.controller.authState = 'waiting'; mocks.controller.connectProvider = { id: 'github' };
    await act(async () => root.render(<Host />));
    await action('back');
    expect(mocks.controller.handleOAuthCancel).toHaveBeenCalledOnce();
    expect(mocks.controller.handleBackToWelcome).not.toHaveBeenCalled();
  });
  it.each([
    ['google', 'waiting'], ['github', 'waiting'], ['google', 'error'], ['github', 'error'],
  ])('restores keyboard focus to %s after cancelling %s', async (provider, phase) => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    mocks.controller.authState = phase;
    mocks.controller.connectProvider = { id: provider };
    mocks.controller.handleOAuthCancel.mockImplementation(() => {
      mocks.controller.authState = 'idle';
      mocks.controller.connectProvider = null;
    });
    await act(async () => root.render(<Host renderSurface />));
    const cancel = container.querySelector<HTMLButtonElement>(`[data-auth-focus="cancel.${provider}"]`)!;
    if (phase === 'waiting') expect(document.activeElement).toBe(cancel);
    else cancel.focus();
    await act(async () => cancel.click());
    await act(async () => root.render(<Host renderSurface />));
    expect(container.querySelector(`[data-auth-focus="cancel.${provider}"]`)).toBeNull();
    expect(document.activeElement).toBe(container.querySelector(`[data-auth-focus="provider.${provider}"]`));
    expect(mocks.controller.handleOAuthCancel).toHaveBeenCalledOnce();
    expect(mocks.controller.handleBackToWelcome).not.toHaveBeenCalled();
  });
});
