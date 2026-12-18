import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  Alert,
  Button,
  Empty,
  IconButton,
  Segmented,
  Spin,
} from '@peers-touch/ui';
import {
  Bell,
  CalendarCheck,
  Info,
  MessageSquare,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { SettingsContainer, SettingsSection } from './SettingsLayout';
import { useNotificationStore } from '../../store/notification';
import type { NotificationData } from '../../services/desktop_api';

// Proto NotificationCategory (model/domain/notification/notification.proto):
// 1 social, 2 chat, 3 system, 4 task. The retired outer-rail bell carried a
// swapped 3/4 label map; this destination maps the wire values correctly.
const CATEGORY_SOCIAL = 1;
const CATEGORY_CHAT = 2;
const CATEGORY_SYSTEM = 3;
const CATEGORY_TASK = 4;
const STATUS_UNREAD = 1;

export type NotificationCategoryKey = 'system' | 'task' | 'social' | 'chat';
export type NotificationFilter = 'all' | NotificationCategoryKey;

export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = [
  'all',
  'system',
  'task',
  'social',
  'chat',
];

const CATEGORY_CODE: Record<NotificationCategoryKey, number> = {
  social: CATEGORY_SOCIAL,
  chat: CATEGORY_CHAT,
  system: CATEGORY_SYSTEM,
  task: CATEGORY_TASK,
};

const CATEGORY_LABEL_KEY: Record<NotificationCategoryKey, string> = {
  system: 'settings.notifications.category.system',
  task: 'settings.notifications.category.task',
  social: 'settings.notifications.category.social',
  chat: 'settings.notifications.category.chat',
};

const CATEGORY_ICON: Record<NotificationCategoryKey, LucideIcon> = {
  system: Info,
  task: CalendarCheck,
  social: Users,
  chat: MessageSquare,
};

/** Map a wire category code to the history filter key; unknown/0 is null. */
export function notificationCategoryKey(category: number): NotificationCategoryKey | null {
  const entry = (Object.entries(CATEGORY_CODE) as [NotificationCategoryKey, number][])
    .find(([, code]) => code === category);
  return entry?.[0] ?? null;
}

/** Pure filter so the SSR list tests cover the real category mapping. */
export function filterNotifications(
  items: readonly NotificationData[],
  filter: NotificationFilter,
): NotificationData[] {
  if (filter === 'all') return [...items];
  const code = CATEGORY_CODE[filter];
  return items.filter((item) => item.category === code);
}

/** Compact relative time shared by the history rows (settings namespace). */
export function formatNotificationTimeAgo(dateStr: string, t: TFunction): string {
  const parsed = Date.parse(dateStr);
  if (Number.isNaN(parsed)) return '';
  const diffMin = Math.floor((Date.now() - parsed) / 60_000);
  if (diffMin < 1) return t('settings.notifications.timeJustNow');
  if (diffMin < 60) return t('settings.notifications.timeMinutesAgo', { count: diffMin });
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return t('settings.notifications.timeHoursAgo', { count: diffH });
  const diffD = Math.floor(diffH / 24);
  return t('settings.notifications.timeDaysAgo', { count: diffD });
}

function resolveNotificationTitle(item: NotificationData, t: TFunction): string {
  if (item.title) return item.title;
  // Station payloads without an explicit title carry the author in metadata.
  if (item.metadata?.sender_name) return item.metadata.sender_name;
  return t('settings.notifications.fallbackTitle');
}

const toolbarStyle = {
  display: 'flex',
  flexWrap: 'wrap' as const,
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
};

const actionGroupStyle = {
  display: 'inline-flex',
  flexWrap: 'wrap' as const,
  alignItems: 'center',
  gap: 6,
};

const rowStyle = {
  display: 'flex',
  gap: 12,
  padding: '11px 4px',
  borderTop: '1px solid var(--pt-border, #e3e9e5)',
};

const glyphStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 30,
  height: 30,
  borderRadius: 999,
  flexShrink: 0,
  color: '#2f6a50',
  background: 'var(--pt-primarySubtle, rgba(47, 106, 80, 0.10))',
};

const chipStyle = {
  fontSize: 11,
  lineHeight: 1,
  padding: '4px 8px',
  borderRadius: 999,
  color: '#2f6a50',
  background: 'var(--pt-primarySubtle, rgba(47, 106, 80, 0.10))',
};

