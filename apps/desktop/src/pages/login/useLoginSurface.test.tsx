// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthSurface } from '@peers-touch/ui-composite/auth';
import { useLoginSurface } from './useLoginSurface';
import type { LoginPageProps } from './useLoginController';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  controller: {} as Record<string, any>,
  api: { stationProbe: vi.fn(), stationAdd: vi.fn(), stationList: vi.fn() },
  cancelClaimant: vi.fn(),
}));
vi.mock('./useLoginController', () => ({ useLoginController: () => mocks.controller }));
vi.mock('../../services/desktop_api', () => ({ api: mocks.api }));
vi.mock('../../services/avatarAssets', () => ({
  avatarAssets: { subscribe: () => () => {}, getSnapshot: () => null, request: () => {} },
  avatarAssetKey: () => '',
}));
vi.mock('../../store/loginApproval', () => ({ isClaimantWaitingStage: (p: any) => p?.state === 1 }));
vi.mock('../../runtimes/loginApprovalRuntime', () => ({ loginApprovalActions: { cancelClaimant: mocks.cancelClaimant } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: 'zh', changeLanguage: vi.fn() }, t: (key: string) => key }),
}));
let root: Root;
let container: HTMLDivElement;
let surface: ReturnType<typeof useLoginSurface>;
const props = {} as LoginPageProps;
function Host({ renderSurface = false }: { renderSurface?: boolean }) {
  surface = useLoginSurface(props);
  return renderSurface ? <AuthSurface {...surface} brand={{ logoSrc: '/app-icon.png', name: 'Peers' }} /> : null;
}
async function action(id: Parameters<typeof surface.intents.onAction>[0]) {
  await act(async () => surface.intents.onAction(id));
}
async function field(name: Parameters<typeof surface.intents.onField>[0], value: string) {
  await act(async () => surface.intents.onField(name, value));
}
beforeEach(async () => {
  vi.clearAllMocks();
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
  it.each(['google', 'github'])('restores keyboard focus to %s after the focused cancel button disappears', async provider => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    mocks.controller.authState = 'waiting';
    mocks.controller.connectProvider = { id: provider };
    mocks.controller.handleOAuthCancel.mockImplementation(() => {
      mocks.controller.authState = 'idle';
      mocks.controller.connectProvider = null;
    });
    await act(async () => root.render(<Host renderSurface />));
    const cancel = container.querySelector<HTMLButtonElement>(`[data-auth-focus="cancel.${provider}"]`)!;
    expect(document.activeElement).toBe(cancel);
    await act(async () => cancel.click());
    await act(async () => root.render(<Host renderSurface />));
    expect(container.querySelector(`[data-auth-focus="cancel.${provider}"]`)).toBeNull();
    expect(document.activeElement).toBe(container.querySelector(`[data-auth-focus="provider.${provider}"]`));
    expect(mocks.controller.handleOAuthCancel).toHaveBeenCalledOnce();
  });
});
