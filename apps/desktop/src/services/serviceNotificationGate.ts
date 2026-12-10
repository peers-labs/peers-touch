import i18n from '../i18n';
import { eventBus } from '../kernel/events';
import { EVENT } from '../kernel/events/catalog';
import type { RealtimeServiceNotificationPayload } from '../kernel/events/types';
import { currentAuthenticatedActorPtid, useSessionStore } from '../store/session';
import { log } from '../utils/logger';
import { openExistingAgentConversation } from './openAgentChatSession';
import {
  api,
  type NotificationData,
  type NotificationPreferenceData,
} from './desktop_api';

const DEDUP_TTL_MS = 5 * 60_000;
const PREFERENCE_TTL_MS = 60_000;
const ENRICH_RETRY_DELAY_MS = 800;
const NOTIFICATION_FETCH_LIMIT = 20;
const WAKE_MAX_AGE_MS = 2 * 60_000;

let unsubscribe: (() => void) | null = null;
let gateEpoch = 0;
let installedAt = 0;
const recentlyNotified = new Map<string, number>();
let preferenceCache: { scope: string; at: number; preferences: NotificationPreferenceData[] } | null = null;

export function installServiceNotificationGate(): void {
  if (unsubscribe) return;
  gateEpoch += 1;
  installedAt = Date.now();
  const listeners = [
    eventBus.subscribe(EVENT.REALTIME_SERVICE_NOTIFICATION, onServiceNotification),
    eventBus.subscribe(EVENT.REALTIME_CONNECTION_STATE, event => {
      if (event.connected) void catchUpScheduledNotifications();
    }),
    eventBus.subscribe(EVENT.REALTIME_RESYNC, () => { void catchUpScheduledNotifications(); }),
  ];
  unsubscribe = () => listeners.forEach(dispose => dispose());
  log.info('serviceNotificationGate', 'installed');
}

