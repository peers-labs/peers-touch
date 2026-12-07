import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { DEFAULT_PREFS, makeTranslate, setPrefs } from '../../prefs';
import { FileDetailsDialog } from './FileDetailsDialog';
import { SELF_FILE_CONTEXT } from './file-context';
import type { PreviewFile } from './file-preview';

let root: Root;
let mount: HTMLDivElement;
const originalTimezone = process.env.TZ;
const file: PreviewFile = {
  id: 'expiry-file', name: 'Expiry.pdf', mime: 'application/pdf',
  contexts: [SELF_FILE_CONTEXT], bytes: 12, deleted: false,
  updatedAt: '2026-12-01T02:00:00.000Z', expiresAt: '2026-12-03T02:00:27.123Z',
};
const t = makeTranslate('en');
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  setPrefs({ ...DEFAULT_PREFS, locale: 'en' });
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  if (originalTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimezone;
  vi.unstubAllGlobals();
});

async function clickLabel(label: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}
async function renderDialog() {
  const save = vi.fn();
  const dismiss = vi.fn();
  await act(async () => root.render(<UIProvider>
    <FileDetailsDialog file={file} onSave={save} onDismiss={dismiss} />
  </UIProvider>));
  await clickLabel(t('fileBrowser.moreSettings'));
  return { save, dismiss };
}

describe('file expiry through the rendered dialog', () => {
  it.each([
    ['Asia/Shanghai', '2026-12-03T10:00'],
    ['America/New_York', '2026-12-02T21:00'],
  ])('displays local wall time and preserves an unchanged instant in %s', async (timezone, expected) => {
    process.env.TZ = timezone;
    const { save } = await renderDialog();
    await clickLabel(t('files.expirySet'));
    expect(document.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.value).toBe(expected);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-action-id="files.form-save"]')!.click());
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0].expiresAt).toBe(file.expiresAt);
  });
  it.each(['Asia/Shanghai', 'America/New_York'])('converts an edited local value once in %s', async timezone => {
    process.env.TZ = timezone;
    const { save } = await renderDialog();
    await clickLabel(t('files.expirySet'));
    const input = document.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    const edited = '2026-12-04T12:30';
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, edited);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => document.querySelector<HTMLButtonElement>('[data-action-id="files.form-save"]')!.click());
    expect(save.mock.calls[0][0].expiresAt).toBe(new Date(edited).toISOString());
  });
  it.each(['leave', 'clear', 'cancel'])('preserves %s semantics', async mode => {
    process.env.TZ = 'Asia/Shanghai';
    const { save, dismiss } = await renderDialog();
    if (mode === 'clear') await clickLabel(t('files.expiryClear'));
    await act(async () => document.querySelector<HTMLButtonElement>(
      `[data-action-id="files.form-${mode === 'cancel' ? 'cancel' : 'save'}"]`)!.click());
    if (mode === 'cancel') {
      expect(dismiss).toHaveBeenCalledOnce();
      expect(save).not.toHaveBeenCalled();
    } else {
      expect(save.mock.calls[0][0].expiresAt).toBe(mode === 'clear' ? null : file.expiresAt);
    }
    expect(file.expiresAt).toBe('2026-12-03T02:00:27.123Z');
  });
});
