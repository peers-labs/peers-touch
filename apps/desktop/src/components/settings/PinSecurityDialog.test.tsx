// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Keep the workflow test focused on routing/state semantics; the Dialog shell
// and layout primitives are covered elsewhere. PinInput itself is REAL so the
// migration is exercised end-to-end (digit entry -> auto-complete -> routing).
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@peers-touch/ui', () => ({
  Dialog: ({ title, children, onDismiss }: {
    title?: string; children?: ReactNode; onDismiss?: () => void;
  }) => (
    <div role="dialog" data-title={title}>
      <button type="button" data-pin-dismiss onClick={onDismiss}>close</button>
      {children}
    </div>
  ),
  Flex: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Spin: () => <span data-pin-spin />,
}));
const apiMocks = vi.hoisted(() => ({
  accountSetPin: vi.fn(),
  accountUnlock: vi.fn(),
  accountRemovePin: vi.fn(),
}));
vi.mock('../../services/desktop_api', () => ({ api: apiMocks }));
const feedbackMocks = vi.hoisted(() => ({ notifySuccess: vi.fn() }));
vi.mock('../../ui/feedback', () => ({ notifySuccess: feedbackMocks.notifySuccess }));

import { PinSecurityDialog } from './PinSecurityDialog';

let root: Root;
let container: HTMLDivElement;

function renderDialog(props: {
  mode: 'set' | 'change' | 'remove';
  onAccountChanged?: () => Promise<void> | void;
  onClose?: () => void;
}) {
  const onAccountChanged = props.onAccountChanged ?? vi.fn().mockResolvedValue(undefined);
  const onClose = props.onClose ?? vi.fn();
  act(() => {
    root.render(
      <PinSecurityDialog
        mode={props.mode}
        accountId="acct-1"
        onClose={onClose}
        onAccountChanged={onAccountChanged}
      />,
    );
  });
  return { onAccountChanged, onClose };
}

// Enter six digits through the real controlled inputs using the native value
// setter so React's onChange sees the change.
function typePin(pin: string) {
  const inputs = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
  expect(inputs).toHaveLength(6);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  for (let i = 0; i < 6; i += 1) {
    setter.call(inputs[i], pin[i]);
    inputs[i].dispatchEvent(new Event('input', { bubbles: true }));
  }
}

// PinInput auto-completes after submitDelay (140ms); flush it and the async
// routing microtasks.
async function completePin(pin: string) {
  await act(async () => {
    typePin(pin);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 180));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function dialogText() {
  return container.textContent ?? '';
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  apiMocks.accountSetPin.mockReset().mockResolvedValue({ ok: true });
  apiMocks.accountUnlock.mockReset().mockResolvedValue({ ok: true });
  apiMocks.accountRemovePin.mockReset().mockResolvedValue({ ok: true });
  feedbackMocks.notifySuccess.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('PinSecurityDialog workflow (preserved set/change/remove state machine)', () => {
  it('sets a PIN through create -> confirm and refreshes the account', async () => {
    const { onClose, onAccountChanged } = renderDialog({ mode: 'set' });
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.setPin');

    await completePin('111111');
    // Advanced to the confirm step with a fresh empty entry.
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.confirmPin');
    expect(container.querySelectorAll<HTMLInputElement>('input[type="password"]')[0].value).toBe('');

    await completePin('111111');
    expect(apiMocks.accountSetPin).toHaveBeenCalledTimes(1);
    expect(apiMocks.accountSetPin).toHaveBeenCalledWith('acct-1', '111111');
    expect(onAccountChanged).toHaveBeenCalledTimes(1);
    expect(feedbackMocks.notifySuccess).toHaveBeenCalledWith('settings.security.pinSetSuccess');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('rejects a mismatched confirmation back to create and accepts a matching retry', async () => {
    const { onClose } = renderDialog({ mode: 'set' });

    await completePin('111111'); // create
    await completePin('222222'); // confirm mismatch
    expect(dialogText()).toContain('settings.security.pinMismatch');
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.setPin');
    expect(apiMocks.accountSetPin).not.toHaveBeenCalled();

    await completePin('333333'); // re-create
    await completePin('333333'); // confirm matches
    expect(apiMocks.accountSetPin).toHaveBeenCalledWith('acct-1', '333333');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('changes a PIN only after verifying the current one', async () => {
    const { onClose, onAccountChanged } = renderDialog({ mode: 'change' });
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.enterCurrentPin');

    await completePin('000000'); // verify
    expect(apiMocks.accountUnlock).toHaveBeenCalledWith('acct-1', '000000');
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.enterNewPin');

    await completePin('123456'); // create
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.confirmNewPin');
    await completePin('123456'); // confirm

    expect(apiMocks.accountSetPin).toHaveBeenCalledWith('acct-1', '123456');
    expect(onAccountChanged).toHaveBeenCalledTimes(1);
    expect(feedbackMocks.notifySuccess).toHaveBeenCalledWith('settings.security.pinChangedSuccess');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('removes a PIN after current-PIN verification and refreshes', async () => {
    const { onClose, onAccountChanged } = renderDialog({ mode: 'remove' });
    await completePin('999999');

    expect(apiMocks.accountRemovePin).toHaveBeenCalledTimes(1);
    expect(apiMocks.accountRemovePin).toHaveBeenCalledWith('acct-1', '999999');
    expect(onAccountChanged).toHaveBeenCalledTimes(1);
    expect(feedbackMocks.notifySuccess).toHaveBeenCalledWith('settings.security.pinRemovedSuccess');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the backend error, clears the entry, and allows a correct retry', async () => {
    apiMocks.accountUnlock
      .mockRejectedValueOnce(new Error('provider.error.invalidPin'))
      .mockResolvedValueOnce({ ok: true });
    const { onClose } = renderDialog({ mode: 'change' });

    await completePin('111111');
    expect(dialogText()).toContain('provider.error.invalidPin');
    // The failed attempt remounts an empty entry.
    expect(container.querySelectorAll<HTMLInputElement>('input[type="password"]')[0].value).toBe('');
    expect(apiMocks.accountUnlock).toHaveBeenCalledTimes(1);

    await completePin('222222');
    expect(apiMocks.accountUnlock).toHaveBeenLastCalledWith('acct-1', '222222');
    expect(container.querySelector('[role="dialog"]')?.getAttribute('data-title'))
      .toBe('settings.security.enterNewPin');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the localized generic message when the rejection has no message', async () => {
    apiMocks.accountRemovePin.mockRejectedValueOnce('boom');
    renderDialog({ mode: 'remove' });
    await completePin('444444');
    expect(dialogText()).toContain('settings.security.pinOperationFailed');
  });

  it('dismisses through the dialog close control', () => {
    const { onClose } = renderDialog({ mode: 'set' });
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-pin-dismiss]')!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
