import { useRef, useState, type RefObject } from 'react';
import { Alert, Button, Flex, Icon, IconButton, Menu, Popover, Tag, Text, TextArea, TextField, Toggle, useCommandSuggestions, type ComposerResourceItem } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import { chatModels, resolveModel, type AiCatalog } from '../../ai-catalog';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import type { ExtensionRecord } from '../profile/types';
import { WORKSPACE_CHOICES } from './composer-data';
import { SLASH_COMMANDS, SAMPLE_ATTACHMENTS } from './conversation-data';
import { ComposerMenu } from './ComposerMenu';
import { ChoiceLabel, ChoiceMark } from './ComposerChoice';
import { draftId, type ComposerDraft } from './composer-state';
import type { AttachmentView } from './types';
import { CommandSuggestions } from './CommandSuggestions';

export type { ComposerDraft } from './composer-state';
interface ComposerProps {
  draft: ComposerDraft;
  catalog: AiCatalog;
  streaming: boolean;
  paused: boolean;
  editingPosition?: number;
  onCancelEdit?: () => void;
  extensions: readonly ExtensionRecord[];
  artifacts: AttachmentView[];
  recent: readonly ComposerResourceItem[];
  onPickRecent: (id: string) => void;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
  onSend: () => void;
  onStop: () => void;
  composerRef?: RefObject<HTMLTextAreaElement | null>;
}

