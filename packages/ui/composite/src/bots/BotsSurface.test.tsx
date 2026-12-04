import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { BotsSurface } from './BotsSurface';
import type { BotsModel } from './bots.types';

let root: Root, container: HTMLDivElement;
const bot = { botPtid: 'build', name: 'Build', publishingId: 'program/build', state: 2, rateLimitPerMinute: 60 };
const initial: BotsModel = { bots: [], loading: true, error: null, busyPtid: null, createOpen: false,
  name: '', avatarName: '', creating: false, credential: null, rotatingBot: null, bindingBot: null,
  agents: [], draftAgentId: '', draftEnabled: true, bindingSaving: false };
const onAction = vi.fn();
function render(model: BotsModel) {
  act(() => root.render(<UIProvider><BotsSurface model={model} locale="en"
    intents={{ onAction, onName: vi.fn(), onAgentId: vi.fn(), onBindingEnabled: vi.fn() }} /></UIProvider>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  vi.clearAllMocks();
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe('Bots shared presentation', () => {
  it('starts a create dialog in its name field instead of the avatar file input', () => {
    render({ ...initial, loading: false, createOpen: true });
    expect(document.activeElement).toBe(document.querySelector('[data-bot-name]'));
    expect(document.activeElement?.closest('.pt-avatar-edit')).toBeNull();
  });
  it('renders initial pending without empty-table headers or a false empty result', () => {
    render(initial);
    expect(container.querySelector('[data-bots-state=loading]')).not.toBeNull();
    expect(container.querySelector('[data-bots-state=empty]')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
    expect(container.textContent).not.toContain('No items');
    expect(container.querySelector('[data-action-id=bots-refresh]')).toBeNull();
  });
  it('distinguishes failed acquisition from successful empty and exposes only a read retry', () => {
    render({ ...initial, loading: false, error: 'Offline' });
    expect(container.querySelector('[data-bots-state=error]')).not.toBeNull();
    act(() => (container.querySelector('[data-action-id=bots-load-retry]') as HTMLButtonElement).click());
    expect(onAction).toHaveBeenCalledWith('retry');
    render({ ...initial, loading: false });
    expect(container.querySelector('[data-bots-state=empty]')).not.toBeNull();
    expect(container.querySelector('[data-action-id=bots-load-retry]')).toBeNull();
  });
  it('keeps the same row DOM during acquisition and acquisition failure', () => {
    render({ ...initial, loading: false, bots: [bot] });
    const row = container.querySelector('[data-bot=build]');
    render({ ...initial, loading: true, bots: [bot] });
    expect(container.querySelector('[data-bot=build]')).toBe(row);
    expect(container.querySelector('[data-bots-state=loading]')).toBeNull();
    render({ ...initial, loading: false, bots: [bot], error: 'Read failed' });
    expect(container.querySelector('[data-bot=build]')).toBe(row);
    expect(container.querySelector('[role=alert]')?.textContent).toContain('Read failed');
  });
  it('retains revoked identity but renders no management actions', () => {
    render({ ...initial, loading: false, bots: [{ ...bot, state: 4 }] });
    expect(container.querySelector('[data-bot=build]')?.textContent).toContain('Revoked');
    expect(container.querySelector('[data-action-id=bot-manage-build]')).toBeNull();
    expect(container.querySelector('[data-action-id=bot-avatar-build]')).toBeNull();
    expect(container.querySelector('.ptc-bots-actions')?.childElementCount).toBe(0);
  });
  it('masks every secret representation while keeping explicit reveal/copy available', () => {
    render({ ...initial, loading: false, credential: { secret: 'pt-test-only:sensitive-issued-value', ingressUrl: '/message-ingress/fixed' } });
    expect(document.querySelector('[data-bot-cred-secret]')?.getAttribute('type')).toBe('password');
    expect(document.querySelector('[data-bot-cred-curl]')?.textContent).toContain('$BOT_SECRET');
    expect(document.querySelector('[data-bot-cred-curl]')?.textContent).not.toContain('pt-test-only:sensitive-issued-value');
    act(() => (document.querySelector('[data-action-id=bot-secret-reveal]') as HTMLButtonElement).click());
    expect(document.querySelector('[data-bot-cred-secret]')?.getAttribute('type')).toBe('text');
    render({ ...initial, loading: false, credential: null });
    render({ ...initial, loading: false, credential: { secret: 'pt-test-only:next', rotated: true } });
    expect(document.querySelector('[data-bot-cred-secret]')?.getAttribute('type')).toBe('password');
    expect(document.querySelector('[data-bot-cred-ingress]')).toBeNull();
  });
  it('shows Agent catalog error separately and preserves binding draft/context', () => {
    render({ ...initial, loading: false, bindingBot: bot, draftAgentId: 'helper', agentsError: 'Catalog offline' });
    expect(document.querySelector('[data-action-id=bots-agents-retry]')).not.toBeNull();
    expect(document.querySelector('[data-action-id=bots-bind-save]')?.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('[role=alert]')?.textContent).toContain('Catalog offline');
  });
  it('closes an outgoing-scope revoke dialog and ignores its completion after a new confirmation opens', async () => {
    let finish!: () => void;
    const pending = new Promise<void>(done => { finish = done; });
    const click = (selector: string) => act(() => (document.querySelector(selector) as HTMLButtonElement).click());
    render({ ...initial, scopeKey: 1, loading: false, bots: [bot] });
    click('[data-action-id=bot-manage-build]');
    click('[data-action-id=bot-revoke-trigger-build]');
    onAction.mockReturnValueOnce(pending);
    click('[data-action-id=bots-revoke-confirm]');
    render({ ...initial, scopeKey: 2, loading: false, bots: [] });
    expect(document.querySelector('[data-action-id=bots-revoke-confirm]')).toBeNull();
    render({ ...initial, scopeKey: 2, loading: false, bots: [{ ...bot, botPtid: 'next', name: 'Next' }] });
    click('[data-action-id=bot-manage-next]');
    click('[data-action-id=bot-revoke-trigger-next]');
    await act(async () => { finish(); });
    expect(document.querySelector('[data-action-id=bots-revoke-confirm]')).not.toBeNull();
    expect(document.querySelector('.pt-dialog-body')?.textContent).toContain('Next');
  });
});
