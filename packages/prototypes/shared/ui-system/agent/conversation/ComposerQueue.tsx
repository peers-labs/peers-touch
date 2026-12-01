import { useState } from 'react';
import { Flex, Icon, IconButton, ListSection, ReorderableList, ScrollArea, Text } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { QueuedDraft } from './composer-state';

/** Pending snapshots share one compact well immediately above the composer. */
export function ComposerQueue({
  queue, paused, editingId, editingEmpty, onPauseChange, onEdit, onDelete, onRunNow, onReorder,
}: {
  queue: QueuedDraft[];
  paused: boolean;
  editingId?: string;
  editingEmpty?: boolean;
  onPauseChange: (paused: boolean) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onRunNow: (id: string) => void;
  onReorder: (ids: readonly string[]) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [expanded, setExpanded] = useState(true);
  if (!queue.length) return null;
  const editAvailability = editingId ? { kind: 'disabled' as const, reason: t('agent.queue.editFirst') } : undefined;
  return (
    <ListSection inset className="pa-composer-queue" data-pt-composer-queue data-paused={paused} data-expanded={expanded}
      aria-label={t('agent.queue.count', { count: queue.length })}
      footer={(
        <Flex direction="row" align="center" gap={4} className="pa-composer-queue__footer">
          <IconButton actionId="queue.pause" iconId={paused ? 'play' : 'pause'} iconSize={16}
            label={t(paused ? 'agent.queue.start' : 'agent.queue.pause')} emphasis="quiet" density="compact"
            availability={editAvailability} onActivate={() => onPauseChange(!paused)} />
          <Text tone="muted" className="pa-composer-queue__status">
            {t(paused ? 'agent.queue.pausedCount' : 'agent.queue.waitingCount', { count: queue.length })}
          </Text>
          <span className="pa-composer__footer-spacer" />
          <IconButton actionId="queue.expand" iconId={expanded ? 'chevron-up' : 'chevron-down'} iconSize={16}
            label={t(expanded ? 'agent.queue.collapse' : 'agent.queue.expand')} emphasis="quiet" density="compact"
            aria-expanded={expanded} onActivate={() => setExpanded(value => !value)} />
        </Flex>
      )}>
      {expanded && (
        <ScrollArea className="pa-composer-queue__list">
          <ReorderableList items={queue} itemKey={item => item.id} itemLabel={item => item.draft.text}
            label={t('agent.queue.count', { count: queue.length })} density="compact"
            onOrderChange={items => onReorder(items.map(item => item.id))}
            labels={{
              handle: t('agent.queue.reorder'), instructions: t('agent.queue.reorderKeys'),
              moveUp: t('agent.queue.moveUp'), moveDown: t('agent.queue.moveDown'),
              first: t('agent.queue.first'), last: t('agent.queue.last'),
              position: (position, count) => t('agent.queue.orderPosition', { position, count }),
            }}
            renderItem={item => (
              <Flex direction="row" align="center" gap={8} className="pa-composer-queue__summary"
                data-pt-queue-item={item.id} data-editing={item.id === editingId || undefined}>
                <Text tone="muted"><Icon iconId={item.id === editingId ? 'pencil-line' : 'clock'} size={16} /></Text>
                <Text truncate className="pa-composer-queue__text" title={item.draft.text}>{item.draft.text}</Text>
              </Flex>
            )}
            renderActions={item => <>
              <IconButton actionId={`queue.edit.${item.id}`} iconId="pencil-line" iconSize={16}
                label={t('agent.queue.edit')} emphasis="quiet" density="compact" availability={editAvailability}
                onActivate={() => onEdit(item.id)} />
              <IconButton actionId={`queue.run-now.${item.id}`} iconId="arrow-up" iconSize={16}
                label={t('agent.queue.runNow')} emphasis="quiet" density="compact"
                availability={item.id === editingId && editingEmpty
                  ? { kind: 'disabled', reason: t('agent.queue.emptyRun') } : undefined}
                onActivate={() => onRunNow(item.id)} />
              <IconButton actionId={`queue.delete.${item.id}`} iconId="delete" iconSize={16}
                label={t('agent.queue.delete')} emphasis="quiet" density="compact"
                availability={item.id === editingId ? editAvailability : undefined}
                onActivate={() => onDelete(item.id)} />
            </>} />
        </ScrollArea>
      )}
    </ListSection>
  );
}
