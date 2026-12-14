/**
 * Mobile feedback seam.
 *
 * Per the north-star-realignment architecture (ADR-3), mobile does not build a
 * second dialog/toast system. It owns exactly ONE peers-ui application feedback
 * channel for this window and exposes thin, typed wrappers. The channel's
 * FeedbackHost is rendered by UIProvider (see MobileNorthStarProvider), so
 * toasts/dialogs render inside the scoped `.pt-ui` overlay host.
 *
 * This module is presentation-only: it must not import runtimes, services,
 * stores, or read business state. Labels passed in are already localized.
 */
import { createFeedbackChannel, type FeedbackChannel } from '@peers-touch/ui';
import type { ReactNode } from 'react';

export const mobileFeedbackChannel: FeedbackChannel = createFeedbackChannel();

/**
 * Single mobile error/notice controller.
 *
 * Industry-standard toast discipline (one host, coalesce identical signals,
 * cap the stack) lives HERE at the seam every surface already routes through,
 * rather than in each caller. Two independent channels (a runtime/store error
 * and a page `useErrorToast`) can report the same localized failure; without a
 * stable identity the host stacked two identical cards. Auto-keyed string
 * notices therefore collapse to ONE card per (tone, message) and refresh their
 * timer on repeat, and the visible stack is bounded with oldest-first eviction.
 * Callers that pass an explicit `id`/`dedupeKey` (process notices, dialogs)
 * keep full control and are never coalesced or evicted here.
 */
const AUTO_ID_PREFIX = 'mobile.toast.auto.';
const MAX_VISIBLE_NOTICES = 3;

function stableHash(input: string): string {
  // FNV-1a 32-bit; good enough for a dedupe identity and stable across reloads.
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function isAutoCoalesceable(notice: MobileNotice): notice is MobileNotice & { message: string } {
  return notice.id === undefined
    && notice.dedupeKey === undefined
    && typeof notice.message === 'string';
}

function publishCoalesced(notice: MobileNotice & { message: string }) {
  const tone = notice.tone ?? 'neutral';
  const id = `${AUTO_ID_PREFIX}${tone}.${stableHash(`${tone}\u0000${notice.message}`)}`;
  let active = mobileFeedbackChannel.notices.getSnapshot()
    .filter(item => item.id.startsWith(AUTO_ID_PREFIX));
  // The stable id replaces the same message, so a repeat does not grow the
  // stack. For a genuinely new card, evict oldest auto notices until under cap.
  const replacing = active.some(item => item.id === id);
  if (!replacing) {
    while (active.length >= MAX_VISIBLE_NOTICES) {
      const oldest = active[0];
      mobileFeedbackChannel.dismissNotice(oldest.id);
      active = active.slice(1);
    }
  }
  return mobileFeedbackChannel.notify({ category: 'process', ...notice, id });
}

export interface MobileConfirmRequest {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Run on confirm; throwing keeps the dialog open with the error shown. */
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

/** Resolves true when confirmed, false when dismissed/cancelled. */
export function confirm(request: MobileConfirmRequest): Promise<boolean> {
  return mobileFeedbackChannel.requestConfirmation(request);
}

/** Destructive confirmation; rendered with the danger tone. */
export function confirmDestructive(request: MobileConfirmRequest): Promise<boolean> {
  return mobileFeedbackChannel.requestConfirmation({ ...request, tone: 'danger' });
}

type MobileNoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface MobileNotice {
  message: ReactNode;
  tone?: MobileNoticeTone;
  /** Auto-dismiss after ms; 0 keeps it until dismissed. Default 4000. */
  duration?: number;
  action?: ReactNode;
  /**
   * Placement category. Mobile uses the bottom floating host by default; the
   * mobile stylesheet raises it above the tab bar / composer.
   */
  category?: 'process' | 'function';
  /** Explicit identity; when omitted a stable key is derived from tone+message. */
  id?: string;
  /** Forwarded to the toast channel for occurrence-based dedupe. */
  dedupeKey?: string;
}

export function notify(notice: MobileNotice): () => void {
  if (isAutoCoalesceable(notice)) return publishCoalesced(notice);
  return mobileFeedbackChannel.notify({ category: 'process', ...notice });
}
export const notifySuccess = (message: ReactNode, duration?: number) =>
  notify({ message, tone: 'success', duration });
export const notifyError = (message: ReactNode, duration?: number) =>
  notify({ message, tone: 'danger', duration });
export const notifyInfo = (message: ReactNode, duration?: number) =>
  notify({ message, tone: 'info', duration });
export const notifyWarning = (message: ReactNode, duration?: number) =>
  notify({ message, tone: 'warning', duration });
