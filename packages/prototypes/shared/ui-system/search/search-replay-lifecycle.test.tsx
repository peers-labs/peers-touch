import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchSurfaceIntents } from '@peers-touch/ui-composite';
import { GlobalSearchOverlay } from './GlobalSearchOverlay';
import { searchReplayDemo } from './search-replay-demo';
import { admitReplay } from './search-replay';
import type { OpenOutcome, OpenRequest, PrototypeSearchDemo } from './search-replay.types';
import { messagingReplayFixture } from './search-replay-chat.fixture';

const observer = vi.hoisted(() => ({
  intents: null as SearchSurfaceIntents | null, query: '', restoreFocus: undefined as (() => boolean) | undefined,
}));
vi.mock('@peers-touch/ui-composite', async importOriginal => ({
  ...await importOriginal<object>(),
  GlobalSearchSurface: (props: {
    intents: SearchSurfaceIntents; model: { query: string }; shouldRestoreFocus?: () => boolean;
  }) => {
    observer.intents = props.intents;
    observer.query = props.model.query;
    observer.restoreFocus = props.shouldRestoreFocus;
    return null;
  },
}));
let root: Root;
let mount: HTMLDivElement;
let callbacks: FrameRequestCallback[];
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  callbacks = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callbacks.push(callback); return callbacks.length; });
  mount = document.createElement('div'); document.body.append(mount);
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove(); vi.unstubAllGlobals();
});
async function render(input: PrototypeSearchDemo = searchReplayDemo(), extras = {}) {
  await act(async () => root.render(<GlobalSearchOverlay open replay={admitReplay(JSON.parse(JSON.stringify(input)))}
    onClose={() => {}} onNavigate={() => {}} {...extras} />));
}
describe('actual Portal adapter lifecycle with controlled response scheduling', () => {
  it('installs the complete returned frame and rejects the old scheduled response and old row action', async () => {
    // Synthetic adapter scheduling check. Admission/Native proof is exercised
    // separately through the final-report loader, not by this input.
    const { replay } = await messagingReplayFixture();
    const before = replay.frames[0];
    before.presentation.model.selectedKey = 'opaque';
    before.presentation.model.scrollTop = 4;
    const after = structuredClone(before);
    after.id = 'fresh-return'; after.revision = 2; after.targets = [];
    after.presentation.labels = { 'search.close': 'Fresh Return' };
    after.readObservation!.reads[0].requestId = 'fresh-read';
    after.readObservation!.responseRead!.requestId = 'fresh-read';
    after.readObservation!.rows[0].requestId = 'fresh-read';
    const late = structuredClone(before);
    late.id = 'old-late-response'; late.revision = 3;
    late.presentation.model.query = 'stale query';
    replay.frames.push(after, late);
    replay.opens[0].returned = { frameId: after.id,
      originalReturnRef: before.nativeObservationRef, beforeObservationRef: before.nativeObservationRef,
      ownerObservationRef: after.nativeObservationRef,
      context: { query: before.presentation.model.query, filter: before.filter,
        selectedRowKey: 'opaque', scrollTop: 4 } };
    before.continuation = 'next'; before.presentation.model.hasMore = true;
    replay.transitions.push({ id: 'old-response', generation: 1,
      fromFrameId: before.id, fromFrameRevision: before.revision,
      intent: { kind: 'more', continuation: 'next' }, frameIds: [before.id, late.id],
      requestIds: [], outcome: 'settled', nativeActionRef: before.nativeObservationRef,
      nativeObservationRefs: [before.nativeObservationRef, late.nativeObservationRef] });
    let request: OpenRequest | undefined;
    const diagnostic = vi.fn();
    const props = { replay, onClose: vi.fn(), onNavigate: vi.fn(), nextOpenId: () => 10,
      onDiagnostic: diagnostic, onRequestOpen: async (value: OpenRequest): Promise<OpenOutcome> => {
        request = value;
        return { requestId: value.id, captureId: value.captureId, generation: value.generation,
          frameId: value.frameId, destinationKey: value.target.objectKey, outcome: 'accepted' };
      } };
    await act(async () => root.render(<GlobalSearchOverlay {...props} open />));
    await act(async () => observer.intents!.onMore());
    await act(async () => observer.intents!.onOpenRow('opaque'));
    await act(async () => root.render(<GlobalSearchOverlay {...props} open returnRequest={request} />));
    await act(async () => callbacks.shift()!(performance.now()));
    expect(observer.query).toBe('pre-write');
    await act(async () => observer.intents!.onOpenRow('opaque'));
    expect(diagnostic).toHaveBeenLastCalledWith('MISSING_TARGET: opaque');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
  it.each(['denied', 'unavailable', 'unsupported', 'retryable', 'cancelled', 'stale', 'timed-out'] as const)(
    'reports an original %s row without dispatching navigation', async outcome => {
      const input = searchReplayDemo();
      input.frames[0].targets.shift();
      input.frames[0].refusals = [{ rowKey: 'demo-opaque-row-0', outcome }];
      const request = vi.fn();
      const diagnostic = vi.fn();
      await render(input, { onRequestOpen: request, onDiagnostic: diagnostic, nextOpenId: () => 1 });
      await act(async () => observer.intents!.onOpenRow('demo-opaque-row-0'));
      expect(request).not.toHaveBeenCalled();
      expect(diagnostic).toHaveBeenLastCalledWith(`ORIGINAL_OPEN_${outcome}`);
    });
  it('resets accepted-Open focus suppression on a fresh Search opening', async () => {
    const replay = admitReplay(JSON.parse(JSON.stringify(searchReplayDemo())));
    const props = { replay, onClose: vi.fn(), onNavigate: vi.fn(), nextOpenId: () => 9,
      onRequestOpen: (request: OpenRequest): Promise<OpenOutcome> => Promise.resolve({
        requestId: request.id, captureId: request.captureId, generation: request.generation,
        frameId: request.frameId, destinationKey: request.target.objectKey, outcome: 'accepted',
      }) };
    await act(async () => root.render(<GlobalSearchOverlay {...props} open />));
    await act(async () => observer.intents!.onOpenRow('demo-opaque-row-0'));
    expect(observer.restoreFocus!()).toBe(false);
    await act(async () => root.render(<GlobalSearchOverlay {...props} open={false} />));
    await act(async () => root.render(<GlobalSearchOverlay {...props} open />));
    expect(observer.restoreFocus!()).toBe(true);
  });
  it('does not publish an old response over a newer unadmitted IME draft', async () => {
    const input = searchReplayDemo();
    const next = structuredClone(input.frames[1]);
    next.id = 'demo-more-second-frame'; next.revision = 2;
    next.targets.forEach(target => { target.frameId = next.id; });
    input.frames.push(next);
    input.transitions[0].frameIds.push(next.id);
    await render(input);
    await act(async () => observer.intents!.onMore());
    expect(callbacks.length).toBe(1);
    await act(async () => observer.intents!.onQueryChange('unfinished composition', false));
    await act(async () => callbacks.shift()!(performance.now()));
    expect(observer.query).toBe('unfinished composition');
  });
  it.each(['close', 'new admitted query', 'new IME draft'])('cancels host Open for %s and ignores its late acceptance', async action => {
    let request: OpenRequest | undefined;
    let resolve: (outcome: OpenOutcome) => void = () => {};
    const close = vi.fn();
    const cancel = vi.fn();
    await render(searchReplayDemo(), {
      nextOpenId: () => 7,
      onClose: close, onCancelOpen: cancel,
      onRequestOpen: (value: OpenRequest) => {
        request = value;
        return new Promise<OpenOutcome>(done => { resolve = done; });
      },
    });
    await act(async () => observer.intents!.onOpenRow('demo-opaque-row-19'));
    expect(request?.id).toBe(7);
    await act(async () => action === 'close' ? observer.intents!.onClose()
      : observer.intents!.onQueryChange(action === 'new IME draft' ? 'unfinished' : '没有匹配', action !== 'new IME draft'));
    expect(cancel).toHaveBeenCalledExactlyOnceWith(7);
    const calls = close.mock.calls.length;
    await act(async () => resolve({ requestId: 7, captureId: request!.captureId, generation: request!.generation,
      frameId: request!.frameId, destinationKey: request!.target.objectKey, outcome: 'accepted' }));
    expect(close.mock.calls.length).toBe(calls);
    if (action !== 'close') expect(observer.query).toBe(action === 'new IME draft' ? 'unfinished' : '没有匹配');
  });
});
