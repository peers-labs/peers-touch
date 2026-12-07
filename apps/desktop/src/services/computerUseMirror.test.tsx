// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useComputerUseMirror } from './computerUseControl';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock('../kernel/runtimeDiagnostics', () => ({ diagnosticInvoke: native.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: native.listen }));

let root: Root;
let container: HTMLDivElement;
let receiver: (event: { payload: object }) => void;
let frame: ReturnType<typeof useComputerUseMirror>;
const unlisten = vi.fn();
const pixels = 'data:image/png;base64,pixels';
const value = (sequence: number, sessionRef = 'computer_first') => ({
  sessionRef, sequence, revision: 1, targetRevision: 1, status: 'live', url: pixels,
});
const reply = (data: object) => ({ ok: true, data: { status: JSON.stringify(data) } });
function Probe({ sessionRef = 'computer_first' }: { sessionRef?: string }) {
  frame = useComputerUseMirror(sessionRef, true);
  return null;
}
async function mount(sessionRef?: string) {
  await act(async () => root.render(<Probe sessionRef={sessionRef} />));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  native.invoke.mockResolvedValue(reply(value(1)));
  native.listen.mockImplementation(async (_name, callback) => { receiver = callback; return unlisten; });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it('clears old pixels on a newer invalidation and rejects an earlier live event', async () => {
  await mount();
  expect(frame).toEqual({ status: 'live', url: pixels });
  await act(async () => receiver({ payload: { ...value(3), status: 'unavailable', url: undefined } }));
  await act(async () => receiver({ payload: value(2) }));
  expect(frame.status).toBe('unavailable');
  expect(frame.url).toBeUndefined();
});

it('does not replay an old cache response after a frame invalidation event', async () => {
  let settle!: (data: object) => void;
  native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
  await mount();
  await act(async () => receiver({ payload: { ...value(2), status: 'unavailable', url: undefined } }));
  await act(async () => settle(reply(value(1))));
  expect(frame.status).toBe('unavailable');
  expect(frame.url).toBeUndefined();
});

it('clears stale pixels even when the native cache repeats the same sequence', async () => {
  await mount();
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(frame.status).toBe('unavailable');
  expect(frame.url).toBeUndefined();
  await act(async () => receiver({ payload: value(2) }));
  expect(frame.status).toBe('live');
});

it('does not carry pixels or a delayed response into a replacement native task', async () => {
  let settle!: (data: object) => void;
  native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
  await mount();
  const oldReceiver = receiver;
  native.invoke.mockResolvedValueOnce(reply({ ...value(1, 'computer_second'), status: 'waiting', url: undefined }));
  await mount('computer_second');
  await act(async () => {
    oldReceiver({ payload: value(4) });
    settle(reply(value(5)));
  });
  expect(frame.status).toBe('waiting');
  expect(frame.url).toBeUndefined();
  expect(unlisten).toHaveBeenCalledOnce();
  expect(native.listen).toHaveBeenLastCalledWith('computer-use:frame', expect.any(Function), {
    target: { kind: 'WebviewWindow', label: 'computer-use-mirror-computer_second' },
  });
});

it('retains the exact direct-consent refusal through events and stalled reconciliation', async () => {
  const reason = 'COMPUTER_MIRROR_CAPTURE_FAILED: direct_capture_consent_required: screen capture skipped';
  native.invoke.mockResolvedValue(reply({ ...value(1), status: 'unavailable', url: undefined, reason }));
  await mount();
  expect(frame).toEqual({ status: 'unavailable', reason });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(frame).toEqual({ status: 'unavailable', reason });
  await act(async () => receiver({ payload: value(2) }));
  expect(frame).toEqual({ status: 'live', url: pixels });
});

it('preserves an IPC capture refusal rather than discarding its reason', async () => {
  const reason = 'direct_capture_consent_required: host consent missing';
  native.invoke.mockResolvedValue({ ok: false, error: { message: reason } });
  await mount();
  expect(frame).toEqual({ status: 'unavailable', reason });
});
