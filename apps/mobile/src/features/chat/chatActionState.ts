import type { ChatBackgroundId } from '../social/socialApiTypes';
import { normalizeChatBackgroundId } from '../social/socialApiTypes';
import { createMobileActorStorageRuntime } from '../../storage/mobileClientStorage';
import type { MobileAuthSession } from '../auth/authSession';
import {
  chatConversationSuppressesAlerts,
  visibleChatConversationUnread,
} from '@peers-touch/client-chat-core';

export type ChatKind = 'friend' | 'group';

export interface ChatActionState {
  muted: boolean;
  sticky: boolean;
  alertEnabled: boolean;
  background: ChatBackgroundId;
  /** Device-local "mark as unread" override; never mirrored to Station. */
  manualUnread?: boolean;
  /** Device-local "hide this conversation" (WeChat-style), never mirrored. */
  hidden?: boolean;
  /** Epoch ms when hidden; a newer message than this reveals the row again. */
  hiddenAt?: number;
}

const DEFAULT_CHAT_ACTION_STATE: ChatActionState = {
  muted: false,
  sticky: false,
  alertEnabled: true,
  background: 'default',
  manualUnread: false,
  hidden: false,
};

const STORAGE_PREFIX = 'mobile-chat-action-state';
export const CHAT_ACTION_STATE_CHANGED_EVENT = 'mobile-chat-action-state-changed';

export function chatActionKey(kind: ChatKind, ulid: string): string {
  return `${kind}:${ulid}`;
}

export async function loadChatActionStates(session: MobileAuthSession): Promise<Record<string, ChatActionState>> {
  try {
    const cached = await createMobileActorStorageRuntime(
      session.stationPeerId,
      session.actorRef.ptid,
    ).repositories.chatPreferences.readValue(STORAGE_PREFIX);
    return normalizeChatActionStates(cached);
  } catch {
    return {};
  }
}

export async function saveChatActionStates(
  session: MobileAuthSession,
  states: Record<string, ChatActionState>,
): Promise<void> {
  await createMobileActorStorageRuntime(
    session.stationPeerId,
    session.actorRef.ptid,
  ).repositories.chatPreferences.write(STORAGE_PREFIX, states);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHAT_ACTION_STATE_CHANGED_EVENT));
}

export function normalizeChatActionState(value: Partial<ChatActionState> | undefined): ChatActionState {
  return {
    muted: Boolean(value?.muted),
    sticky: Boolean(value?.sticky),
    alertEnabled: value?.alertEnabled !== false,
    background: normalizeChatBackgroundId(value?.background),
    manualUnread: Boolean(value?.manualUnread),
    hidden: Boolean(value?.hidden),
    hiddenAt: typeof value?.hiddenAt === 'number' && Number.isFinite(value.hiddenAt)
      ? value.hiddenAt
      : undefined,
  };
}

/**
 * A hidden row stays hidden until a message newer than the hide action arrives
 * (WeChat "hide this chat" semantics). Rows persisted without a timestamp stay
 * hidden until explicitly revealed.
 */
export function isConversationHiddenNow(
  state: Partial<ChatActionState> | undefined,
  updatedAtMillis: number,
): boolean {
  if (!state?.hidden) return false;
  if (state.hiddenAt === undefined) return true;
  return updatedAtMillis <= state.hiddenAt;
}

/** The badge count to paint, including the manual unread override. */
export function withManualUnreadCount(
  visibleUnread: number,
  state: Partial<ChatActionState> | undefined,
): number {
  return Math.max(visibleUnread, state?.manualUnread ? 1 : 0);
}

export function defaultChatActionState(): ChatActionState {
  return { ...DEFAULT_CHAT_ACTION_STATE };
}

type ChatAlertPreference = Pick<ChatActionState, 'muted' | 'alertEnabled'>;

export function chatSuppressesAlerts(state: ChatAlertPreference | undefined): boolean {
  return chatConversationSuppressesAlerts(state);
}

export function visibleChatUnread(unread: number, state: ChatAlertPreference | undefined): number {
  return visibleChatConversationUnread(unread, state);
}

function normalizeChatActionStates(value: unknown): Record<string, ChatActionState> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, Partial<ChatActionState>>).map(([key, state]) => [
      key,
      normalizeChatActionState(state),
    ]),
  );
}