const unreadDotStyle = {
  width: 7,
  height: 7,
  borderRadius: 999,
  background: '#2f6a50',
  flexShrink: 0,
};

export interface NotificationHistoryListProps {
  readonly items: readonly NotificationData[];
  readonly filter: NotificationFilter;
  readonly unreadCount: number;
  readonly hasMore?: boolean;
  readonly onFilterChange: (filter: NotificationFilter) => void;
  readonly onMarkRead: (id: string) => void;
  readonly onMarkAllRead: () => void;
  readonly onDelete: (id: string) => void;
  readonly onClearAll: () => void;
  readonly onLoadMore?: () => void;
}

/**
 * Pure, store-free notification history list. The container owns data; this
 * component owns filtering and presentation so the SSR tests can exercise the
 * real mapping and action wiring without a Tauri runtime.
 */
export function NotificationHistoryList({
  items,
  filter,
  unreadCount,
  hasMore = false,
  onFilterChange,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearAll,
  onLoadMore,
}: NotificationHistoryListProps) {
  const { t } = useTranslation('settings');
  // Direct computation keeps this presentation component hook-free apart
  // from the i18n binding, so the SSR-style tests can invoke it as a pure
  // function and inspect action wiring.
  const visible = filterNotifications(items, filter);
  const isEmpty = visible.length === 0;

  const filterLabel = (value: NotificationFilter): string => {
    if (value === 'all') return t('settings.notifications.filter.all');
    return t(CATEGORY_LABEL_KEY[value]);
  };

  return (
    <div
      data-pt-notification-history
      data-filter={filter}
      data-count={visible.length}
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <div style={toolbarStyle}>
        <Segmented<NotificationFilter>
          density="compact"
          aria-label={t('settings.notifications.filterAria')}
          value={filter}
          onValueChange={(value) => onFilterChange(value ?? 'all')}
          options={NOTIFICATION_FILTERS.map((value) => ({
            value,
            label: filterLabel(value),
            attributes: { 'data-notif-filter': value } as Record<string, string>,
          }))}
        />
        <div style={actionGroupStyle}>
          <Button
            actionId="notification.mark-all-read"
            emphasis="quiet"
            density="compact"
            label={t('settings.notifications.markAllRead')}
            availability={unreadCount === 0
              ? { kind: 'disabled', reason: t('settings.notifications.markAllRead') }
              : undefined}
            onActivate={onMarkAllRead}
          />
          <Button
            actionId="notification.clear-all"
            emphasis="quiet"
            density="compact"
            tone="danger"
            label={t('settings.notifications.clearAll')}
            availability={items.length === 0
              ? { kind: 'disabled', reason: t('settings.notifications.clearAll') }
              : undefined}
            onActivate={onClearAll}
          />
        </div>
      </div>

      {isEmpty ? (
        <div data-pt-notification-empty style={{ padding: '24px 0' }}>
          <Empty
            description={filter === 'all'
              ? t('settings.notifications.empty')
              : t('settings.notifications.emptyFiltered')}
          />
        </div>
      ) : (
        <div data-pt-notification-list>
          {visible.map((item, index) => {
            const categoryKey = notificationCategoryKey(item.category);
            const CategoryIcon = categoryKey ? CATEGORY_ICON[categoryKey] : Bell;
            const unread = item.status === STATUS_UNREAD;
            const title = resolveNotificationTitle(item, t);
            return (
              <div
                key={item.id}
                data-pt-notification-id={item.id}
                data-unread={unread ? 'true' : 'false'}
                data-category={categoryKey ?? 'unknown'}
                style={{
                  ...rowStyle,
                  borderTop: index === 0 ? 'none' : rowStyle.borderTop,
                  background: unread
                    ? 'var(--pt-primarySubtle, rgba(47, 106, 80, 0.06))'
                    : 'transparent',
                  borderRadius: 10,
                }}
              >
                <span style={glyphStyle} aria-hidden="true">
                  <CategoryIcon size={15} strokeWidth={1.8} />
                </span>
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {unread && <span style={unreadDotStyle} aria-hidden="true" />}
                    <strong
                      style={{
                        fontSize: 13,
                        fontWeight: unread ? 650 : 550,
                        color: 'var(--pt-text, #1c2620)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {title}
                    </strong>
                    <time style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--pt-muted, #6b7a72)', flexShrink: 0 }}>
                      {formatNotificationTimeAgo(item.createdAt, t)}
                    </time>
                  </span>
                  {item.body ? (
                    <span
                      style={{
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        color: 'var(--pt-text-secondary, #46544c)',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {item.body}
                    </span>
                  ) : null}
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                    {categoryKey ? (
                      <span style={chipStyle}>{t(CATEGORY_LABEL_KEY[categoryKey])}</span>
                    ) : null}
                    <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 2 }}>
                      {unread ? (
                        <IconButton
                          actionId={`notification.mark-read.${item.id}`}
                          iconId="check"
                          iconSize={14}
                          density="compact"
                          emphasis="quiet"
                          label={t('settings.notifications.markRead')}
                          onActivate={() => onMarkRead(item.id)}
                        />
                      ) : null}
                      <IconButton
                        actionId={`notification.delete.${item.id}`}
                        iconId="delete"
                        iconSize={14}
                        density="compact"
                        emphasis="quiet"
                        tone="danger"
                        label={t('settings.notifications.delete')}
                        onActivate={() => onDelete(item.id)}
                      />
                    </span>
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {hasMore && onLoadMore ? (
        <Button
          actionId="notification.load-more"
          emphasis="quiet"
          density="compact"
          fullWidth
          label={t('settings.notifications.loadMore')}
          onActivate={onLoadMore}
        />
      ) : null}
    </div>
  );
}

/**
 * Settings → Notifications destination (D19). Reuses the single notification
 * store/data plane: history loading, read/delete/clear actions and unread
 * counts. Polling and SSE ingestion stay owned by their existing runtimes.
 */
export function NotificationsSettings() {
  const { t } = useTranslation('settings');
  const notifications = useNotificationStore((s) => s.notifications);
  const loading = useNotificationStore((s) => s.loading);
  const loadError = useNotificationStore((s) => s.loadError);
  const hasMore = useNotificationStore((s) => s.hasMore);
  const loadNotifications = useNotificationStore((s) => s.loadNotifications);
  const loadMore = useNotificationStore((s) => s.loadMore);
  const markRead = useNotificationStore((s) => s.markRead);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const deleteNotifications = useNotificationStore((s) => s.deleteNotifications);
  const clearAllNotifications = useNotificationStore((s) => s.clearAllNotifications);
  const [filter, setFilter] = useState<NotificationFilter>('all');

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const unreadCount = useMemo(
    () => notifications.filter((item) => item.status === STATUS_UNREAD).length,
    [notifications],
  );

  return (
    <SettingsContainer>
      <SettingsSection
        icon={<Bell size={18} />}
        title={t('settings.tab.notifications')}
        subtitle={t('settings.notifications.subtitle')}
      >
        {loading && notifications.length === 0 ? (
          <div data-pt-notification-loading style={{ display: 'flex', justifyContent: 'center', padding: '48px 0' }}>
            <Spin active />
          </div>
        ) : loadError && notifications.length === 0 ? (
          <div
            data-pt-notification-error
            style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 0' }}
          >
            <Alert
              tone="danger"
              title={t('settings.notifications.loadErrorTitle')}
              description={t('settings.notifications.loadErrorDescription')}
            />
            <div>
              <Button
                actionId="notification.retry"
                emphasis="secondary"
                density="compact"
                label={t('settings.notifications.retry')}
                onActivate={() => void loadNotifications()}
              />
            </div>
          </div>
        ) : (
          <>
            {loadError ? (
              <Alert
                tone="danger"
                title={t('settings.notifications.loadErrorTitle')}
                description={t('settings.notifications.loadErrorDescription')}
              />
            ) : null}
            <NotificationHistoryList
              items={notifications}
              filter={filter}
              unreadCount={unreadCount}
              hasMore={hasMore}
              onFilterChange={setFilter}
              onMarkRead={(id) => void markRead([id])}
              onMarkAllRead={() => void markAllRead()}
              onDelete={(id) => void deleteNotifications([id])}
              onClearAll={() => void clearAllNotifications()}
              onLoadMore={() => void loadMore()}
            />
          </>
        )}
      </SettingsSection>
    </SettingsContainer>
  );
}
