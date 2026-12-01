// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DragDropEvent } from '@tauri-apps/api/webview';
import type { Event } from '@tauri-apps/api/event';
import { useNativeFileDrop } from './useNativeFileDrop';

const native = vi.hoisted(() => ({
  listen: vi.fn(), stop: vi.fn(),
  convert: vi.fn((path: string) => `asset://${encodeURIComponent(path)}`),
}));
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true, convertFileSrc: native.convert,
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: native.listen }),
}));

let root: Root;
let host: HTMLDivElement;
let target: HTMLDivElement;
let handler: (event: Event<DragDropEvent>) => void;
let scope: string;
let reading: boolean;
let disabled: boolean;
const files = vi.fn();
const error = vi.fn();
const dragging = vi.fn();
const targetRef = { current: null as HTMLDivElement | null };
const fetchFile = vi.fn();

function Receiver() {
  reading = useNativeFileDrop({
    targetRef, getInputScope: () => scope, disabled,
    onFiles: files, onError: error, onDraggingChange: dragging,
  });
  return null;
}

async function render() { await act(() => root.render(<Receiver />)); }

function emit(type: 'drop' | 'enter' | 'leave' = 'drop') {
  handler({ payload: type === 'leave' ? { type } : {
    type, paths: ['/actor/a space.txt', '/actor/图.png'], position: { x: 160, y: 90 },
  } } as Event<DragDropEvent>);
}

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  vi.clearAllMocks();
  scope = 'epoch-1:topic-a:generation-0';
  disabled = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchFile);
  fetchFile.mockImplementation(async (url: string) => ({
    ok: true, blob: async () => url.includes('png')
      ? new Blob([new Uint8Array([137, 80, 78, 71, 0, 255])], { type: 'image/png' })
      : new Blob(['original text\n'], { type: 'text/plain' }),
  }));
  native.listen.mockImplementation(callback => {
    handler = callback;
    return Promise.resolve(native.stop);
  });
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
  host = document.createElement('div');
  target = document.createElement('div');
  host.append(target);
  document.body.append(host);
  targetRef.current = target;
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true, value: vi.fn(() => target),
  });
  root = createRoot(host);
  await render();
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('passes original names, MIME types and complete bytes to the existing file owner', async () => {
  await act(() => emit());
  expect(document.elementFromPoint).toHaveBeenCalledWith(80, 45);
  expect(native.convert.mock.calls.map(call => call[0])).toEqual(['/actor/a space.txt', '/actor/图.png']);
  const received = files.mock.calls[0][0] as File[];
  expect(received.map(file => [file.name, file.type])).toEqual([
    ['a space.txt', 'text/plain'], ['图.png', 'image/png'],
  ]);
  const bytes = await new Promise<number[]>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.readAsArrayBuffer(received[1]);
  });
  expect(bytes).toEqual([137, 80, 78, 71, 0, 255]);
  expect(reading).toBe(false);
});

it.each(['outside', 'hidden', 'disabled'])('ignores a drop on an %s composer', async mode => {
  if (mode === 'outside') vi.mocked(document.elementFromPoint).mockReturnValue(host);
  if (mode === 'hidden') vi.mocked(document.elementFromPoint).mockReturnValue(null);
  if (mode === 'disabled') { disabled = true; await render(); }
  await act(() => emit());
  expect(fetchFile).not.toHaveBeenCalled();
  expect(files).not.toHaveBeenCalled();
});

it('updates the existing drag hint without reading until an actual drop', async () => {
  await act(() => emit('enter'));
  expect(dragging).toHaveBeenLastCalledWith(true);
  expect(fetchFile).not.toHaveBeenCalled();
  await act(() => emit('leave'));
  expect(dragging).toHaveBeenLastCalledWith(false);
});

it.each(['switch-back', 'reset', 'account', 'unmount'])('discards unfinished %s file reads', async action => {
  const response = pending<{ ok: boolean; blob: () => Promise<Blob> }>();
  fetchFile.mockReturnValue(response.promise);
  await act(() => emit());
  expect(reading).toBe(true);
  if (action === 'switch-back') {
    scope = 'epoch-1:topic-b:generation-1'; await render();
    scope = 'epoch-1:topic-a:generation-2'; await render();
  }
  if (action === 'reset') { scope = 'epoch-1:topic-a:generation-1'; await render(); }
  if (action === 'account') { scope = 'epoch-2:topic-a:generation-1'; await render(); }
  if (action === 'unmount') { await act(() => root.unmount()); root = createRoot(host); }
  await act(() => response.resolve({ ok: true, blob: async () => new Blob(['old bytes']) }));
  expect(files).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

it('reports a denied file read and releases the send block', async () => {
  fetchFile.mockResolvedValue({ ok: false });
  await act(() => emit());
  expect(files).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledOnce();
  expect(reading).toBe(false);
});

it('does not report an old failure after changing Topic', async () => {
  const response = pending<never>();
  fetchFile.mockReturnValue(response.promise);
  await act(() => emit());
  scope = 'epoch-1:topic-b:generation-1';
  await render();
  await act(() => response.reject(new Error('old failure')));
  expect(error).not.toHaveBeenCalled();
});

it('unsubscribes even when native listener registration completes after unmount', async () => {
  await act(() => root.unmount());
  const registration = pending<() => void>();
  native.stop.mockClear();
  native.listen.mockReturnValueOnce(registration.promise);
  root = createRoot(host);
  await render();
  await act(() => root.unmount());
  await act(() => registration.resolve(native.stop));
  expect(native.stop).toHaveBeenCalledOnce();
  root = createRoot(host);
});
