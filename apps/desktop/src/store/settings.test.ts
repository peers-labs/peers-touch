import { beforeEach, describe, expect, it, vi } from 'vitest';

const personalization = vi.hoisted(() => ({
  readPersonalization: vi.fn(),
  writePersonalization: vi.fn(),
  capturePersonalizationScope: () => null,
  isPersonalizationScopeCurrent: () => true,
}));

const api = vi.hoisted(() => ({
  chatScreenshotShortcutRegister: vi.fn(),
  listAgents: vi.fn(),
  accountGetActive: vi.fn(),
}));

vi.mock('../runtimes/personalization', () => ({
  PERSONALIZATION_CHAT_SHORTCUT_KEY: 'settings.chat.screenshotShortcut',
  PERSONALIZATION_SHOW_USABLE_PROVIDERS_KEY: 'settings.providers.showUsableOnly',
  readPersonalization: personalization.readPersonalization,
  writePersonalization: personalization.writePersonalization,
  capturePersonalizationScope: personalization.capturePersonalizationScope,
  isPersonalizationScopeCurrent: personalization.isPersonalizationScopeCurrent,
}));

vi.mock('./session', () => ({
  useSessionStore: { getState: () => ({ sessionEpoch: 0 }) },
}));
vi.mock('../services/desktop_api', () => ({ api }));
vi.mock('../services/tool-service', () => ({
  toolService: { list: vi.fn() },
}));

import { useSettingsStore } from './settings';

describe('Agent catalog request ownership', () => {
  const pending = <T,>() => {
    let resolve!: (value: T) => void, reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  beforeEach(() => {
    vi.clearAllMocks();
    api.chatScreenshotShortcutRegister.mockResolvedValue({ ok: true });
    useSettingsStore.getState().resetPersonalization();
  });
  it('shares one pending read between the runtime and reopened binding dialogs', async () => {
    const request = pending<never[]>();
    api.listAgents.mockReturnValue(request.promise);
    const first = useSettingsStore.getState().loadAgents();
    const second = useSettingsStore.getState().loadAgents();
    expect(api.listAgents).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState().loading).toBe(true);
    request.resolve([]);
    expect(await first).toEqual({ status: 'loaded' });
    expect(await second).toEqual({ status: 'loaded' });
    expect(useSettingsStore.getState().loading).toBe(false);
  });
  it('returns the catalog acquisition outcome independently of unrelated settings errors', async () => {
    const request = pending<never[]>();
    api.listAgents.mockReturnValue(request.promise);
    const load = useSettingsStore.getState().loadAgents();
    useSettingsStore.setState({ error: 'Other settings operation failed' });
    request.resolve([]);
    expect(await load).toEqual({ status: 'loaded' });
    api.listAgents.mockRejectedValueOnce(new Error('Catalog offline'));
    expect(await useSettingsStore.getState().loadAgents()).toEqual({ status: 'failed', error: 'Catalog offline' });
    api.listAgents.mockResolvedValueOnce([]);
    expect(await useSettingsStore.getState().loadAgents()).toEqual({ status: 'loaded' });
  });
  it('lets a new scope load without accepting an outgoing-scope completion', async () => {
    const old = pending<never[]>(), next = pending<never[]>();
    api.listAgents.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
    const before = useSettingsStore.getState().loadAgents();
    useSettingsStore.getState().resetPersonalization();
    const after = useSettingsStore.getState().loadAgents();
    next.resolve([]);
    expect(await after).toEqual({ status: 'loaded' });
    old.reject(new Error('Old scope failed'));
    expect(await before).toEqual({ status: 'superseded' });
    expect(useSettingsStore.getState().error).toBeNull();
    expect(useSettingsStore.getState().loading).toBe(false);
  });
});

