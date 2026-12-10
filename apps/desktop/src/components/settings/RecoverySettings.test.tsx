// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { RecoverySettings } from './RecoverySettings';
import { messagingRecoveryService } from '../../services/messaging-recovery-service';
import { useMessagingRecoveryStore } from '../../store/messagingRecovery';
import { useSessionStore } from '../../store/session';
import { feedbackChannel } from '../../ui/feedback';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'zh-CN' } }) }));
vi.mock('../../ui/feedback', async importOriginal => ({
  ...await importOriginal<typeof import('../../ui/feedback')>(), notifySuccess: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(), invoke: vi.fn(),
}));
const words = Array.from({ length: 24 }, (_, i) => `fixture${i}`);
const revision = { backupId: 'reserved', revision: 'reserved', formatVersion: 1, createdAtUnixMs: 1, blobSizeBytes: 1 };
let root: Root, container: HTMLDivElement;
const render = () => act(() => root.render(<UIProvider feedback={feedbackChannel}><RecoverySettings /></UIProvider>));
const click = (selector: string) => act(() => container.querySelector<HTMLButtonElement>(selector)!.click());
const settle = () => act(async () => { await Promise.resolve(); });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  useSessionStore.setState({ authenticated: true, sessionEpoch: 1,
    currentUser: { actorPtid: 'ptid:peer:fixture', name: 'Fixture', email: 'fixture@example.test', loginMethod: 'password' } });
  useMessagingRecoveryStore.getState().reset();
  useMessagingRecoveryStore.setState({ statusKnown: true, identity: {
    ready: true, ptid: 'ptid:peer:fixture', deviceId: 'device', fingerprint: 'fingerprint',
  } });
  vi.spyOn(messagingRecoveryService, 'generatePhrase').mockResolvedValue({ words, wordCount: 24 });
  vi.spyOn(messagingRecoveryService, 'createRevision').mockResolvedValue({
    backup: revision, recoveryEpoch: 1, recoveryPoolReady: true,
  });
  vi.spyOn(messagingRecoveryService, 'retryRevision').mockResolvedValue({
    backup: revision, recoveryEpoch: 1, recoveryPoolReady: true,
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useMessagingRecoveryStore.getState().reset();
});

describe('Recovery Desktop command admission', () => {
  it('does not upload until the generated phrase is explicitly saved', async () => {
    render();
    click('[data-recovery-generate]');
    await settle();
    click('[data-recovery-backup-create]');
    expect(messagingRecoveryService.createRevision).not.toHaveBeenCalled();
    click('[data-recovery-saved]');
    click('[data-recovery-backup-create]');
    await settle();
    expect(messagingRecoveryService.createRevision).toHaveBeenCalledExactlyOnceWith(words.join(' '));
  });

  it('retries persisted protection without generating or sending a phrase', async () => {
    useMessagingRecoveryStore.setState({ pending: {
      revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true,
    } });
    render();
    expect(container.querySelector('[data-recovery-backup-progress]')).not.toBeNull();
    click('[data-recovery-backup-create]');
    await settle();
    expect(messagingRecoveryService.retryRevision).toHaveBeenCalledExactlyOnceWith('reserved');
    expect(messagingRecoveryService.createRevision).not.toHaveBeenCalled();
    expect(messagingRecoveryService.generatePhrase).not.toHaveBeenCalled();
    expect(container.querySelector('[data-recovery-backup-issue]')).toBeNull();
    expect(container.querySelector('[data-recovery-backup-progress]')).toBeNull();
    expect(useMessagingRecoveryStore.getState().pending).toBeNull();
  });

  it('prevents duplicate generation and discards the response after the Station scope resets', async () => {
    let resolve!: (value: { words: string[]; wordCount: number }) => void;
    vi.mocked(messagingRecoveryService.generatePhrase).mockReturnValueOnce(
      new Promise(accept => { resolve = accept; }),
    );
    render();
    click('[data-recovery-generate]');
    click('[data-recovery-generate]');
    expect(messagingRecoveryService.generatePhrase).toHaveBeenCalledOnce();
    act(() => { useMessagingRecoveryStore.getState().reset(); });
    await act(async () => { resolve({ words, wordCount: 24 }); });
    expect(container.querySelector('[data-recovery-saved]')).toBeNull();
    expect(container.querySelector('[data-recovery-phrase]')).toBeNull();
  });

  it('drops the saved phrase on a new same-actor Session', async () => {
    render();
    click('[data-recovery-generate]');
    await settle();
    expect(container.querySelector('[data-recovery-saved]')).not.toBeNull();
    act(() => useSessionStore.setState({ sessionEpoch: 2 }));
    expect(container.querySelector('[data-recovery-saved]')).toBeNull();
  });

  it('keeps a saved draft actionable during a status read and fences the older read after backup', async () => {
    render();
    click('[data-recovery-generate]');
    await settle();
    click('[data-recovery-saved]');
    let finish!: (value: Awaited<ReturnType<typeof messagingRecoveryService.status>>) => void;
    vi.spyOn(messagingRecoveryService, 'status').mockReturnValueOnce(
      new Promise(resolve => { finish = resolve; }),
    );
    let read!: Promise<void>;
    act(() => { read = useMessagingRecoveryStore.getState().refresh(); });
    const saved = container.querySelector<HTMLInputElement>('[data-recovery-saved]')!;
    expect(saved.checked).toBe(true);
    expect(saved.disabled).toBe(false);
    click('[data-recovery-backup-create]');
    await settle();
    expect(messagingRecoveryService.createRevision).toHaveBeenCalledExactlyOnceWith(words.join(' '));
    await act(async () => {
      finish({ readiness: 'active', identity: null, latest: null, exists: false });
      await read;
    });
    expect(useMessagingRecoveryStore.getState()).toMatchObject({
      exists: true, latest: revision, loading: false,
    });
  });
});
