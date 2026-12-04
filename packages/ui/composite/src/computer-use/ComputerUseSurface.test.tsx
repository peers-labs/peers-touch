import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ComputerUseSurface, type ComputerUseSurfaceProps } from './ComputerUseSurface';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const labels = {
  title: 'Computer use', application: 'Current application', noApplication: 'No application',
  states: {
    ready: 'Ready', running: 'Running', pausing: 'Pausing', paused: 'Paused',
    stopping: 'Stopping', stopped: 'Stopped', stop_unconfirmed: 'Stop unconfirmed',
    unavailable: 'Unavailable',
  },
  pause: 'Pause', resume: 'Resume', stop: 'Stop', retry: 'Retry cancellation',
  hide: 'Hide', open: 'Open', return: 'Return', waitForAction: 'Waiting for current action',
  localStopped: 'Local stopped', localUnconfirmed: 'Local stop unconfirmed',
  stationConfirmed: 'Task cancelled', stationUnconfirmed: 'Task cancellation unconfirmed',
  taskSettled: 'Task ended', actionUnknown: 'Action outcome unknown',
  actionUnavailable: 'Action unavailable',
};
let root: Root;
let container: HTMLDivElement;
let stop: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  stop = vi.fn<() => void>();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(props: Partial<ComputerUseSurfaceProps> = {}) {
  act(() => root.render(<UIProvider><ComputerUseSurface
    labels={labels} state="unavailable" hasSession application="TextEdit"
    onPause={vi.fn()} onResume={vi.fn()} onStop={stop}
    onOpen={vi.fn()} onHide={vi.fn()} onReturn={vi.fn()} {...props}
  /></UIProvider>));
  const expand = container.querySelector<HTMLButtonElement>('[data-action-id="computer.expand"]');
  if (expand) act(() => expand.click());
}

describe.each(['floating', 'task'] as const)('%s native control', presentation => {
  it('keeps Stop usable after a recoverable action refusal on a live session', () => {
    render({ presentation, reason: 'Background input refused; observe the target again.' });
    const button = container.querySelector<HTMLButtonElement>('[data-action-id="computer.stop"]');
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(stop).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-action-id="computer.retry"]')).toBeNull();
  });

  it('does not offer Stop when no native session exists', () => {
    render({ presentation, hasSession: false, reason: 'Screen permission required.' });
    expect(container.querySelector('[data-action-id="computer.stop"]')).toBeNull();
    if (presentation === 'task') {
      expect(container.querySelector('[data-action-id="computer.return"]')).not.toBeNull();
    } else {
      expect(container.querySelector('[data-action-id="computer.expand"]')).toBeNull();
    }
  });

  it('does not duplicate Stop after retirement and retains cancellation retry', () => {
    render({ presentation, state: 'stopped', stationConfirmed: false });
    expect(container.querySelector('[data-action-id="computer.stop"]')).toBeNull();
    expect(container.querySelector('[data-action-id="computer.retry"]')).not.toBeNull();
  });

  it('does not offer Stop after the original task settles', () => {
    render({ presentation, state: 'unavailable', taskSettled: true });
    expect(container.querySelector('[data-action-id="computer.stop"]')).toBeNull();
  });

  it('keeps an in-progress Stop disabled instead of admitting duplicate cancellation', () => {
    render({ presentation, state: 'stopping', pending: true });
    const button = container.querySelector<HTMLButtonElement>('[data-action-id="computer.stop"]')!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    act(() => button.click());
    expect(stop).not.toHaveBeenCalled();
  });
});

it('removes the application wrapper on settlement or missing target', () => {
  render({ presentation: 'floating', taskSettled: true });
  expect(container.querySelector('[data-action-id="computer.expand"]')).toBeNull();
  render({ presentation: 'floating', application: '' });
  expect(container.querySelector('[data-action-id="computer.expand"]')).toBeNull();
});

it('offers Open only when the native owner has an attached window', () => {
  render({ presentation: 'task', state: 'ready', application: '', canOpen: false });
  expect(container.querySelector('[data-action-id="computer.open"]')).toBeNull();
  render({ presentation: 'task', state: 'paused', canOpen: true });
  expect(container.querySelector('[data-action-id="computer.open"]')).not.toBeNull();
});
