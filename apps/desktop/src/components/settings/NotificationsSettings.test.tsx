import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { TFunction } from 'i18next';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  filterNotifications,
  formatNotificationTimeAgo,
  NotificationHistoryList,
  notificationCategoryKey,
  type NotificationFilter,
} from './NotificationsSettings';
import type { NotificationData } from '../../services/desktop_api';

function notification(overrides: Partial<NotificationData> = {}): NotificationData {
  return {
    id: 'nt-1',
    recipientPtid: 'ptid:me',
    actorPtid: 'ptid:them',
    type: 200,
    category: 1,
    status: 1,
    targetType: '',
    targetId: '',
    title: 'Friend request',
    body: '',
    metadata: {},
    groupKey: 'group-1',
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...overrides,
  };
}

function baseProps(overrides: Partial<Parameters<typeof NotificationHistoryList>[0]> = {}) {
  return {
    items: [],
    filter: 'all' as NotificationFilter,
    unreadCount: 0,
    onFilterChange: vi.fn(),
    onMarkRead: vi.fn(),
    onMarkAllRead: vi.fn(),
    onDelete: vi.fn(),
    onClearAll: vi.fn(),
    ...overrides,
  };
}

type AnyElement = ReactElement<Record<string, unknown>>;

/** Depth-first search for the first React element matching a predicate. */
function findElement(
  root: ReactElement,
  predicate: (element: AnyElement) => boolean,
): AnyElement | null {
  let found: AnyElement | null = null;
  const visit = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(visit);
    if (!node || typeof node !== 'object') return false;
    const candidate = node as ReactElement;
    if (!candidate.props || typeof candidate.props !== 'object') return false;
    const element = candidate as AnyElement;
    if (predicate(element)) {
      found = element;
      return true;
    }
    return visit(element.props.children);
  };
  visit(root);
  return found;
}

function findByActionId(root: ReactElement, actionId: string): AnyElement | null {
  return findElement(root, (element) => element.props.actionId === actionId);
}

function activate(element: AnyElement | null): void {
  (element?.props.onActivate as (() => void) | undefined)?.();
}

describe('notification category mapping (proto codes)', () => {
  it('maps 1/2/3/4 to social/chat/system/task without swapping system and task', () => {
    expect(notificationCategoryKey(1)).toBe('social');
    expect(notificationCategoryKey(2)).toBe('chat');
    expect(notificationCategoryKey(3)).toBe('system');
    expect(notificationCategoryKey(4)).toBe('task');
  });

  it('returns null for unspecified or unknown categories', () => {
    expect(notificationCategoryKey(0)).toBeNull();
    expect(notificationCategoryKey(99)).toBeNull();
  });

  it('filters by the real proto category code', () => {
    const items = [
      notification({ id: 's', category: 3 }),
      notification({ id: 't', category: 4 }),
      notification({ id: 'c', category: 2 }),
    ];
    expect(filterNotifications(items, 'system').map((item) => item.id)).toEqual(['s']);
    expect(filterNotifications(items, 'task').map((item) => item.id)).toEqual(['t']);
    expect(filterNotifications(items, 'chat').map((item) => item.id)).toEqual(['c']);
    expect(filterNotifications(items, 'all')).toHaveLength(3);
  });
});

describe('formatNotificationTimeAgo', () => {
  const t = ((key: string) => key) as unknown as TFunction;
  it('returns an empty string for unparseable dates', () => {
    expect(formatNotificationTimeAgo('not-a-date', t)).toBe('');
  });
  it('selects the matching relative-time key', () => {
    expect(formatNotificationTimeAgo(new Date().toISOString(), t)).toBe('settings.notifications.timeJustNow');
    expect(formatNotificationTimeAgo(new Date(Date.now() - 3 * 60_000).toISOString(), t))
      .toBe('settings.notifications.timeMinutesAgo');
    expect(formatNotificationTimeAgo(new Date(Date.now() - 3 * 3_600_000).toISOString(), t))
      .toBe('settings.notifications.timeHoursAgo');
    expect(formatNotificationTimeAgo(new Date(Date.now() - 4 * 86_400_000).toISOString(), t))
      .toBe('settings.notifications.timeDaysAgo');
  });
});

