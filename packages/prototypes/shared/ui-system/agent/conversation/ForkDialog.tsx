import { useRef, useState } from 'react';
import { Button, Dialog, Empty, Flex, Icon, ScrollArea, Text, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { ConversationController } from './useConversations';

/** Searchable user-turn boundary picker, latest first, matching OpenCode's fork flow. */
export function ForkDialog({ controller, onClose }: {
  controller: ConversationController;
  onClose: () => void;
}) {
  const t = makeTranslate(usePrefs().locale);
  const [query, setQuery] = useState('');
  const committed = useRef(false);
  const fork = (messageId?: string) => {
    committed.current = true;
    controller.fork(messageId);
    onClose();
  };
  const messages = [...(controller.session?.messages ?? [])].reverse().filter(message =>
    message.role === 'user' && `${message.content ?? ''} ${message.attachments?.map(item => item.name).join(' ') ?? ''}`
      .toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return (
    <Dialog open title={t('agent.wb.branches.create')} width={480}
      description={t('agent.wb.branches.explanation')}
      closeLabel={t('agent.common.cancel')} onDismiss={onClose}
      returnFocus={() => committed.current ? controller.composerRef.current : null}
      footer={<Button actionId="agent.fork.complete" emphasis="quiet"
        label={t('agent.wb.branches.complete')}
        onActivate={() => fork()} />}>
      <Flex direction="column" gap={12}>
        <TextField autoFocus clearable value={query} density="compact"
          aria-label={t('agent.wb.branches.searchMessages')}
          placeholder={t('agent.wb.branches.searchMessages')}
          onValueChange={setQuery} onClear={() => setQuery('')} />
        <ScrollArea maxHeight={320}>
          <Flex direction="column" gap={4}>
            {messages.map(message => (
              <Button key={message.id} actionId={`agent.fork.from.${message.id}`}
                emphasis="quiet" fullWidth contentAlign="start"
                className="pa-fork-choice" data-pt-fork-choice={message.id}
                onActivate={() => fork(message.id)}>
                <Icon iconId="git-branch" size={15} />
                <Flex direction="column" className="pa-fork-choice__text">
                  <Text truncate>{message.content || t('agent.wb.branches.attachmentMessage')}</Text>
                  <Text tone="muted" truncate>
                    {message.timestamp}{message.attachments?.length ? ` · ${message.attachments.map(item => item.name).join(', ')}` : ''}
                  </Text>
                </Flex>
              </Button>
            ))}
            {!messages.length && <Empty description={t('agent.wb.branches.noMessages')} />}
          </Flex>
        </ScrollArea>
      </Flex>
    </Dialog>
  );
}
