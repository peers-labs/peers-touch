import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  clampSwipeOffset,
  CONVERSATION_SWIPE_ACTION_WIDTH,
  ConversationSwipeRow,
  shouldSnapSwipeOpen,
  type ConversationSwipeAction,
} from './ConversationSwipeRow';
import {
  isConversationHiddenNow,
  normalizeChatActionState,
  withManualUnreadCount,
} from '../../features/chat/chatActionState';

const NOOP = () => undefined;
const actions: ConversationSwipeAction[] = [
  { key: 'unread', tone: 'unread', label: 'Mark as unread', onActivate: NOOP },
  { key: 'hide', tone: 'hide', label: 'Hide', onActivate: NOOP },
  { key: 'delete', tone: 'delete', label: 'Delete', onActivate: NOOP },
];

describe('conversation swipe geometry', () => {
  const reveal = actions.length * CONVERSATION_SWIPE_ACTION_WIDTH;

  it('clamps rightward and over-drag offsets to the reveal bounds', () => {
    expect(clampSwipeOffset(40, reveal)).toBe(0);
    expect(clampSwipeOffset(-10, reveal)).toBe(-10);
    expect(clampSwipeOffset(-999, reveal)).toBe(-reveal);
  });

  it('snaps open only past half the reveal width', () => {
    expect(shouldSnapSwipeOpen(-reveal * 0.4, reveal)).toBe(false);
    expect(shouldSnapSwipeOpen(-reveal * 0.51, reveal)).toBe(true);
  });
});

describe('ConversationSwipeRow markup', () => {
  it('renders the three WeChat-style actions with distinct tones', () => {
    const html = renderToStaticMarkup(
      <ConversationSwipeRow rowKey="friend:1" open={false} onOpenChange={NOOP} actions={actions}>
        <div className="conversation-item">Alice</div>
      </ConversationSwipeRow>,
    );
    expect(html).toContain('data-conversation-swipe="friend:1"');
    // Must opt out of the shell tab swiper or a left row drag also changes tabs.
    expect(html).toContain('data-mobile-swipe="exclude"');
    expect(html).toContain('data-swipe-open="false"');
    expect(html).toContain('Mark as unread');
    expect(html).toContain('Hide');
    expect(html).toContain('Delete');
    expect(html).toContain('conversation-swipe-action is-unread');
    expect(html).toContain('conversation-swipe-action is-hide');
    expect(html).toContain('conversation-swipe-action is-delete');
    // Closed rows rest at zero translation.
    expect(html).toContain('translate3d(0px, 0, 0)');
  });

  it('translates the foreground by the full reveal width when open', () => {
    const html = renderToStaticMarkup(
      <ConversationSwipeRow rowKey="friend:1" open onOpenChange={NOOP} actions={actions}>
        <div>Alice</div>
      </ConversationSwipeRow>,
    );
    expect(html).toContain('data-swipe-open="true"');
    expect(html).toContain(`translate3d(${-actions.length * CONVERSATION_SWIPE_ACTION_WIDTH}px, 0, 0)`);
  });
});

describe('device-local conversation row state', () => {
  it('keeps a hidden row hidden until a message newer than the hide arrives', () => {
    const hiddenAt = 1_000;
    expect(isConversationHiddenNow({ hidden: true, hiddenAt }, 1_000)).toBe(true);
    expect(isConversationHiddenNow({ hidden: true, hiddenAt }, 900)).toBe(true);
    expect(isConversationHiddenNow({ hidden: true, hiddenAt }, 1_001)).toBe(false);
    expect(isConversationHiddenNow({ hidden: true }, 5_000)).toBe(true);
    expect(isConversationHiddenNow({ hidden: false, hiddenAt }, 9_000)).toBe(false);
    expect(isConversationHiddenNow(undefined, 9_000)).toBe(false);
  });

  it('paints at least one badge for a manual unread marker', () => {
    expect(withManualUnreadCount(0, { manualUnread: true })).toBe(1);
    expect(withManualUnreadCount(3, { manualUnread: true })).toBe(3);
    expect(withManualUnreadCount(0, { manualUnread: false })).toBe(0);
    expect(withManualUnreadCount(2, undefined)).toBe(2);
  });

  it('round-trips the local flags through normalization', () => {
    const normalized = normalizeChatActionState({
      manualUnread: true,
      hidden: true,
      hiddenAt: 123,
    });
    expect(normalized.manualUnread).toBe(true);
    expect(normalized.hidden).toBe(true);
    expect(normalized.hiddenAt).toBe(123);
    expect(normalized.muted).toBe(false);
    expect(normalized.alertEnabled).toBe(true);
  });
});