describe('NotificationHistoryList SSR', () => {
  it('renders all five filters and the bulk actions', () => {
    const html = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps()} />,
    );
    expect(html).toContain('data-pt-notification-history');
    expect(html).toContain('settings.notifications.filter.all');
    expect(html).toContain('settings.notifications.category.system');
    expect(html).toContain('settings.notifications.category.task');
    expect(html).toContain('settings.notifications.category.social');
    expect(html).toContain('settings.notifications.category.chat');
    expect(html).toContain('notification.mark-all-read');
    expect(html).toContain('notification.clear-all');
  });

  it('renders the empty state when there are no notifications', () => {
    const html = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps({ items: [] })} />,
    );
    expect(html).toContain('data-pt-notification-empty');
    expect(html).toContain('settings.notifications.empty');
  });

  it('renders the category-scoped empty state when a filter has no matches', () => {
    const html = renderToStaticMarkup(
      <NotificationHistoryList
        {...baseProps({
          filter: 'task',
          items: [notification({ id: 'social-only', category: 1 })],
        })}
      />,
    );
    expect(html).toContain('settings.notifications.emptyFiltered');
    expect(html).not.toContain('data-pt-notification-id');
  });

  it('renders proto-correct category tags and unread styling', () => {
    const items = [
      notification({ id: 'sys', category: 3, status: 1, title: 'System alert' }),
      notification({ id: 'task', category: 4, status: 2, title: 'Task done' }),
    ];
    const html = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps({ items, unreadCount: 1 })} />,
    );
    expect(html).toContain('data-pt-notification-id="sys"');
    expect(html).toContain('data-category="system"');
    expect(html).toContain('data-unread="true"');
    expect(html).toContain('data-pt-notification-id="task"');
    expect(html).toContain('data-category="task"');
    expect(html).toContain('data-unread="false"');
    expect(html).toContain('settings.notifications.category.system');
    expect(html).toContain('settings.notifications.category.task');
    // The unread row offers mark-read; the read row does not.
    expect(html).toContain('notification.mark-read.sys');
    expect(html).not.toContain('notification.mark-read.task');
    expect(html).toContain('notification.delete.sys');
    expect(html).toContain('notification.delete.task');
  });

  it('falls back to sender name and the generic title key', () => {
    const withSender = notification({ id: 'sender', title: '', metadata: { sender_name: 'Ayan' } });
    const html = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps({ items: [withSender] })} />,
    );
    expect(html).toContain('Ayan');

    const bare = notification({ id: 'bare', title: '', metadata: {} });
    const bareHtml = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps({ items: [bare] })} />,
    );
    expect(bareHtml).toContain('settings.notifications.fallbackTitle');
  });

  it('renders a load-more control only when the store reports more pages', () => {
    const withoutMore = renderToStaticMarkup(
      <NotificationHistoryList {...baseProps({ items: [notification()] })} />,
    );
    expect(withoutMore).not.toContain('notification.load-more');

    const withMore = renderToStaticMarkup(
      <NotificationHistoryList
        {...baseProps({ items: [notification()], hasMore: true, onLoadMore: vi.fn() })}
      />,
    );
    expect(withMore).toContain('notification.load-more');
  });
});

describe('NotificationHistoryList action wiring', () => {
  it('wires mark-all-read and clear-all buttons', () => {
    const onMarkAllRead = vi.fn();
    const onClearAll = vi.fn();
    const element = NotificationHistoryList(baseProps({
      items: [notification()],
      unreadCount: 1,
      onMarkAllRead,
      onClearAll,
    }));

    const markAll = findByActionId(element, 'notification.mark-all-read');
    expect(markAll).not.toBeNull();
    activate(markAll);
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);

    const clearAll = findByActionId(element, 'notification.clear-all');
    expect(clearAll).not.toBeNull();
    activate(clearAll);
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it('wires per-item mark-read and delete with the notification id', () => {
    const onMarkRead = vi.fn();
    const onDelete = vi.fn();
    const element = NotificationHistoryList(baseProps({
      items: [notification({ id: 'nt-9', status: 1 })],
      onMarkRead,
      onDelete,
    }));

    const markRead = findByActionId(element, 'notification.mark-read.nt-9');
    expect(markRead).not.toBeNull();
    activate(markRead);
    expect(onMarkRead).toHaveBeenCalledWith('nt-9');

    const remove = findByActionId(element, 'notification.delete.nt-9');
    expect(remove).not.toBeNull();
    activate(remove);
    expect(onDelete).toHaveBeenCalledWith('nt-9');
  });

  it('wires the segmented filter change', () => {
    const onFilterChange = vi.fn();
    const element = NotificationHistoryList(baseProps({ onFilterChange }));
    const segmented = findElement(
      element,
      (candidate) => typeof candidate.props?.onValueChange === 'function'
        && Array.isArray(candidate.props?.options),
    );
    expect(segmented).not.toBeNull();
    (segmented?.props.onValueChange as (value: NotificationFilter) => void | undefined)?.('system');
    expect(onFilterChange).toHaveBeenCalledWith('system');
  });

  it('wires load-more to the store pagination action', () => {
    const onLoadMore = vi.fn();
    const element = NotificationHistoryList(baseProps({ hasMore: true, onLoadMore }));
    const loadMore = findByActionId(element, 'notification.load-more');
    expect(loadMore).not.toBeNull();
    activate(loadMore);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
