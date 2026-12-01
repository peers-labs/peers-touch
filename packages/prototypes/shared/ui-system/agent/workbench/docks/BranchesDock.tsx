import { useState } from 'react';
import { Button, Dialog, Empty, Flex, Icon, IconButton, Menu, ScrollArea, Tag, Text, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import type { TopicRecord } from '../../types';
import { ForkDialog } from '../../conversation/ForkDialog';
import type { ConversationController } from '../../conversation/useConversations';

/** Live independent topics, including nested forks and readable deleted-source ancestry. */
export function BranchesDock({ controller }: { controller: ConversationController }) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [query, setQuery] = useState('');
  const [forkOpen, setForkOpen] = useState(false);
  const [editing, setEditing] = useState<TopicRecord | null>(null);
  const [title, setTitle] = useState('');
  const [deleting, setDeleting] = useState<TopicRecord | null>(null);
  const family = controller.branches;
  const hasBranches = family.some(topic => topic.fork);
  const rows = family.filter(topic => `${topic.title} ${topic.fork?.prompt ?? ''}`
    .toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const current = family.find(topic => topic.id === controller.topicId);
  const source = controller.topics.find(topic => topic.id === current?.fork?.sourceTopicId);

  return (
    <ScrollArea className="pa-wb-dock" data-pt-wb-branches>
      <Flex direction="column" gap={12}>
        <Button actionId="wb.branch.create" emphasis="secondary" contentAlign="start"
          label={t('agent.wb.branches.create')} leading={<Icon iconId="git-branch" size={14} />}
          availability={!controller.topicId ? { kind: 'disabled', reason: t('agent.wb.branches.selectTopic') } : undefined}
          onActivate={() => setForkOpen(true)} />
        {current?.fork && (source
          ? <Button actionId="wb.branch.source" emphasis="quiet" contentAlign="start"
            label={t('agent.wb.branches.backToSource', { title: source.title })}
            leading={<Icon iconId="arrow-left" size={14} />} onActivate={() => controller.select(source.id)} />
          : <Text tone="muted">{t('agent.wb.branches.sourceDeleted')}</Text>)}
        {!hasBranches
          ? <Empty description={t('agent.wb.branches.empty')} />
          : (
            <>
              <TextField value={query} clearable density="compact"
                aria-label={t('agent.wb.branches.searchTopics')} placeholder={t('agent.wb.branches.searchTopics')}
                onValueChange={setQuery} onClear={() => setQuery('')} />
              {rows.map(topic => (
                <Flex key={topic.id} direction="column" gap={8}
                  className="pa-wb-branch" data-pt-wb-branch-item={topic.id}
                  data-selected={topic.id === controller.topicId || undefined}>
                  <Flex direction="row" align="center" justify="space-between" gap={8}>
                    <Text strong truncate title={topic.title}>{topic.title}</Text>
                    <Menu label={t('agent.topic.actions')} placement="bottom" actions={[
                      { id: `wb.branch.rename.${topic.id}`, label: t('agent.topic.rename'), iconId: 'pencil-line',
                        onActivate: () => { setEditing(topic); setTitle(topic.title); } },
                      { id: `wb.branch.pin.${topic.id}`, label: t(topic.pinned ? 'agent.topic.unpin' : 'agent.topic.pin'), iconId: 'pin',
                        onActivate: () => controller.pin(topic.id, !topic.pinned) },
                      { id: `wb.branch.delete.${topic.id}`, label: t('agent.common.delete'), iconId: 'delete', tone: 'danger',
                        onActivate: () => setDeleting(topic) },
                    ]}>
                      <IconButton actionId={`wb.branch.menu.${topic.id}`} iconId="more-horizontal"
                        iconSize={14} emphasis="quiet" density="compact" label={t('agent.topic.actions')} />
                    </Menu>
                  </Flex>
                  <Flex direction="row" align="center" gap={8}>
                    <Tag tone="neutral">{t(topic.fork ? 'agent.wb.branches.branch' : 'agent.wb.branches.source')}</Tag>
                    {topic.id === controller.topicId && <Tag tone="info">{t('agent.wb.branches.current')}</Tag>}
                    <Text tone="muted" className="pa-wb-branch__time">
                      {new Date(topic.fork?.createdAt ?? topic.updatedAt).toLocaleString(prefs.locale, {
                        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                      })}
                    </Text>
                  </Flex>
                  {topic.fork && <Text tone="secondary" className="pa-wb-branch__snippet">
                    {topic.fork.prompt || t('agent.wb.branches.complete')}
                  </Text>}
                  <Button actionId={`wb.branch.switch.${topic.id}`} emphasis="quiet" density="compact"
                    contentAlign="start" label={t('agent.wb.branches.switch')}
                    leading={<Icon iconId="message-square" size={13} />}
                    data-pt-wb-branch-switch={topic.id}
                    availability={topic.id === controller.topicId
                      ? { kind: 'disabled', reason: t('agent.wb.branches.current') } : undefined}
                    onActivate={() => controller.select(topic.id)} />
                </Flex>
              ))}
              {!rows.length && <Empty description={t('agent.wb.branches.searchEmpty')} />}
            </>
          )}
      </Flex>
      {forkOpen && <ForkDialog controller={controller} onClose={() => setForkOpen(false)} />}
      <Dialog open={!!editing} title={t('agent.topic.rename')} width={400}
        closeLabel={t('agent.common.cancel')} onDismiss={() => setEditing(null)}
        footer={<Button actionId="wb.branch.rename.confirm" label={t('agent.wb.branches.save')} emphasis="primary"
          availability={!title.trim() ? { kind: 'disabled', reason: t('agent.wb.branches.nameRequired') } : undefined}
          onActivate={() => { if (editing) controller.rename(editing.id, title); setEditing(null); }} />}>
        <TextField autoFocus value={title} aria-label={t('agent.topic.rename')} onValueChange={setTitle}
          onEnter={() => { if (editing && title.trim()) { controller.rename(editing.id, title); setEditing(null); } }} />
      </Dialog>
      <Dialog open={!!deleting} title={t('agent.topic.delete.title', { count: 1 })}
        description={t('agent.wb.branches.deleteHint')} closeLabel={t('agent.common.cancel')}
        onDismiss={() => setDeleting(null)}
        footer={<Flex direction="row" justify="flex-end" gap={8}>
          <Button actionId="wb.branch.delete.cancel" label={t('agent.common.cancel')} emphasis="quiet"
            onActivate={() => setDeleting(null)} />
          <Button actionId="wb.branch.delete.confirm" label={t('agent.common.delete')} tone="danger" emphasis="primary"
            onActivate={() => { if (deleting) controller.discard([], [deleting.id]); setDeleting(null); }} />
        </Flex>} />
    </ScrollArea>
  );
}