/** Content first; all context controls share the inside bottom baseline. */
export function Composer({ draft, catalog, streaming, paused, editingPosition, onCancelEdit, extensions, artifacts, recent, onPickRecent, onDraftChange, onSend, onStop, composerRef }: ComposerProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [modelQuery, setModelQuery] = useState('');
  const localInputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = composerRef ?? localInputRef;
  const selection = resolveModel(catalog, draft.modelId);
  const model = selection.model;
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const recovery = selection.unavailable ? copy[`chat.model.unavailable.${selection.unavailable}`] : null;
  const selected = extensions.filter(item => item.enabled && draft.extensionIds.includes(item.capabilityId));
  const modelChoices = chatModels(catalog.providers)
    .filter(item => item.usable && `${item.label} ${item.provider}`.toLocaleLowerCase().includes(modelQuery.toLocaleLowerCase()));
  const permissionActions = [
    { id: 'composer.permission.ask',
      label: <ChoiceLabel label={t('agent.composer.permissionAsk')} description={t('agent.composer.askHint')} />,
      leading: <ChoiceMark selected={!draft.fullAccess} />,
      onActivate: () => onDraftChange({ fullAccess: false }) },
    { id: 'composer.permission.full',
      label: <ChoiceLabel label={t('agent.composer.fullAccessOn')} description={t('agent.composer.fullHint')} />,
      leading: <ChoiceMark selected={draft.fullAccess} />,
      onActivate: () => onDraftChange({ fullAccess: true }) },
    { id: 'composer.permission.separator', kind: 'separator' as const, label: '' },
    ...WORKSPACE_CHOICES.map(choice => ({
      id: `workspace.choice.${choice.id}`,
      label: <ChoiceLabel label={t(choice.kind === 'local' ? 'agent.composer.localWorkspace' : 'agent.composer.sandboxWorkspace')}
        description={choice.kind === 'local' ? choice.label.split(' · ')[1] : 'Station /workspace'} />,
      leading: <ChoiceMark selected={choice.id === draft.workspaceId} />,
      onActivate: () => onDraftChange({ workspaceId: choice.id }),
    })),
  ];
  const toggleExtension = (id: string) => onDraftChange({
    extensionIds: draft.extensionIds.includes(id)
      ? draft.extensionIds.filter(item => item !== id) : [...draft.extensionIds, id],
  });
  const attach = (items: AttachmentView[]) => {
    onDraftChange({
      attachments: [...draft.attachments, ...items.filter(item =>
        !draft.attachments.some(existing => existing.id === item.id))],
    });
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };
  const submit = () => { if (draft.text.trim() && !selection.unavailable) onSend(); };
  const sendAvailability = recovery ? { kind: 'disabled' as const, reason: recovery }
    : draft.text.trim() ? undefined : { kind: 'disabled' as const, reason: t('agent.composer.empty') };
  const selectCommand = (command: string) => {
    onDraftChange({ text: [draft.text, command].filter(Boolean).join('\n') });
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };
  const suggestions = useCommandSuggestions(draft.text, SLASH_COMMANDS.map(command => ({
    id: command.id, token: command.label.replace(/^\//, ''), description: command.hint,
  })), command => onDraftChange({ text: `/${command.token} ` }));
  return (
    <div className="pa-composer" data-pt-agent-composer data-queue-editing={editingPosition !== undefined || undefined}>
      {recovery && <Alert tone="danger" variant="inline" role="status"
        data-pt-agent-model-unavailable={selection.unavailable}
        title={<span data-pt-agent-model-recovery-text>{recovery}</span>} />}
      {editingPosition !== undefined && (
        <Flex direction="row" align="center" gap={4} className="pa-composer__edit-bar">
          <Text tone="muted">{t('agent.queue.editingPosition', { position: editingPosition })}</Text>
          <span className="pa-composer__footer-spacer" />
          <Button actionId="queue.edit.cancel" emphasis="quiet" density="compact"
            label={t('agent.common.cancel')} onActivate={onCancelEdit} />
        </Flex>
      )}
      {draft.attachments.length > 0 && (
        <div className="pa-composer__attachments">
          {draft.attachments.map(attachment => (
            <Tag key={attachment.id} tone="neutral" className="pa-attachment-chip">
              <Text truncate className="pa-attachment-name">{attachment.name}</Text>
              <IconButton actionId={`attachment.remove.${attachment.id}`} iconId="close" iconSize={12}
                label={t('agent.composer.removeAttachment', { name: attachment.name })} emphasis="quiet" density="compact"
                onActivate={() => onDraftChange({
                  attachments: draft.attachments.filter(item => item.id !== attachment.id),
                })} />
            </Tag>
          ))}
        </div>
      )}
      <div className="pa-composer__input">
        <CommandSuggestions items={suggestions.items} activeIndex={suggestions.activeIndex}
          label={t('agent.composer.slash')} onSelect={suggestions.select} />
        <TextArea ref={inputRef} autoFocus value={draft.text} minimumRows={3} maximumRows={8} framing="embedded"
          aria-label={t('agent.composer.placeholder')} placeholder={t('agent.composer.placeholder')}
          data-pt-agent-composer-input onValueChange={text => onDraftChange({ text })}
          onKeyDown={suggestions.onKeyDown} onEnter={event => {
            if (event.defaultPrevented) return;
            if (event.shiftKey) return;
            event.preventDefault(); submit();
          }} />
      </div>
      <Flex direction="row" align="center" className="pa-composer__footer">
        <Flex direction="row" align="center" gap={2} className="pa-composer__tools">
          <input ref={fileInputRef} type="file" hidden multiple onChange={event => {
            attach(Array.from(event.currentTarget.files ?? []).map(file => ({
              id: draftId(), name: file.name, source: 'upload',
              kind: file.type.startsWith('image/') ? 'image' : 'file',
              sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
            })));
            event.currentTarget.value = '';
          }} />
          <ComposerMenu workspaceId={draft.workspaceId} artifacts={artifacts} recent={recent} onAttach={attach}
            onPickAttachment={() => fileInputRef.current?.click()} onPickRecent={onPickRecent} />
          <Menu label={t('agent.composer.permission')} placement="top" actions={permissionActions}
            className="pa-composer-menu">
            <Button actionId="composer.full-access-chip" emphasis="quiet" density="compact"
              leading={<Icon iconId={draft.fullAccess ? 'shield-alert' : 'shield-check'} size={14} />}
              label={t(draft.fullAccess ? 'agent.composer.fullAccessOn' : 'agent.composer.permissionAsk')}
              trailing={<Icon iconId="chevron-down" size={12} />}
              data-pt-agent-full-access={draft.fullAccess} />
          </Menu>
          <Popover label={t('agent.composer.plugins')} placement="top" content={(
            <div className="pa-pop-panel">
              <Text strong>{t('agent.composer.plugins')}</Text>
              <Text tone="secondary">{t('agent.composer.pluginsHint')}</Text>
              {extensions.length ? extensions.map(item => (
                <Toggle key={item.capabilityId} actionId={`composer.extension.${item.capabilityId}`}
                  emphasis="quiet" density="compact" fullWidth contentAlign="start"
                  className="pa-capability-toggle"
                  aria-label={item.name}
                  selected={selected.some(value => value.capabilityId === item.capabilityId)}
                  leading={<ChoiceMark selected={selected.some(value => value.capabilityId === item.capabilityId)} />}
                  availability={item.enabled ? undefined
                    : { kind: 'disabled', reason: t('agent.context.extensionDisabled') }}
                  onSelectedChange={() => toggleExtension(item.capabilityId)}>
                  <ChoiceLabel label={item.name} description={item.kind === 'skill' ? 'Skill' : 'MCP'} />
                </Toggle>
              )) : <Text tone="secondary">{t('agent.composer.extensionsEmpty')}</Text>}
            </div>
          )}>
            <Button actionId="composer.plugins" emphasis="quiet" density="compact"
              leading={<Icon iconId="layers" size={14} />}
              label={t('agent.composer.pluginCount', { count: selected.length })}
              trailing={<Icon iconId="chevron-down" size={12} />} />
          </Popover>
        </Flex>
        <span className="pa-composer__footer-spacer" />
        <Flex direction="row" align="center" gap={4} className="pa-composer__actions">
          <Menu label={t('agent.composer.model')} placement="top" className="pa-composer-menu"
            onOpenChange={open => { if (!open) setModelQuery(''); }}
            actions={[{
              id: 'model.choice.inherit',
              label: <ChoiceLabel label={t('ai.models.default')} description={resolveModel(catalog, '').model?.label} />,
              leading: <ChoiceMark selected={!draft.modelId} />,
              onActivate: () => onDraftChange({ modelId: '' }),
            }, ...modelChoices.map(item => ({
              id: `model.choice.${item.id}`,
              label: <ChoiceLabel label={item.label} description={item.provider} />,
              leading: <ChoiceMark selected={!!draft.modelId && item.id === draft.modelId} />,
              onActivate: () => onDraftChange({ modelId: item.id }),
            }))]}
            contentFrame={content => (
              <Flex direction="column" gap={4}>
                <TextField value={modelQuery} aria-label={t('agent.composer.modelSearch')}
                  placeholder={t('agent.composer.modelSearch')} appearance="search" density="compact"
                  onValueChange={setModelQuery} />
                {content}
                {!modelChoices.length && <Text tone="muted">{t('agent.composer.modelsEmpty')}</Text>}
              </Flex>
            )}>
            <Button actionId="composer.model" emphasis="quiet" density="compact"
              label={model?.label ?? t('agent.composer.model')} data-pt-agent-model-picker
              trailing={<Icon iconId="chevron-down" size={12} />} />
          </Menu>
          {editingPosition !== undefined && (
            <IconButton actionId="queue.edit.save" iconId="check" iconSize={16} emphasis="primary" appearance="composer"
              label={t('agent.queue.save')} data-pt-queue-save
              availability={sendAvailability} onActivate={submit} />
          )}
          {streaming ? (
            <IconButton actionId="agent.stop" iconId="square" iconSize={15} emphasis="primary" appearance="composer"
              label={t('agent.composer.stop')} data-pt-agent-stop onActivate={onStop} />
          ) : editingPosition === undefined ? (
            <IconButton actionId="agent.composer-send" iconId="send" iconSize={16} emphasis="primary" appearance="composer"
              label={t(paused ? 'agent.queue.add' : 'agent.composer.send')} data-pt-agent-composer-send
              availability={sendAvailability} onActivate={submit} />
          ) : null}
        </Flex>
      </Flex>
    </div>
  );
}

export function sampleAttachments(): AttachmentView[] {
  return SAMPLE_ATTACHMENTS.map((item, index) => ({ ...item, id: `sample-${index}` }));
}
