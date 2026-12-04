import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { LarkBindingSurface } from './LarkBindingSurface';
import type { LarkBindingModel, LarkBindingPhase } from './lark-binding.types';

let root: Root;
let container: HTMLDivElement;
const initial: LarkBindingModel = {
  open: true, mode: 'existing', phase: 'form', entry: 'direct',
  draft: { name: '', platform: 'feishu', appId: '', appSecret: '', authentication: 'app_secret' },
};
const onAction = vi.fn();
const intents = { onAction, onField: vi.fn(), onMode: vi.fn() };
function render(model: LarkBindingModel) {
  act(() => root.render(<UIProvider><LarkBindingSurface model={model} intents={intents} locale="zh" /></UIProvider>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
describe('Lark binding authentication and recovery', () => {
  it('starts with account login and waits for explicit app selection', () => {
    render({ ...initial, entry: 'account' });
    expect(document.querySelector('input[aria-label="App ID"]')).toBeNull();
    expect(document.querySelector('[data-action-id="lark-binding.begin"]')).not.toBeNull();
    render({ ...initial, entry: 'account', phase: 'account_ready',
      account: { name: 'Test account', tenantName: 'Test tenant' },
      applications: [{ appId: 'cli_app', name: 'App' }], draft: { ...initial.draft, appId: 'cli_app' } });
    expect(document.querySelector('input[aria-label="App Secret"]')).toBeNull();
    expect(document.querySelector('[data-action-id="lark-binding.continue"]')?.getAttribute('aria-disabled')).not.toBe('true');
    expect(document.querySelector('.ptc-lark-binding-account')?.textContent).toContain('Test tenant');
  });
  it('requires the selected credentials and keeps confirmation behind validation', () => {
    render(initial);
    const check = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('检查应用'));
    expect(check?.getAttribute('aria-disabled')).toBe('true');
    act(() => check?.click());
    expect(onAction).not.toHaveBeenCalled();
    render({ ...initial, draft: { ...initial.draft, appId: 'cli_app', appSecret: 'private' } });
    expect(document.querySelector('[data-action-id="lark-binding.connect"]')).toBeNull();
    expect(document.querySelector<HTMLInputElement>('input[aria-label="App Secret"]')?.type).toBe('password');
  });
  it('does not request a secret or a token for Client Assertion', () => {
    render({ ...initial, draft: { ...initial.draft, appId: 'cli_app', authentication: 'client_assertion' } });
    expect(document.querySelector('input[aria-label="App Secret"]')).toBeNull();
    expect(document.querySelectorAll('.ptc-lark-binding input')).toHaveLength(1);
    expect(document.querySelector('.ptc-lark-binding-service')?.textContent).toContain('需要配置服务身份');
    expect(document.querySelector('.ptc-lark-binding-actions')?.textContent).not.toContain('连接应用');
  });
  it('keeps the login form and reopens its QR without starting or cancelling another job', () => {
    render({ ...initial, entry: 'account', phase: 'wait_scan', qrValue: 'peers-touch://preview' });
    expect(document.querySelector('.ptc-lark-binding-qr svg[role="img"]')).not.toBeNull();
    expect(document.querySelector('.ptc-lark-binding [role="combobox"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(document.querySelector('.ptc-lark-binding-stage')).toBeNull();
    expect(document.querySelector('.ptc-lark-binding-actions')?.textContent).not.toContain('连接应用');
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector('.ptc-lark-binding-qr')).toBeNull();
    expect(document.querySelector('.ptc-lark-binding-dialog')).not.toBeNull();
    const reopen = document.querySelector<HTMLButtonElement>('[data-action-id="lark-binding.show-qr"]');
    act(() => reopen?.click());
    expect(document.querySelector('.ptc-lark-binding-qr svg[role="img"]')).not.toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });
  it('uses the same popover for phone confirmation and removes it when the account is ready', () => {
    render({ ...initial, entry: 'account', phase: 'wait_scan', qrValue: 'peers-touch://preview' });
    render({ ...initial, entry: 'account', phase: 'phone_confirm', qrValue: 'peers-touch://preview' });
    expect(document.querySelector('.ptc-lark-binding-qr svg[role="img"]')).toBeNull();
    expect(document.querySelector('.ptc-lark-binding-qr')?.textContent).toContain('请在手机上确认登录');
    render({ ...initial, entry: 'account', phase: 'account_ready' });
    expect(document.querySelector('.ptc-lark-binding-qr')).toBeNull();
  });
  it('starts login only from its anchored action and closes loading on a start error', () => {
    render({ ...initial, entry: 'account' });
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="lark-binding.begin"]')?.click());
    expect(onAction).toHaveBeenCalledExactlyOnceWith('begin');
    expect(document.querySelector('.ptc-lark-binding-qr')).not.toBeNull();
    render({ ...initial, entry: 'account', error: 'Login unavailable' });
    expect(document.querySelector('.ptc-lark-binding-qr')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Login unavailable');
  });
  it.each<LarkBindingPhase>(['provisioning', 'wait_admin', 'wait_identity', 'reauth_required', 'failed', 'expired', 'cancelled'])(
    'retains app identity and hides the old QR in %s', phase => {
      render({ ...initial, phase, qrValue: 'peers-touch://preview',
        appIdentity: { name: 'Existing app', appId: 'cli_retained' } });
      expect(document.querySelector('.ptc-lark-binding-qr')).toBeNull();
      expect(document.querySelector('.ptc-lark-binding-identity')?.textContent).toContain('cli_retained');
      expect(document.querySelector('.ptc-lark-binding-actions')?.textContent).not.toContain('连接应用');
    },
  );
  it('offers confirmation only after a ready result', () => {
    render({ ...initial, phase: 'ready' });
    const connect = [...document.querySelectorAll('button')].find(b => b.textContent === '连接应用');
    expect(connect?.disabled).toBe(false);
    act(() => connect?.click());
    expect(onAction).toHaveBeenCalledWith('connect');
  });
  it('offers an explicit retry after administrator approval', () => {
    render({ ...initial, phase: 'wait_admin' });
    const retry = document.querySelector<HTMLButtonElement>('[data-action-id="lark-binding.retry"]');
    expect(retry).not.toBeNull();
    act(() => retry?.click());
    expect(onAction).toHaveBeenCalledWith('retry');
  });
  it('uses the same checked form for replacement without creating another app', () => {
    render({ ...initial, purpose: 'replace', draft: { ...initial.draft, appId: 'cli_existing',
      authentication: 'client_assertion' }, validation: { valid: true, detail: 'checked' } });
    expect(document.querySelector('[data-action-id="segment.managed"]')).toBeNull();
    expect(document.querySelector('[data-action-id="lark-binding.begin"]')).toBeNull();
    const save = document.querySelector<HTMLButtonElement>('[data-action-id="lark-binding.connect"]');
    expect(save?.textContent).toBe('保存更换');
    act(() => save?.click());
    expect(onAction).toHaveBeenCalledWith('connect');
  });
});
