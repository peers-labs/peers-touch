import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider, createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';
import { RecoverySurface } from './RecoverySurface';
import type { RecoveryModel, RecoverySurfaceProps } from './recovery.types';

const base: RecoveryModel = {
  identityReady: true, statusKnown: true, exists: true, protectionReady: true,
  pending: null, statusError: null, operationError: null,
  loading: false, creating: false, restoring: false,
};
let root: Root, container: HTMLDivElement, feedback: FeedbackChannel;
const backup = vi.fn(), refresh = vi.fn(), restore = vi.fn(), inputChange = vi.fn();
function render(model: Partial<RecoveryModel> = {}, props: Partial<RecoverySurfaceProps> = {}) {
  act(() => root.render(<UIProvider feedback={feedback}>
    <RecoverySurface model={{ ...base, ...model }} locale="zh-CN" feedback={feedback}
      words={null} phraseSaved={false} generating={false} phraseError={null} restored={false}
      onGenerate={() => {}} onSavedChange={() => {}} onCopy={() => {}}
      onBackup={backup} onRefresh={refresh} onRestore={restore}
      onRestoreInputChange={inputChange} {...props} />
  </UIProvider>));
}
const button = (selector: string) => container.querySelector<HTMLButtonElement>(selector)!;
const notice = (id: string) => container.querySelector(`[data-notice-id="${id}"]`);
const click = (selector: string) => act(() => button(selector).click());
function enterPhrase(value: string) {
  const input = container.querySelector<HTMLTextAreaElement>('[data-recovery-restore-input]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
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

describe('Recovery window feedback ownership', () => {
  it('keeps process failures outside the surface and preserves confirmed backup facts', async () => {
    render({ statusError: 'Station offline' });
    expect(container.querySelector('[data-recovery-upload]')?.textContent).toBe('已上传');
    expect(container.querySelector('[data-recovery-protection]')?.textContent).toBe('已就绪');
    expect(notice('recovery.status.failure')?.closest('.pt-toast-host')?.getAttribute('data-category')).toBe('process');
    expect(container.querySelector('[data-recovery-surface] .pt-alert[data-tone="danger"]')).toBeNull();
    await act(async () => button('[data-recovery-status-retry]').click());
    expect(refresh).toHaveBeenCalledOnce();
    expect(backup).not.toHaveBeenCalled();
  });

  it('keeps a dismissed failure dismissed through unchanged background reads', () => {
    const error = { statusError: 'Station offline' };
    render(error);
    click('[data-action-id="toast.recovery.status.failure.dismiss"]');
    expect(notice('recovery.status.failure')).toBeNull();
    render({ ...error, loading: true });
    render(error);
    expect(notice('recovery.status.failure')).toBeNull();
    expect(backup).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    render();
    render(error);
    expect(notice('recovery.status.failure')).not.toBeNull();
  });

  it('shows one backup failure while keeping its pending revision and progress', () => {
    const issue = { stage: 'lease' as const, message: 'secure content supervisor is not active' };
    render({ protectionReady: false, statusError: issue.message, pending: {
      revisionId: 'reserved', recoveryEpoch: 1, receiptVerified: true, issue,
    }, operationError: { operation: 'backup', revisionId: 'reserved', ...issue } });
    expect(container.querySelectorAll('.pt-toast')).toHaveLength(1);
    expect(notice('recovery.backup.failure')?.textContent).toContain('恢复保护服务尚未启动');
    expect(container.querySelector('[data-recovery-backup-progress] .pt-alert')?.getAttribute('data-tone')).toBe('info');
    click('[data-action-id="toast.recovery.backup.failure.dismiss"]');
    expect(button('[data-recovery-backup-create]').textContent).toBe('完成恢复保护');
    expect(button('[data-recovery-restore-open]').getAttribute('aria-disabled')).toBe('true');
    expect(backup).not.toHaveBeenCalled();
    render();
    expect(notice('recovery.backup.failure')).toBeNull();
  });

  it('does not label a current pending revision with a retained older failure stage', () => {
    render({ pending: { revisionId: 'newer', recoveryEpoch: 2, receiptVerified: true },
      operationError: { operation: 'backup', revisionId: 'older', stage: 'upload', message: 'Old upload failed' } });
    expect(container.querySelector('[data-recovery-backup-progress]')?.textContent).toContain('发布恢复密钥');
    expect(notice('recovery.backup.failure')?.textContent).toContain('上传加密备份');
  });

  it('retains a failed restore draft and clears the notice when corrected and committed', () => {
    const phrase = Array.from({ length: 24 }, (_, index) => `fixture${index}`).join(' ');
    render();
    click('[data-recovery-restore-open]');
    const input = enterPhrase(phrase);
    input.focus();
    render({ operationError: { operation: 'restore', message: 'Wrong phrase' } });
    expect(input.value).toBe(phrase);
    expect(notice('recovery.restore.failure')).not.toBeNull();
    click('[data-action-id="toast.recovery.restore.failure.dismiss"]');
    render({ loading: true, operationError: { operation: 'restore', message: 'Wrong phrase' } });
    expect(input.value).toBe(phrase);
    expect(notice('recovery.restore.failure')).toBeNull();
    render();
    click('[data-recovery-restore-submit]');
    expect(restore).toHaveBeenCalledExactlyOnceWith(phrase);
    render({}, { restored: true });
    expect(container.querySelector('[data-recovery-restore-input]')).toBeNull();
    expect(container.querySelector('[data-recovery-restored]')).not.toBeNull();
    expect(notice('recovery.restore.failure')).toBeNull();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('does not discard the phrase draft when its generation or copy error is dismissed', () => {
    const words = Array.from({ length: 24 }, (_, index) => `fixture${index}`);
    render({}, { words, phraseSaved: true, phraseError: 'Copy failed' });
    click('[data-action-id="recovery-reveal"]');
    expect(container.querySelectorAll('[data-recovery-phrase] li')).toHaveLength(24);
    click('[data-action-id="toast.recovery.phrase.failure.dismiss"]');
    render({ loading: true }, { words, phraseSaved: true, phraseError: 'Copy failed' });
    expect(container.querySelectorAll('[data-recovery-phrase] li')).toHaveLength(24);
    expect(button('[data-recovery-backup-create]').getAttribute('aria-disabled')).not.toBe('true');
    expect(notice('recovery.phrase.failure')).toBeNull();
    render({}, { words, phraseSaved: true });
    expect(notice('recovery.phrase.failure')).toBeNull();
  });

  it('retires a surface failure when its owning window channel changes', () => {
    const previous = feedback;
    render({ statusError: 'Station offline' });
    expect(previous.notices.getSnapshot()).toHaveLength(1);
    feedback = createFeedbackChannel();
    render();
    expect(previous.notices.getSnapshot()).toHaveLength(0);
    expect(feedback.notices.getSnapshot()).toHaveLength(0);
    expect(container.querySelectorAll('.pt-toast-host[data-category="process"]')).toHaveLength(1);
  });
});
