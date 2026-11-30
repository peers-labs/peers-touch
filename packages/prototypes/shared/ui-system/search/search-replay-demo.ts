/** Explicit design specimen. No native capture, business proof, or real actor. */
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import type { PrototypeSearchDemo, DemoTarget } from './search-replay.types';
import { CONVERSATIONS, SEED_MESSAGES, SEED_THREADS } from '../chat/chat-data';

export function searchReplayDemo(): PrototypeSearchDemo {
  const conversation = CONVERSATIONS.find(item => item.id === 'cv-chenyu')!;
  const messages = SEED_MESSAGES[conversation.id];
  const root = messages.find(message => SEED_THREADS[message.id]?.length)
    ?? messages.find(message => message.kind !== 'service')!;
  const replies = SEED_THREADS[root.id] ?? [
    { id: 'demo-thread-reply', from: 'peer' as const, senderName: conversation.name,
      text: '原型示例：打开这条回复后，可返回刚才的搜索位置。', at: '14:30' },
  ];
  const objectKey = 'demo-context';
  const frame = (id: string, count: number, requestId: string, query = '方案', empty = false) => {
    const querySessionId = empty ? `demo-query-${requestId}` : 'demo-query';
    const targets: DemoTarget[] = [];
    const rows = Array.from({ length: count }, (_, index) => {
      const message = messages.filter(message => !message.kind || message.kind === 'text')[index % messages.filter(message => !message.kind || message.kind === 'text').length];
      const rowKey = `demo-opaque-row-${index}`;
      targets.push({ frameId: id, querySessionId, rowKey, objectKey,
        binding: 'prototype.messaging',
        destination: index === count - 1
          ? { kind: 'thread', conversationId: conversation.id, rootId: root.id, replyId: replies[0].id }
          : { kind: 'conversation', conversationId: conversation.id, messageId: message.id } });
      const displayed = index === count - 1 ? replies[0] : message;
      const owner = displayed.senderName ?? (displayed.from === 'me' ? '我' : conversation.name);
      return { rowKey, kind: 'message' as const, title: displayed.text,
        metaText: `${owner}\n${displayed.at}`, iconId: 'message-circle' };
    });
    const presentation: SearchSurfaceCapture = {
      model: { query, displayedQuery: query, draftMatches: true, status: 'ready', isProgressive: false,
        groups: rows.length ? [{ key: 'message', labelKey: 'search.kind.messages', rows }] : [],
        showEmpty: empty, filters: [
          { id: 'all', labelKey: 'search.tab.all', active: true },
          { id: 'messages', labelKey: 'search.tab.messages', active: false },
          { id: 'social', labelKey: 'search.tab.social', active: false },
          { id: 'functions', labelKey: 'search.tab.functions', active: false },
        ], pendingSources: [], coverage: [], hasMore: count === 20, opening: false,
        groupTitleKey: 'search.results', selectedKey: null, scrollTop: 0 },
      labels: {}, theme: {},
    };
    return { id, revision: 1, querySessionId, requestId,
      presentation, targets, ...(count === 20 ? { continuation: 'demo-page-2' } : {}) };
  };
  const initial = frame('demo-first', 20, 'demo-initial');
  const expanded = frame('demo-expanded', 55, 'demo-more');
  const refreshed = frame('demo-refreshed', 55, 'demo-refresh');
  // Re-submitting the same query retains selection and scroll.
  delete refreshed.presentation.model.scrollTop;
  delete refreshed.presentation.model.selectedKey;
  const empties = [initial, expanded, refreshed].map(source =>
    frame(`demo-empty-${source.id}`, 0, `demo-empty-${source.id}`, '没有匹配', true));
  return {
    version: 1, kind: 'prototype-search-demo', id: 'search-open-return-design', generation: 1,
    initialFrameId: initial.id, frames: [initial, expanded, refreshed, ...empties],
    objects: [{ kind: 'messaging', key: objectKey, actorId: 'prototype-demo',
      activationId: 'prototype-demo', conversation,
      messages: messages.filter(message => !message.kind || message.kind === 'text' || message.kind === 'service')
        .map(({ id, from, senderName, senderTone, text, at, ts, kind }) =>
          ({ id, from, senderName, senderTone, text, at, ts, kind })),
      threads: { [root.id]: replies } }],
    transitions: [
      { id: 'demo-more', generation: 1, fromFrameId: initial.id, querySessionId: 'demo-query',
        requestId: 'demo-more', responseQuerySessionId: 'demo-query',
        intent: { kind: 'more', continuation: 'demo-page-2' },
        frameIds: [expanded.id], outcome: 'settled' },
      { id: 'demo-refresh', generation: 1, fromFrameId: expanded.id, querySessionId: 'demo-query',
        requestId: 'demo-refresh', responseQuerySessionId: 'demo-query',
        intent: { kind: 'submit' }, frameIds: [refreshed.id], outcome: 'settled' },
      ...[initial, expanded, refreshed].map((source, index) => ({
        id: `demo-empty-${source.id}`, generation: 1, fromFrameId: source.id, querySessionId: 'demo-query',
        requestId: `demo-empty-${source.id}`, responseQuerySessionId: empties[index].querySessionId,
        intent: { kind: 'query' as const, value: '没有匹配', admitted: true },
        frameIds: [empties[index].id], outcome: 'settled' as const,
      })),
    ],
  };
}