export function teardownServiceNotificationGate(): void {
  unsubscribe?.();
  unsubscribe = null;
  gateEpoch += 1;
  recentlyNotified.clear();
  preferenceCache = null;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function isWindowFocused(): boolean {
  return typeof document !== 'undefined'
    && document.visibilityState === 'visible'
    && document.hasFocus();
}

function isDuplicateEvent(notificationId: string, now: number): boolean {
  for (const [id, expiresAt] of recentlyNotified) {
    if (expiresAt <= now) recentlyNotified.delete(id);
  }
  if (recentlyNotified.has(notificationId)) return true;
  recentlyNotified.set(notificationId, now + DEDUP_TTL_MS);
  return false;
}

async function onServiceNotification(
  event: RealtimeServiceNotificationPayload,
  observed?: NotificationData,
): Promise<void> {
  if (!isTauriRuntime() || !event.notificationId) return;
  if (currentAuthenticatedActorPtid() !== event.recipientActorPtid) return;
  const session = useSessionStore.getState();
  const epoch = gateEpoch;
  const scope = `${session.sessionEpoch}:${session.stationPeerId}:${event.recipientActorPtid}`;
  const current = () => gateEpoch === epoch
    && useSessionStore.getState().sessionEpoch === session.sessionEpoch
    && useSessionStore.getState().stationPeerId === session.stationPeerId
    && currentAuthenticatedActorPtid() === event.recipientActorPtid;
  const preference = await resolveCategoryPreference(event.category, scope);
  if (!current()) return;
  if (preference?.pushEnabled === false) return;
  const detail = observed ?? await resolveNotificationDetail(event.notificationId);
  if (!current()) return;
  const due = detail?.targetType === 'agent-conversation'
    && detail.metadata?.scheduled_phase === 'due';
  const wake = due && event.createdTsUnixMs >= installedAt
    && event.createdTsUnixMs >= Date.now() - WAKE_MAX_AGE_MS;
  // Old wakes remain ordinary Notification history after a cold start.
  if ((due && !wake) || (!wake && isWindowFocused()) ||
    isDuplicateEvent(event.notificationId, Date.now())) return;
  const conversationId = detail?.targetId?.trim() || '';
  try {
    await api.nativeNotificationShow({
      notificationId: event.notificationId,
      title: detail?.title?.trim()
        || i18n.t('chat.service.notificationFallbackTitle', 'Automated update'),
      body: detail?.body?.trim()
        || i18n.t('chat.service.notificationFallbackBody', 'Open Peers Touch for details'),
      sessionUlid: conversationId || undefined,
      target: conversationId ? detail?.targetType === 'agent-conversation'
        ? `agent/${detail.metadata?.agent_id || ''}/${conversationId}`
        : `chat/${conversationId}` : undefined,
      groupKey: event.groupKey || undefined,
      playSound: preference?.soundEnabled !== false,
      activateWindow: wake,
    });
  } catch (error) {
    log.warn('serviceNotificationGate', 'native notification delivery failed', {
      notificationId: event.notificationId,
      error,
    });
  } finally {
    // Native notification permission does not own in-app navigation. The
    // window restore happens before OS delivery, even when that delivery fails.
    if (wake && current() && detail?.metadata?.agent_id && conversationId) {
      try {
        await openExistingAgentConversation(detail.metadata.agent_id, conversationId);
      } catch (error) {
        log.warn('serviceNotificationGate', 'scheduled conversation unavailable', { error });
      }
    }
  }
}

async function catchUpScheduledNotifications(): Promise<void> {
  if (!isTauriRuntime() || !currentAuthenticatedActorPtid()) return;
  const epoch = gateEpoch;
  const session = useSessionStore.getState();
  try {
    const response = await api.notificationList(4, 1, undefined, 100);
    if (gateEpoch !== epoch || useSessionStore.getState().sessionEpoch !== session.sessionEpoch ||
      useSessionStore.getState().stationPeerId !== session.stationPeerId) return;
    for (const row of [...(response.notifications ?? [])].reverse()) {
      // The original Rust Notification projection sends Unix milliseconds.
      // Older response consumers and fixtures also use ISO strings.
      const createdTsUnixMs = typeof row.createdAt === 'number'
        ? row.createdAt : Date.parse(row.createdAt);
      if (row.targetType !== 'agent-conversation' || !Number.isFinite(createdTsUnixMs)
        || createdTsUnixMs < installedAt) continue;
      await onServiceNotification({
        eventId: row.id, notificationId: row.id, recipientActorPtid: row.recipientPtid,
        notificationType: row.type, category: row.category, groupKey: row.groupKey, createdTsUnixMs,
      }, row);
    }
  } catch (error) {
    log.warn('serviceNotificationGate', 'notification catchup unavailable', { error });
  }
}

async function resolveCategoryPreference(
  category: number,
  scope: string,
): Promise<NotificationPreferenceData | null> {
  const now = Date.now();
  if (!preferenceCache || preferenceCache.scope !== scope || now - preferenceCache.at > PREFERENCE_TTL_MS) {
    try {
      const snapshot = await api.notificationPreferences();
      preferenceCache = { scope, at: now, preferences: snapshot.preferences ?? [] };
    } catch {
      return null;
    }
  }
  return preferenceCache.preferences.find(entry => entry.category === category) ?? null;
}

async function resolveNotificationDetail(
  notificationId: string,
  attempt = 0,
): Promise<NotificationData | null> {
  try {
    const response = await api.notificationList(
      undefined,
      undefined,
      undefined,
      NOTIFICATION_FETCH_LIMIT,
    );
    const match = (response.notifications ?? []).find(row => row.id === notificationId);
    if (match) return match;
  } catch {
    return null;
  }
  if (attempt === 0) {
    await new Promise(resolve => setTimeout(resolve, ENRICH_RETRY_DELAY_MS));
    return resolveNotificationDetail(notificationId, 1);
  }
  return null;
}
