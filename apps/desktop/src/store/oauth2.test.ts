import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadConnections: vi.fn(),
  loadProviders: vi.fn(),
  openExternalUrl: vi.fn(),
  pollLoopback: vi.fn(),
  resumeLoopback: vi.fn(),
  cancelLoopback: vi.fn(),
  startLoopback: vi.fn(),
}));

vi.mock('../services/desktop_api', async (importOriginal) => ({
  AuthCommandException: (await importOriginal<typeof import('../services/desktop_api')>()).AuthCommandException,
  api: {
    oauth2ListConnections: mocks.loadConnections,
    oauth2ListProviders: mocks.loadProviders,
    openExternalUrl: mocks.openExternalUrl,
    oauth2PollLoopback: mocks.pollLoopback,
    oauth2ResumeLoopback: mocks.resumeLoopback,
    oauth2CancelLoopback: mocks.cancelLoopback,
    oauth2StartLoopback: mocks.startLoopback,
  },
}));

vi.mock('../kernel/events', () => ({
  EVENT: { OAUTH_CONNECTIONS_CHANGED: 'oauth-connections-changed' },
  eventBus: { publish: vi.fn() },
}));

const { useOAuth2Store } = await import('./oauth2');

describe('OAuth loopback lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.loadConnections.mockResolvedValue([]);
    mocks.loadProviders.mockResolvedValue([]);
    mocks.openExternalUrl.mockResolvedValue(undefined);
    useOAuth2Store.setState({
      providers: [],
      connections: [],
      loading: false,
      error: null,
      completedLoopbackSessionId: null,
      pendingLoopbackSessionId: null,
      pendingLoopbackExpiresAt: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses the native expiry and cancels the loopback before reporting timeout', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-timeout',
      expires_in_ms: 50,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'cancelled' });

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login');
    const rejection = expect(result).rejects.toThrow('oauth authorization timeout');
    await vi.advanceTimersByTimeAsync(50);

    await rejection;
    expect(mocks.cancelLoopback).toHaveBeenCalledWith('lp-timeout');
  });

  it('accepts completion when activation wins the timeout cancellation race', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-completed',
      expires_in_ms: 50,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'completed' });

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login');
    await vi.advanceTimersByTimeAsync(50);

    await expect(result).resolves.toBeNull();
    expect(useOAuth2Store.getState().completedLoopbackSessionId).toBe(
      'lp-completed',
    );
  });

  it('cancels the native loopback when the authorization signal is aborted', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-aborted',
      expires_in_ms: 5_000,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'cancelled' });
    const controller = new AbortController();
    const onBrowserOpened = vi.fn();

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login', {
        signal: controller.signal,
        onBrowserOpened,
      });
    const rejection = expect(result).rejects.toMatchObject({
      name: 'AbortError',
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(onBrowserOpened).toHaveBeenCalledOnce();
    controller.abort();

    await rejection;
    expect(mocks.cancelLoopback).toHaveBeenCalledOnce();
    expect(mocks.cancelLoopback).toHaveBeenCalledWith('lp-aborted');
  });

  it('accepts completion when activation wins the abort cancellation race', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-abort-completed',
      expires_in_ms: 5_000,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'completed' });
    const controller = new AbortController();

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login', {
        signal: controller.signal,
      });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();

    await expect(result).resolves.toBeNull();
    expect(useOAuth2Store.getState().completedLoopbackSessionId).toBe(
      'lp-abort-completed',
    );
  });

  it('accepts completion when cancellation races with opening the browser', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-opening-completed',
      expires_in_ms: 5_000,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'completed' });
    const controller = new AbortController();
    const openAuthorizationUrl = vi.fn(() => new Promise<void>(() => {}));

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login', {
        signal: controller.signal,
        openAuthorizationUrl,
      });
    await vi.advanceTimersByTimeAsync(0);
    expect(openAuthorizationUrl).toHaveBeenCalledOnce();

    controller.abort();

    await expect(result).resolves.toBeNull();
    expect(mocks.cancelLoopback).toHaveBeenCalledWith('lp-opening-completed');
    expect(useOAuth2Store.getState().completedLoopbackSessionId).toBe(
      'lp-opening-completed',
    );
  });

  it('times out and cancels while the browser open request is still pending', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-opening-timeout',
      expires_in_ms: 50,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'cancelled' });
    const openAuthorizationUrl = vi.fn(() => new Promise<void>(() => {}));

    const result = useOAuth2Store
      .getState()
      .startAuth('github', undefined, 'account_login', {
        openAuthorizationUrl,
      });
    const rejection = expect(result).rejects.toThrow('oauth authorization timeout');
    await vi.advanceTimersByTimeAsync(50);

    await rejection;
    expect(mocks.cancelLoopback).toHaveBeenCalledWith('lp-opening-timeout');
  });

  it('polls an acknowledgement-pending resumed login to completion', async () => {
    useOAuth2Store.setState({
      pendingLoopbackSessionId: 'lp-resume',
      pendingLoopbackExpiresAt: Date.now() + 5_000,
    });
    mocks.resumeLoopback.mockResolvedValue({
      status: 'acknowledgement_pending',
    });
    mocks.pollLoopback.mockResolvedValue({
      completed: true,
      status: 'completed',
    });

    const result = useOAuth2Store.getState().completeAccountLogin();
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(result).resolves.toBeNull();
    expect(useOAuth2Store.getState().completedLoopbackSessionId).toBe(
      'lp-resume',
    );
    expect(useOAuth2Store.getState().pendingLoopbackSessionId).toBeNull();
  });

  it('reports an activation that wins explicit cancellation', async () => {
    useOAuth2Store.setState({
      pendingLoopbackSessionId: 'lp-cancel-race',
      pendingLoopbackExpiresAt: Date.now() + 5_000,
    });
    mocks.cancelLoopback.mockResolvedValue({ status: 'completed' });

    await expect(
      useOAuth2Store.getState().cancelAccountLogin(),
    ).resolves.toBe('completed');
    expect(useOAuth2Store.getState().completedLoopbackSessionId).toBe(
      'lp-cancel-race',
    );
    expect(useOAuth2Store.getState().pendingLoopbackSessionId).toBeNull();
  });

  it('preserves the Station conflict code from an asynchronous OAuth callback', async () => {
    mocks.startLoopback.mockResolvedValue({
      auth_url: 'https://oauth.test/start',
      session_id: 'lp-email-conflict',
      expires_in_ms: 5_000,
    });
    const failure = {
      code: 'CONFLICT',
      message: 'oauth email is already used by another actor',
      details: { error_code: 10006 },
    };
    mocks.pollLoopback.mockResolvedValue({
      completed: true, status: 'failed', error: failure.message, failure,
    });
    const result = useOAuth2Store.getState().startAuth('google', undefined, 'account_login');
    const rejected = expect(result).rejects.toMatchObject({
      name: 'AuthCommandException', ...failure,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await rejected;
    expect(mocks.cancelLoopback).not.toHaveBeenCalled();
  });
});