describe('provider display preference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    personalization.writePersonalization.mockResolvedValue(true);
    useSettingsStore.setState({
      showUsableProvidersOnly: true,
      chatScreenshotShortcut: 'Mod+Shift+A',
      error: null,
    });
  });

  it('loads the actor-scoped preference', async () => {
    personalization.readPersonalization.mockResolvedValue(false);

    await useSettingsStore.getState().loadProviderPreferences();

    expect(personalization.readPersonalization).toHaveBeenCalledWith(
      'settings.providers.showUsableOnly',
      null,
    );
    expect(useSettingsStore.getState().showUsableProvidersOnly).toBe(false);
  });

  it('defaults to usable-only when the actor has no stored value', async () => {
    personalization.readPersonalization.mockResolvedValue(null);

    await useSettingsStore.getState().loadProviderPreferences();

    expect(useSettingsStore.getState().showUsableProvidersOnly).toBe(true);
  });

  it('persists the selected preference to the actor scope', async () => {
    await useSettingsStore.getState().setShowUsableOnly(false);

    expect(personalization.writePersonalization).toHaveBeenCalledWith(
      'settings.providers.showUsableOnly',
      false,
      null,
    );
    expect(useSettingsStore.getState().showUsableProvidersOnly).toBe(false);
  });
});

describe('chat screenshot shortcut preference', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSettingsStore.setState({
      showUsableProvidersOnly: true,
      chatScreenshotShortcut: 'Mod+Shift+A',
      error: null,
    });
    personalization.writePersonalization.mockResolvedValue(true);
    api.chatScreenshotShortcutRegister.mockResolvedValue({ ok: true });
  });

  it('registers the stored actor shortcut on load', async () => {
    personalization.readPersonalization.mockResolvedValue('Mod+Shift+S');

    await useSettingsStore.getState().loadChatPreferences();

    expect(personalization.readPersonalization).toHaveBeenCalledWith(
      'settings.chat.screenshotShortcut',
      null,
    );
    expect(useSettingsStore.getState().chatScreenshotShortcut).toBe('Mod+Shift+S');
    expect(api.chatScreenshotShortcutRegister).toHaveBeenCalledWith({
      shortcut: 'Mod+Shift+S',
    });
  });

  it('resets to identity-independent defaults', async () => {
    useSettingsStore.setState({
      chatScreenshotShortcut: 'Mod+Shift+S',
      showUsableProvidersOnly: false,
    });

    useSettingsStore.getState().resetPersonalization();
    await vi.waitFor(() => expect(api.chatScreenshotShortcutRegister).toHaveBeenCalled());

    const state = useSettingsStore.getState();
    expect(state.chatScreenshotShortcut).toBe('Mod+Shift+A');
    expect(state.showUsableProvidersOnly).toBe(true);
    expect(api.chatScreenshotShortcutRegister).toHaveBeenCalledWith({
      shortcut: 'Mod+Shift+A',
    });
  });

  it('discards a delayed preference read after reset, including its native effect', async () => {
    let resolve!: (value: unknown) => void;
    personalization.readPersonalization.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = useSettingsStore.getState().loadChatPreferences();
    useSettingsStore.getState().resetPersonalization();
    resolve('Mod+Shift+S');
    await pending;
    expect(useSettingsStore.getState().chatScreenshotShortcut).toBe('Mod+Shift+A');
    await vi.waitFor(() => expect(api.chatScreenshotShortcutRegister).toHaveBeenLastCalledWith({ shortcut: 'Mod+Shift+A' }));
  });

  it('discards delayed Station projection errors after reset', async () => {
    let reject!: (value: unknown) => void;
    api.listAgents.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const pending = useSettingsStore.getState().loadAgents();
    useSettingsStore.getState().resetPersonalization();
    reject(new Error('actor A unavailable'));
    await pending;
    expect(useSettingsStore.getState()).toMatchObject({ agents: [], loading: false, error: null });
  });

  it('preserves a newer user choice when an older load finishes', async () => {
    let resolve!: (value: unknown) => void;
    personalization.readPersonalization.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = useSettingsStore.getState().loadProviderPreferences();
    await useSettingsStore.getState().setShowUsableOnly(false);
    resolve(true);
    await pending;
    expect(useSettingsStore.getState().showUsableProvidersOnly).toBe(false);
  });

  it('rejects the retired string boolean format', async () => {
    personalization.readPersonalization.mockResolvedValueOnce('false');
    await useSettingsStore.getState().loadProviderPreferences();
    expect(useSettingsStore.getState().showUsableProvidersOnly).toBe(true);
    expect(useSettingsStore.getState().error).toBe('Invalid Provider display preference');
  });
});
