// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecoveryBackupSection, readSettingsBackupCompletion } from './RecoveryBackupSection';
import type { MobileAuthSession } from '../../features/auth/mobileAuthIdentity';
import type { MessagingBackupStatus } from '../../services/mobileCommands';

const native = vi.hoisted(() => ({
  status: vi.fn(),
  submit: vi.fn(),
}));
vi.mock('../../services/mobileCommands', () => ({
  messagingBackupStatus: native.status,
  messagingCreateOrRetryBackup: native.submit,
}));
vi.mock('../../app/mobileI18n', () => ({
  useMobileI18n: () => ({ t: (key: string) => key }),
}));
vi.mock('@peers-touch/ui', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Icon: ({ iconId }: { iconId: string }) => <span data-icon={iconId} />,
  Button: ({ children, onClick, execution, actionId, className }: {
    children: React.ReactNode; onClick: () => void; execution: string; actionId: string; className?: string;
  }) => (
    <button onClick={onClick} disabled={execution === 'pending'} data-action-id={actionId} className={className}>
      {children}
    </button>
  ),
}));

const session: MobileAuthSession = {
  stationPeerId: 'station', stationUrl: 'http://station', actorRef: { ptid: 'actor' },
  sessionId: 'native-session', deviceId: 'device', lifecycleGeneration: 3,
  authenticatedAt: 1,
};
const scope = {
  stationPeerId: session.stationPeerId, actorPtid: session.actorRef.ptid,
  sessionId: session.sessionId, deviceId: session.deviceId,
  lifecycleGeneration: session.lifecycleGeneration,
};
const ready: MessagingBackupStatus = { state: 'ready', revisionId: 'revision-7', recoveryEpoch: 7 };
let root: Root;
let container: HTMLDivElement;
async function mount(value = session) {
  await act(async () => { root.render(<RecoveryBackupSection session={value} />); });
}
async function click() {
  await act(async () => { container.querySelector('button')!.click(); });
}

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  native.status.mockReset().mockResolvedValue({ state: 'no_pending_revision' });
  native.submit.mockReset().mockResolvedValue(ready);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
});

describe('mounted Settings backup completion', () => {
  it('does not turn an initial status query into a completed operation', async () => {
    native.status.mockResolvedValue(ready);
    await mount();
    expect(readSettingsBackupCompletion(scope)).toBeNull();
    expect(native.submit).not.toHaveBeenCalled();
  });

  it('reads the exact visible operation without querying or resubmitting it', async () => {
    await mount();
    await click();
    const observed = readSettingsBackupCompletion(scope)!;
    expect(observed).toEqual({
      operationId: expect.any(String), lifecycleGeneration: 3, result: ready,
    });
    observed.result.revisionId = 'mutated-reader-copy';
    expect(readSettingsBackupCompletion(scope)?.result).toEqual(ready);
    expect(native.submit).toHaveBeenCalledExactlyOnceWith(scope, false);
    expect(native.status).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).not.toContain(session.sessionId);
    expect(container.innerHTML).not.toContain(ready.revisionId);
  });

  it.each(['stationPeerId', 'actorPtid', 'deviceId', 'sessionId', 'lifecycleGeneration'] as const)(
    'refuses a completion from another %s', async (key) => {
      await mount();
      await click();
      expect(readSettingsBackupCompletion({
        ...scope, [key]: key === 'lifecycleGeneration' ? 4 : 'other',
      })).toBeNull();
    },
  );

  it('clears the previous result while its real retry is outstanding', async () => {
    native.submit.mockResolvedValueOnce({
      state: 'pending_keys', revisionId: 'revision-7', recoveryEpoch: 7,
    });
    await mount();
    await click();
    const first = readSettingsBackupCompletion(scope)!;
    let finish!: (value: MessagingBackupStatus) => void;
    native.submit.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await click();
    expect(readSettingsBackupCompletion(scope)).toBeNull();
    await act(async () => { finish(ready); });
    expect(readSettingsBackupCompletion(scope)?.operationId).not.toBe(first.operationId);
    expect(readSettingsBackupCompletion(scope)?.result).toEqual(ready);
    expect(native.submit).toHaveBeenLastCalledWith(scope, true);
  });

  it('discards an old completion when the authenticated generation changes', async () => {
    let finish!: (value: MessagingBackupStatus) => void;
    native.submit.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await mount();
    await click();
    await mount({ ...session, lifecycleGeneration: 4 });
    await act(async () => { finish(ready); });
    expect(readSettingsBackupCompletion(scope)).toBeNull();
    expect(readSettingsBackupCompletion({ ...scope, lifecycleGeneration: 4 })).toBeNull();
  });

  it('does not retain a failed operation or an unmounted section', async () => {
    await mount();
    await click();
    native.submit.mockRejectedValueOnce({ code: 'MOBILE_SECURE_INPUT_CANCELLED' });
    await click();
    expect(readSettingsBackupCompletion(scope)).toBeNull();
    await act(async () => { root.render(null); });
    expect(readSettingsBackupCompletion(scope)).toBeNull();
  });

  it('aligns the title with other settings cards and flags the missing backup action', async () => {
    await mount();
    const header = container.querySelector('.settings-section-header');
    expect(header).not.toBeNull();
    expect(header?.querySelector('[data-icon="key-round"]')).not.toBeNull();
    expect(header?.textContent).toContain('mobile.settings.backup.title');
    expect(container.querySelector('button')?.className).toContain('recovery-backup-create--missing');
  });

  it.each(['ready', 'pending_confirmation', 'pending_keys', 'superseded'] as const)(
    'does not flag the create action when state is %s', async (state) => {
      native.status.mockResolvedValue({ state });
      await mount();
      expect(container.querySelector('button')?.className ?? '').not.toContain(
        'recovery-backup-create--missing',
      );
    },
  );
});
