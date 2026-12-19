import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider, createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';
import { RecoverySurface } from './RecoverySurface';
import type { RecoveryModel, RecoverySurfaceProps } from './recovery.types';

const base: RecoveryModel = {
  identityReady: true, statusKnown: true, exists: true, protectionReady: true,
  pending: null, statusError: null, operationError: null, loading: false, creating: false, restoring: false,
};
let root: Root, container: HTMLDivElement, feedback: FeedbackChannel;
const backup = vi.fn(), refresh = vi.fn(), restore = vi.fn();
function render(model: Partial<RecoveryModel> = {}, props: Partial<RecoverySurfaceProps> = {}) {
  act(() => root.render(<UIProvider feedback={feedback}><RecoverySurface model={{ ...base, ...model }} locale="zh-CN"
    feedback={feedback} words={null} phraseSaved={false} generating={false} phraseError={null} restored={false}
    onGenerate={() => {}} onSavedChange={() => {}} onCopy={() => {}}
    onBackup={backup} onRefresh={refresh} onRestore={restore} onRestoreInputChange={() => {}} {...props}
  /></UIProvider>));
}
const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
const disabled = (selector: string) => button(selector).getAttribute('aria-disabled') === 'true';
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  feedback = createFeedbackChannel();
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

describe('Recovery rendered actions and feedback', () => {
  it.each([false, true])('routes pending receipt=%s to the explicit retry and blocks restore', receiptVerified => {
    render({ pending: { revisionId: 'reserved', recoveryEpoch: 1, receiptVerified } });
    expect(button('[data-recovery-backup-create]').textContent).toBe(
      receiptVerified ? '完成恢复保护' : '重试上传确认');
    expect(disabled('[data-recovery-restore-open]')).toBe(true);
    act(() => button('[data-recovery-backup-create]').click());
    expect(backup).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-recovery-phrase]')).toBeNull();
  });

  it('requires explicit saving rather than treating copying as acknowledgment', () => {
    const words = Array.from({ length: 24 }, (_, i) => `fixture${i}`);
    render({}, { words });
    expect(disabled('[data-recovery-backup-create]')).toBe(true);
    expect(container.querySelector('[data-recovery-phrase]')).toBeNull();
    render({}, { words, phraseSaved: true });
    expect(disabled('[data-recovery-backup-create]')).toBe(false);
  });

  it('keeps confirmed upload visible and offers only a status read after a read failure', async () => {
    render({ statusError: 'Station offline' });
    expect(container.querySelector('[data-recovery-upload]')?.textContent).toBe('已上传');
    expect(container.querySelector('[data-notice-id="recovery.status.failure"]')).not.toBeNull();
    await act(async () => button('[data-recovery-status-retry]').click());
    expect(refresh).toHaveBeenCalledOnce();
    expect(backup).not.toHaveBeenCalled();
  });

  it('shows the protection failure reason once and removes it when resolved', () => {
    const issue = { stage: 'lease' as const, message: 'secure content supervisor is not active' };
    render({ protectionReady: false, pending: {
      revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true, issue,
    }, operationError: { operation: 'backup', ...issue } });
    expect(container.textContent).toContain('恢复保护服务尚未启动');
    expect(container.querySelectorAll('[data-notice-id="recovery.backup.failure"]')).toHaveLength(1);
    render();
    expect(container.querySelector('[data-notice-id="recovery.backup.failure"]')).toBeNull();
    expect(disabled('[data-recovery-restore-open]')).toBe(false);
  });

  it('allows fresh-device Restore without a local identity', () => {
    render({ identityReady: false });
    expect(disabled('[data-recovery-restore-open]')).toBe(false);
    expect(disabled('[data-recovery-backup-create]')).toBe(true);
  });

  it('keeps the confirmed surface and focused action unchanged during a background read', () => {
    const model = { statusError: 'Station offline', pending: {
      revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true,
    } };
    render(model);
    const surface = container.querySelector('[data-recovery-surface]')!;
    const action = button('[data-recovery-backup-create]');
    action.focus();
    const before = surface.outerHTML;
    render({ ...model, loading: true });
    expect(surface.outerHTML).toBe(before);
    expect(button('[data-recovery-backup-create]')).toBe(action);
    expect(document.activeElement).toBe(action);
  });

  it('blocks commands only for an initial read without confirmed status', () => {
    render({ statusKnown: false, loading: true });
    expect(disabled('[data-recovery-generate]')).toBe(true);
    expect(disabled('[data-recovery-restore-open]')).toBe(true);
    render({ loading: true });
    expect(disabled('[data-recovery-generate]')).toBe(false);
    expect(disabled('[data-recovery-restore-open]')).toBe(false);
  });

  it('shows progress only on a manually requested status retry', async () => {
    let finish!: () => void;
    refresh.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
    render({ statusError: 'Station offline', pending: {
      revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true,
    } });
    const retry = button('[data-recovery-status-retry]');
    act(() => retry.click());
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(disabled('[data-recovery-backup-create]')).toBe(false);
    act(() => retry.click());
    expect(refresh).toHaveBeenCalledOnce();
    await act(async () => { finish(); });
    expect(retry.getAttribute('aria-busy')).toBeNull();
  });

  it('hides local file markers and export action for hosts without them', () => {
    render();
    expect(container.querySelector('[data-recovery-local-phrase]')).toBeNull();
    expect(container.querySelector('[data-recovery-local-file]')).toBeNull();
    expect(container.querySelector('[data-recovery-export-file]')).toBeNull();
  });

  it('renders never-generated / never-saved local markers', () => {
    render({ local: { phraseGenerated: false, backupFileSaved: false } });
    expect(container.querySelector('[data-recovery-local-phrase]')?.textContent).toContain('尚未生成');
    expect(container.querySelector('[data-recovery-local-file]')?.textContent).toContain('尚未保存');
  });

  it('renders generated/saved markers independently of the chosen path', () => {
    render({ local: {
      phraseGenerated: true, phraseGeneratedAt: 1_700_000_000_000,
      backupFileSaved: true, backupFileSavedAt: 1_700_000_001_000,
    } });
    expect(container.querySelector('[data-recovery-local-phrase]')?.textContent).toContain('已生成');
    expect(container.querySelector('[data-recovery-local-file]')?.textContent).toContain('已保存');
  });

  it('keeps the phrase confirmation available while a Station backup is pending', () => {
    const words = Array.from({ length: 24 }, (_, i) => `word${i}`);
    render({ pending: { revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true } },
      { words, phraseSaved: false, onExportFile: vi.fn() });
    const checkbox = container.querySelector<HTMLInputElement>('[data-recovery-saved] input')
      ?? container.querySelector<HTMLButtonElement>('[data-recovery-saved]');
    expect(checkbox?.getAttribute('aria-disabled')).not.toBe('true');
    expect(container.querySelector('[data-recovery-export-file]')).not.toBeNull();
  });

  it('gates the file export on a generated and confirmed phrase', () => {
    const onExportFile = vi.fn();
    render({ local: { phraseGenerated: true, backupFileSaved: false } }, { onExportFile });
    const exportButton = button('[data-recovery-export-file]');
    expect(exportButton.textContent).toContain('保存加密备份文件');
    expect(disabled('[data-recovery-export-file]')).toBe(true);

    const words = Array.from({ length: 24 }, (_, i) => `word${i}`);
    render({}, { words, onExportFile });
    expect(disabled('[data-recovery-export-file]')).toBe(true);
    render({}, { words, phraseSaved: true, onExportFile });
    expect(disabled('[data-recovery-export-file]')).toBe(false);
    act(() => button('[data-recovery-export-file]').click());
    expect(onExportFile).toHaveBeenCalledOnce();
  });
});
