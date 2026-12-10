// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMobileAgent } from './useMobileAgent';

let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
let current: ReturnType<typeof useMobileAgent>;
function Harness({ scenario, active }: { scenario: string; active: boolean }) {
  current = useMobileAgent(scenario, active);
  return null;
}
const mount = (scenario = 'agent-desktop-reconnect', active = true) =>
  act(() => root.render(<Harness scenario={scenario} active={active} />));
const topic = () => current.model.topics.find(item => item.id === current.model.topicId)!;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  expect(vi.getTimerCount()).toBe(0);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('automatic original-task observation in the Web fixture', () => {
  it('reads a newer owner snapshot on entry without user action or notice, preserving local state', () => {
    mount();
    const original = topic();
    act(() => current.dispatch({ type: 'draft', value: '保留草稿' }));
    advance(1200);
    expect(topic().continuation?.revision).toBe(original.continuation!.revision + 1);
    expect(topic().continuation?.placement.ready).toBe(true);
    expect(topic().id).toBe(original.id);
    expect(topic().turns[0].id).toBe(original.turns[0].id);
    expect(topic().turns[0].phase).toBe('running');
    expect(topic().draft).toBe('保留草稿');
    expect(topic().attachments).toEqual(original.attachments);
    expect(current.model.notice).toBe('');
    const revision = topic().continuation!.revision;
    act(() => window.dispatchEvent(new Event('focus')));
    advance(1500);
    expect(topic().continuation!.revision).toBe(revision);
  });
  it('waits in the background, resumes observation in foreground and cancels duplicate wakeups', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    mount();
    advance(3000);
    expect(topic().continuation?.placement.ready).toBe(false);
    visibility.mockReturnValue('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => window.dispatchEvent(new Event('focus')));
    advance(1200);
    expect(topic().continuation?.revision).toBe(5);
    expect(current.model.notice).toBe('');
  });
  it('defers readback while the phone network is offline and restarts only observation on online', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    mount();
    advance(2000);
    expect(topic().continuation?.placement.ready).toBe(false);
    online.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event('online')));
    expect(topic().continuation?.placement.ready).toBe(false);
    advance(1200);
    expect(topic().continuation?.placement.ready).toBe(true);
  });
  it('never manufactures remote readiness from network or focus signals for an offline owner', () => {
    mount('agent-desktop-offline');
    for (const event of ['online', 'focus']) act(() => window.dispatchEvent(new Event(event)));
    advance(3000);
    expect(topic().continuation?.placement.ready).toBe(false);
    expect(topic().continuation?.revision).toBe(4);
    expect(current.model.notice).toBe('');
  });
  it('cancels a pending observation when the target topic changes or the app is inactive', () => {
    mount('agent-desktop-reconnect', false);
    advance(1200);
    expect(topic().continuation?.placement.ready).toBe(false);
    mount('agent-desktop-reconnect', true);
    act(() => current.dispatch({ type: 'open-topic', id: 'mobile-writing' }));
    advance(2000);
    expect(current.model.topics.find(item => item.id === 'mobile-research')!.continuation!.placement.ready).toBe(false);
    act(() => current.dispatch({ type: 'open-topic', id: 'mobile-research' }));
    advance(1200);
    expect(topic().continuation?.placement.ready).toBe(true);
  });
});
