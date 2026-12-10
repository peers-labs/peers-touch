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
  authorize: 'Grant Mac permissions', permissionsPurpose: 'System grants do not grant Agent tools.',
  accessibility: 'Accessibility', screenRecording: 'Screen recording',
  granted: 'Granted', missing: 'Not granted',
  directCapture: 'Direct capture', notChecked: 'Not confirmed', authorizeCapture: 'Allow direct capture',
  captureConsentPurpose: 'macOS may move keyboard focus. This does not authorize Agent tools.',
  captureConsentRequired: 'Direct capture consent required, separate from Screen Recording.',
  captureConsentUnavailable: 'Direct capture was refused or unavailable.',
  captureConsentTimedOut: 'Direct capture confirmation timed out.',
  mirror: 'Open live mirror', closeMirror: 'Close mirror', tool: 'Current tool', noTool: 'No tool running',
  frameWaiting: 'Waiting for current window', frameUnavailable: 'Current window unavailable',
  sample: 'Sample document, not native capture',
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

it('keeps the badge icon-only while retaining its accessible name', () => {
  render({ presentation: 'floating', state: 'running', expanded: false });
  const button = container.querySelector('[data-action-id="computer.expand"]')!;
  expect(button.getAttribute('aria-label')).toBe(labels.title);
  expect(button.textContent).toBe('');
});

it('never keeps live pixels after stop, unavailable state, or task settlement', () => {
  for (const state of ['stopping', 'stopped', 'stop_unconfirmed', 'unavailable'] as const) {
    render({ presentation: 'mirror', state, frame: { status: 'live', url: 'data:image/png;base64,AA==' } });
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(labels.frameUnavailable);
  }
  render({ presentation: 'mirror', state: 'running', taskSettled: true,
    frame: { status: 'live', url: 'data:image/png;base64,AA==' } });
  expect(container.querySelector('img')).toBeNull();
});

it('shows only current tools and makes prototype samples explicit', () => {
  render({ presentation: 'mirror', state: 'running', toolName: 'computer_type_text',
    frame: { status: 'live' }, sampleDocument: 'Original editable draft' });
  expect(container.textContent).toContain('computer_type_text');
  expect(container.textContent).toContain(labels.sample);
  render({ presentation: 'mirror', state: 'ready', toolName: 'computer_type_text' });
  expect(container.textContent).toContain(labels.noTool);
  expect(container.textContent).not.toContain('computer_type_text');
});

it('views active object layers without admitting input or stopping another object', () => {
  const view = vi.fn();
  const activeObjects = [
    { id: 'editor', application: 'Editor', windowTitle: 'Unsent draft', state: 'running' as const },
    { id: 'notes', application: 'Notes', windowTitle: 'Second draft', state: 'paused' as const },
  ];
  render({ presentation: 'mirror', state: 'running', activeObjects,
    selectedObjectId: 'editor', onViewObject: view });
  expect([...container.querySelectorAll('[data-layer-id]')].map(el => el.getAttribute('data-layer-id')))
    .toEqual(['notes', 'editor']);
  expect(container.querySelector('[data-layer-id="notes"]')?.textContent).toContain('Second draft');
  const notes = container.querySelector<HTMLButtonElement>('[data-object-id="notes"]')!;
  expect(notes.getAttribute('aria-pressed')).toBe('false');
  act(() => notes.click());
  expect(view).toHaveBeenCalledWith('notes');
  expect(stop).not.toHaveBeenCalled();
  render({ presentation: 'mirror', state: 'paused', activeObjects,
    selectedObjectId: 'notes', onViewObject: view });
  expect([...container.querySelectorAll('[data-layer-id]')].map(el => el.getAttribute('data-layer-id')))
    .toEqual(['editor', 'notes']);
  expect(container.querySelector('[data-object-id="notes"]')?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[data-object-id="editor"]')).not.toBeNull();
  render({ presentation: 'mirror', state: 'running', activeObjects: [activeObjects[0]],
    selectedObjectId: 'editor', onViewObject: view });
  expect(container.querySelector('[data-object-id="notes"]')).toBeNull();
  expect(container.querySelector('[data-object-id="editor"]')).not.toBeNull();
  render({ presentation: 'task', state: 'stopped', stationConfirmed: false });
  expect(container.querySelector('[data-action-id="computer.retry"]')).not.toBeNull();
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

describe.each(['floating', 'task', 'monitor', 'mirror'] as const)('%s native control', presentation => {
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

it.each(['task', 'floating', 'mirror'] as const)(
  'offers explicit direct consent with both TCC grants present in %s', presentation => {
    const request = vi.fn();
    render({ presentation, state: 'ready', expanded: true,
      macPermissions: { accessibility: true, screenRecording: true, directCaptureConsent: 'required' },
      onRequestCaptureConsent: request, frame: { status: 'unavailable' } });
    expect(request).not.toHaveBeenCalled();
    expect(container.textContent).toContain(labels.captureConsentRequired);
    act(() => container.querySelector<HTMLButtonElement>('[data-action-id="computer.authorize-capture"]')!.click());
    expect(request).toHaveBeenCalledOnce();
    render({ presentation, state: 'ready', expanded: true, captureConsentRequired: true,
      captureConsentReason: labels.captureConsentUnavailable, onRequestCaptureConsent: request });
    expect(container.textContent).toContain(labels.captureConsentUnavailable);
    expect(container.querySelector('[data-action-id="computer.authorize-capture"]')).not.toBeNull();
  },
);

it('keeps unavailable monitor controls and actual refusal while disabling capture and pause', () => {
  const pause = vi.fn();
  const mirror = vi.fn();
  render({ presentation: 'monitor', reason: 'background_input_refused',
    onPause: pause, onMirror: mirror });
  expect(container.textContent).toContain('background_input_refused');
  for (const action of ['pause', 'mirror']) {
    const button = container.querySelector<HTMLButtonElement>(`[data-action-id="computer.${action}"]`)!;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    act(() => button.click());
  }
  expect(pause).not.toHaveBeenCalled();
  expect(mirror).not.toHaveBeenCalled();
  expect(container.querySelector('[data-action-id="computer.return"]')).not.toBeNull();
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

it('offers explicit Mac authorization without a session and retains the entry after denial', () => {
  const request = vi.fn();
  const props = {
    presentation: 'task' as const, hasSession: false,
    macPermissions: { accessibility: false, screenRecording: false }, onRequestPermissions: request,
  };
  render(props);
  expect(request).not.toHaveBeenCalled();
  act(() => container.querySelector<HTMLButtonElement>('[data-action-id="computer.permissions"]')!.click());
  expect(container.textContent).toContain('Accessibility · Not granted');
  act(() => container.querySelector<HTMLButtonElement>('[data-action-id="computer.authorize"]')!.click());
  expect(request).toHaveBeenCalledOnce();
  render(props);
  expect(container.querySelector('[data-action-id="computer.authorize"]')).not.toBeNull();
  render({ ...props, macPermissions: { accessibility: true, screenRecording: true } });
  expect(container.textContent).toContain('Screen recording · Granted');
  expect(container.querySelector('[data-action-id="computer.authorize"]')).toBeNull();
  expect(container.querySelector('[data-action-id="computer.permissions"]')).not.toBeNull();
});
