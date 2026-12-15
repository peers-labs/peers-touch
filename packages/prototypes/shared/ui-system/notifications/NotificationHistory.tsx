/**
 * NotificationHistory — the D19 destination for system/task/social/chat
 * notifications inside Settings → Notifications.
 *
 * The outer-rail bell was removed (D19): there is no longer a transient
 * popover inbox. The durable record lives here as a filterable, manageable
 * list. The notification data plane (event bus / seeds) is unchanged; this
 * component only presents local prototype state. Friend requests remain
 * actionable in Chat → Contacts (D20); this history is a record, not the
 * decision surface.
 */
import { useMemo, useState, type ComponentType } from 'react';
import {
  AtSign, Bell, CalendarCheck, History, Info,
  UserCheck, UserPlus, type LucideProps,
} from 'lucide-react';
import { Button, Empty, IconButton, ListSection, Segmented } from '@peers-touch/ui';
import { useT } from '../prefs';
import {
  NOTIFICATION_SEEDS,
  type AppNotification, type NotificationCategory, type NotificationKind,
} from './notifications-data';
import './notifications.css';

const HEADING_ICON = 14;

type HistoryFilter = 'all' | NotificationCategory;

const KIND_ICON: Record<NotificationKind, ComponentType<LucideProps>> = {
  'friend-request': UserPlus,
  'friend-accepted': UserCheck,
  mention: AtSign,
  task: CalendarCheck,
  system: Info,
};

const FILTERS: readonly HistoryFilter[] = ['all', 'system', 'task', 'social', 'chat'];

export function NotificationHistory() {
  const { t } = useT();
  const [items, setItems] = useState<AppNotification[]>(NOTIFICATION_SEEDS);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [cleared, setCleared] = useState(false);

  const unread = items.filter(item => item.unread).length;
  const visible = useMemo(
    () => (filter === 'all' ? items : items.filter(item => item.category === filter)),
    [items, filter],
  );

  const markRead = (id: string) => setItems(list =>
    list.map(item => (item.id === id ? { ...item, unread: false } : item)));
  const markAllRead = () => setItems(list => list.map(item => ({ ...item, unread: false })));
  const remove = (id: string) => setItems(list => list.filter(item => item.id !== id));
  const clearAll = () => {
    setItems([]);
    setCleared(true);
  };

  const filterLabel = (value: HistoryFilter): string =>
    value === 'all' ? t('notif.filter.all') : t(`notif.category.${value}`);

  return (
    <ListSection inset icon={<History size={HEADING_ICON} strokeWidth={1.8} />}
      title={t('notif.historyTitle')} description={t('notif.historyDesc')}
      toolbar={
        <Segmented<HistoryFilter> density="compact" value={filter}
          aria-label={t('notif.historyTitle')}
          onValueChange={value => { setFilter(value ?? 'all'); setCleared(false); }}
          options={FILTERS.map(value => ({
            value,
            label: filterLabel(value),
            attributes: { 'data-notif-filter': value } as Record<string, string>,
          }))} />
      }
      actions={
        <>
          <Button actionId="notification.read-all" emphasis="quiet" density="compact"
            label={t('notif.markAllRead')}
            availability={unread === 0 ? { kind: 'disabled', reason: t('notif.markAllRead') } : { kind: 'enabled' }}
            onActivate={markAllRead} />
          <Button actionId="notification.clear-all" emphasis="quiet" density="compact"
            tone="danger" label={t('notif.clearAll')}
            availability={items.length === 0 ? { kind: 'disabled', reason: t('notif.clearAll') } : { kind: 'enabled' }}
            onActivate={clearAll} />
        </>
      }>
      <div className="sk-notif-history-list" data-notif-history data-filter={filter}
        data-unread={unread} data-count={visible.length}>
        {visible.length === 0
          ? <Empty className="sk-notif-empty" description={cleared ? t('notif.cleared') : t('notif.empty')} />
          : visible.map(item => {
              const KindIcon = KIND_ICON[item.kind] ?? Bell;
              return (
                <div key={item.id} className={`sk-notif-item${item.unread ? ' is-unread' : ''}`}
                  data-notification-id={item.id} data-unread={item.unread ? 'true' : 'false'}
                  data-category={item.category}>
                  <span className="sk-notif-icon" aria-hidden="true"><KindIcon size={14} /></span>
                  <span className="sk-notif-content">
                    <span className="sk-notif-line">
                      <strong className="sk-notif-name">{item.title}</strong>
                      <time>{item.at}</time>
                    </span>
                    {item.body && <span className="sk-notif-body">{item.body}</span>}
                    <span className="sk-notif-chip">{t(`notif.category.${item.category}`)}</span>
                  </span>
                  <span className="sk-notif-actions">
                    {item.unread && (
                      <IconButton actionId={`notification.read.${item.id}`} iconId="check" iconSize={13}
                        density="compact" emphasis="quiet" label={t('notif.markRead')}
                        onActivate={() => markRead(item.id)} />
                    )}
                    <IconButton actionId={`notification.delete.${item.id}`} iconId="delete" iconSize={13}
                      density="compact" emphasis="quiet" className="is-danger" label={t('notif.delete')}
                      onActivate={() => remove(item.id)} />
                  </span>
                </div>
              );
            })}
      </div>
    </ListSection>
  );
}
