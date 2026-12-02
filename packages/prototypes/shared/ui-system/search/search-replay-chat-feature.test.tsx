import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ChatFeature, selectMessagingWindow, type ChatNavigationRequest } from '../chat/ChatFeature';
import { ConversationWorkingState } from '../chat/conversation-working-state';
import { messagingReplayFixture } from './search-replay-chat.fixture';
import { prepareCommonFixture } from './search-replay-common';
import { admitReplay } from './search-replay';
import type { ChatProjectionInput, MessagingProjection } from './search-replay.types';

let root: Root;
let host: HTMLDivElement;
const render = (props: ComponentProps<typeof ChatFeature>) =>
  act(async () => root.render(<UIProvider theme="light"><ChatFeature {...props} /></UIProvider>));
async function fixture(threaded = false) {
  const input = await messagingReplayFixture(threaded);
  const replay = admitReplay(await prepareCommonFixture(input.replay, input.readArtifact));
  if (!('identity' in replay)) throw new Error('expected original replay');
  const object = replay.objects[0] as MessagingProjection;
  const projection: ChatProjectionInput = { ...replay.identity, native: true, objects: [object] };
  const context = object.openedBy[0];
  const navigation: ChatNavigationRequest = { nonce: 1, ...context.destination, replay: {
    ...replay.identity, objectKey: object.objectKey, originalRequestId: context.originalRequestId,
    frameId: context.frameId, readRequestId: context.readRequestId, rowKey: context.rowKey,
  } };
  return { projection, navigation, object };
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  // jsdom has no hit testing; this suite asserts data reception, not native focus.
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 800, width: 1024, height: 800,
    toJSON() {},
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  delete (document as Partial<Document>).elementFromPoint;
});

describe('Messaging original-window reception (source only)', () => {
  it('selects the exact complete window instead of the last object with the same conversation', async () => {
    const { projection, navigation, object } = await fixture();
    const second = structuredClone(object);
    second.objectKey = 'second-window';
    second.messages.reverse();
    second.openedBy[0].originalRequestId = 'second-open';
    projection.objects.push(second);
    expect(selectMessagingWindow(projection, navigation)).toBe(object);
    await render({ projection, navigation });
    expect([...host.querySelectorAll<HTMLElement>('[data-message-id]')].map(row => row.dataset.messageId))
      .toEqual(object.messages.map(message => message.id));
    const next: ChatNavigationRequest = { ...navigation, nonce: 2,
      replay: { ...navigation.replay!, objectKey: second.objectKey, originalRequestId: 'second-open' } };
    expect(selectMessagingWindow(projection, next)).toBe(second);
    await render({ projection, navigation: next });
    expect([...host.querySelectorAll<HTMLElement>('[data-message-id]')].map(row => row.dataset.messageId))
      .toEqual(second.messages.map(message => message.id));
  });
  it.each(['captureId', 'generation', 'actorId', 'activationId', 'objectKey',
    'originalRequestId', 'frameId', 'readRequestId', 'rowKey'])(
    'rejects a foreign %s without receiving another conversation window', async field => {
      const { projection, navigation } = await fixture();
      const foreign: ChatNavigationRequest = { ...navigation,
        replay: { ...navigation.replay!, [field]: field === 'generation' ? 99 : 'foreign' } };
      expect(selectMessagingWindow(projection, foreign)).toBeUndefined();
      const ready = vi.fn();
      await render({ projection, navigation: foreign, onAnchorReady: ready });
      expect(host.querySelector('[data-message-id]')).toBeNull();
      expect(ready).not.toHaveBeenCalled();
    });
  it('rejects cancellation, missing binding, wrong anchor and replacement activation', async () => {
    const { projection, navigation } = await fixture();
    expect(selectMessagingWindow(projection, navigation, navigation.nonce)).toBeUndefined();
    expect(selectMessagingWindow(projection, { ...navigation, replay: undefined })).toBeUndefined();
    expect(selectMessagingWindow({ ...projection, activationId: 'another' }, navigation)).toBeUndefined();
    expect(selectMessagingWindow(projection, { ...navigation, kind: 'conversation',
      conversationId: 'another', messageId: 'root' })).toBeUndefined();
    expect(selectMessagingWindow(projection, { ...navigation, kind: 'conversation',
      conversationId: 'conversation', messageId: 'missing' })).toBeUndefined();
    const ready = vi.fn();
    await render({ projection, navigation, cancelledOpenId: navigation.nonce, onAnchorReady: ready });
    expect(host.querySelector('[data-message-id]')).toBeNull();
    expect(ready).not.toHaveBeenCalled();
  });
  it('requires the actual thread root and reply in the selected original window', async () => {
    const { projection, navigation, object } = await fixture(true);
    expect(selectMessagingWindow(projection, navigation)).toBe(object);
    const foreign: ChatNavigationRequest = { ...navigation, kind: 'thread',
      conversationId: 'conversation', rootId: 'root', replyId: 'missing' };
    expect(selectMessagingWindow(projection, foreign)).toBeUndefined();
    object.threads = {};
    expect(selectMessagingWindow(projection, navigation)).toBeUndefined();
  });
  it('replaces the entire installed scope before a reused navigation nonce is received', async () => {
    const { projection, navigation, object } = await fixture();
    await render({ projection, navigation });
    expect(host.querySelector('[data-message-id]')).not.toBeNull();
    const replacement = { ...projection, captureId: 'next-capture', activationId: 'next-activation' };
    await render({ projection: replacement, navigation });
    expect(host.querySelector('[data-message-id]')).toBeNull();
    const nextObject = structuredClone(object);
    nextObject.activationId = replacement.activationId;
    nextObject.messages.reverse();
    replacement.objects = [nextObject];
    const next: ChatNavigationRequest = { ...navigation,
      replay: { ...navigation.replay!, captureId: replacement.captureId, activationId: replacement.activationId } };
    await render({ projection: replacement, navigation: next });
    expect([...host.querySelectorAll<HTMLElement>('[data-message-id]')].map(row => row.dataset.messageId))
      .toEqual(nextObject.messages.map(message => message.id));
  });
  it('does not clear a conversation or thread draft while installing another recorded window', () => {
    const working = new ConversationWorkingState();
    working.patchComposer({ text: 'conversation draft', caret: { start: 4, end: 4 } });
    working.setThreadDraft('root', 'thread draft');
    working.installThreads({ root: [{ id: 'reply', from: 'peer', text: 'original reply', at: 'original time' }] });
    expect(working.snapshot.composer.text).toBe('conversation draft');
    expect(working.snapshot.composer.caret).toEqual({ start: 4, end: 4 });
    expect(working.snapshot.threadDrafts.root).toBe('thread draft');
    expect(working.snapshot.threads.root.map(reply => reply.id)).toEqual(['reply']);
  });
});
