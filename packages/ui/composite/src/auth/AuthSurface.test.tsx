import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackHost, UIProvider, createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';
import { AuthSurface } from './AuthSurface';
import { authTranslate } from './authCopy';
import type { AuthSurfaceModel } from './auth.types';

let root: Root, container: HTMLDivElement, feedback: FeedbackChannel;
const onAction = vi.fn(), onProvider = vi.fn();
const intents = { onAction, onProvider, onField: vi.fn(), onAccount: vi.fn(), onStation: vi.fn() };
const fixturePassword = 'ui-test-password';
const initial: AuthSurfaceModel = {
  view: 'signin', signinMode: 'email', language: 'zh', firstStation: false,
  reauth: false, accounts: [], stations: [], pending: false, oauth: { phase: 'idle' },
  drafts: { email: 'person@example.com', password: fixturePassword, address: '', pin: '', confirmPin: '', name: '', inviteCode: '' },
  capabilities: { register: false, reset: false, approval: false },
};
function render(model: AuthSurfaceModel) {
  act(() => root.render(<UIProvider>
    <AuthSurface model={model} intents={intents} t={authTranslate(model.language)}
      brand={{ name: 'Peers', logoSrc: '/peers.png' }} feedback={feedback} />
    <FeedbackHost channel={feedback} />
  </UIProvider>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  feedback = createFeedbackChannel();
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Auth recovery and capability presentation', () => {
  it('keeps a dismissed request error hidden across rerenders and language changes', () => {
    const failed = { ...initial, notice: { key: 'formError', tone: 'error' as const } };
    render(failed);
    expect(document.querySelector('.pt-toast-host[data-category="process"] [role="alert"]')).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="toast.auth.surface.notice.dismiss"]')?.click());
    render({ ...failed, drafts: { ...failed.drafts, email: 'updated@example.com' } });
    render({ ...failed, language: 'en' });
    expect(document.querySelector('.pt-toast')).toBeNull();
    expect(feedback.notices.getSnapshot()).toHaveLength(0);
    render(initial);
    render(failed);
    expect(document.querySelector('.pt-toast')).not.toBeNull();
  });

  it('keeps format validation on the field without a global notification', () => {
    render({ ...initial, notice: { key: 'emailInvalid', tone: 'error' } });
    const input = document.querySelector<HTMLInputElement>('#auth-email');
    expect(input?.getAttribute('aria-invalid')).toBe('true');
    expect(input?.getAttribute('aria-describedby')).toBe('auth-email-error');
    expect(document.querySelector('#auth-email-error')?.textContent).toBe('请输入完整的邮箱地址。');
    expect(document.querySelector('.pt-toast')).toBeNull();
    expect(input?.value).toBe('person@example.com');
  });

  it('offers one service reload and keeps provider login distinct from that recovery', () => {
    render({ ...initial, signinMode: 'quick', providerLoad: { pending: false, error: 'Unavailable' },
      unavailableProviders: ['google', 'github'], notice: { key: 'providersUnavailable', tone: 'error' } });
    expect(document.querySelector('.pt-toast-host[data-category="function"] [role="alert"]')).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="auth.provider.github"]')?.click());
    expect(onProvider).not.toHaveBeenCalled();
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="auth.retry-providers"]')?.click());
    expect(onAction).toHaveBeenCalledExactlyOnceWith('retry-providers');
  });

  it('does not switch an expired provider account to an unrelated sign-in method', () => {
    render({ ...initial, signinMode: 'quick', reauth: true,
      account: { id: 'saved', name: 'Saved', handle: 'saved@github', hasPin: true, provider: 'github', expired: true } });
    const emailTab = [...document.querySelectorAll<HTMLButtonElement>('.ptc-auth-body button')].find(b => b.textContent === '邮箱登录');
    act(() => emailTab?.click());
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="auth.provider.google"]')?.click());
    expect(onAction).not.toHaveBeenCalled();
    expect(onProvider).not.toHaveBeenCalled();
    act(() => document.querySelector<HTMLButtonElement>('[data-action-id="auth.provider.github"]')?.click());
    expect(onProvider).toHaveBeenCalledExactlyOnceWith('github');
  });

  it('explains unsupported password recovery without displaying a fake registration flow', () => {
    render(initial);
    expect(document.querySelector('[data-action-id="auth.register"]')).toBeNull();
    expect(document.querySelector('#auth-password-description')?.textContent).toContain('请联系 Station 管理者重置');
    expect(document.querySelector('[data-action-id="auth.password-help"]')).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLInputElement>('#auth-email')?.value).toBe('person@example.com');
  });
});
