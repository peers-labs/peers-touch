// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { UIProvider, createFeedbackChannel } from '@peers-touch/ui';
import { authTranslate, type AuthSurfaceModel } from '@peers-touch/ui-composite/auth';
import { AppFeedbackContext } from '../../hooks/useAppFeedback';
import { LoginPage } from './LoginPage';
import { useLoginSurface } from './useLoginSurface';

vi.mock('./useLoginSurface', () => ({ useLoginSurface: vi.fn() }));

const fixturePassword = 'ui-test-password';

describe('LoginPage window feedback integration', () => {
  it.each([
    ['formError', 'process'],
    ['providersUnavailable', 'function'],
  ] as const)('presents %s through the existing window host and preserves drafts on dismiss', (key, category) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container), channel = createFeedbackChannel();
    const model: AuthSurfaceModel = {
      view: 'signin', signinMode: 'email', language: 'zh', firstStation: false,
      reauth: false, accounts: [], stations: [], pending: false, oauth: { phase: 'idle' },
      drafts: { email: 'retained@example.com', password: fixturePassword, name: '', address: '', pin: '', confirmPin: '', inviteCode: '' },
      notice: { key, tone: 'error', detail: 'Request rejected' },
      capabilities: { register: false, reset: false, approval: false },
    };
    const onField = vi.fn(), onAction = vi.fn();
    vi.mocked(useLoginSurface).mockReturnValue({
      model, t: authTranslate('zh'),
      intents: { onField, onAction, onAccount: vi.fn(), onStation: vi.fn(), onProvider: vi.fn() },
    });
    try {
      act(() => root.render(<UIProvider feedback={channel}>
        <AppFeedbackContext.Provider value={channel}>
          <LoginPage onComplete={vi.fn()} onLoginWithOAuthBridge={vi.fn()}
            onFreshPasswordAuthenticated={vi.fn()} onSwitchAccount={vi.fn()} onUnlockWithPin={vi.fn()} embedded />
        </AppFeedbackContext.Provider>
      </UIProvider>));
      expect(container.querySelectorAll('.pt-toast-host[data-category="process"]')).toHaveLength(1);
      expect(container.querySelectorAll('.pt-toast-host[data-category="function"]')).toHaveLength(1);
      expect(container.querySelector(`.pt-toast-host[data-category="${category}"] [role="alert"]`)?.textContent).toContain('Request rejected');
      act(() => container.querySelector<HTMLButtonElement>('[data-action-id="toast.auth.surface.notice.dismiss"]')!.click());
      expect(container.querySelector('.pt-toast')).toBeNull();
      expect(container.querySelector<HTMLInputElement>('#auth-email')?.value).toBe('retained@example.com');
      expect(onField).not.toHaveBeenCalled();
      expect(onAction).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
