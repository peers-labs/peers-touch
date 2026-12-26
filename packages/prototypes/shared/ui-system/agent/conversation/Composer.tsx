import { useRef, useState, type RefObject } from 'react';
import { Alert, Button, Flex, Icon, IconButton, Menu, Text, TextArea, useCommandSuggestions, type IconId, type CommandInspection } from '@peers-touch/ui';
import { ComposerExecutionSpace, ComposerResourceStrip, ComposerResourceItem } from '@peers-touch/ui-composite';

import { makeTranslate, usePrefs } from '../../prefs';
import { resolveModel, type AiCatalog } from '../../ai-catalog';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import type { ExtensionRecord } from '../profile/types';
import { WORKSPACE_CHOICES } from './composer-data';
import { SLASH_COMMANDS, SAMPLE_ATTACHMENTS } from './conversation-data';
import { ComposerMenu } from './ComposerMenu';
import { AgentModelPicker } from './ComposerModelPicker';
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
  executionSpaceId?: string;
  onBindSpace: (id: string) => void;
  resourceTargets: readonly ComposerResourceItem[];
  resourceTarget: string;
  onResourceTargetChange: (id: string) => void;
  directionEditing: boolean;
  directionUnavailable: boolean;
  onCancelDirection: () => void;
  onExtensionsChange: (items: ExtensionRecord[]) => void;
  onManageExtensions: () => void;
  artifacts: AttachmentView[];
  recent: readonly ComposerResourceItem[];
  onPickRecent: (id: string) => void;
  onDraftChange: (patch: Partial<ComposerDraft>) => void;
  onSend: () => void;
  onStop: () => void;
  composerRef?: RefObject<HTMLTextAreaElement | null>;
}

/** Content first; all context controls share the inside bottom baseline. */
export function Composer({ draft, catalog, streaming, paused, editingPosition, onCancelEdit, extensions, artifacts, recent, onPickRecent, onDraftChange, onSend, onStop, composerRef,
  executionSpaceId, onBindSpace, resourceTargets, resourceTarget, onResourceTargetChange,
  directionEditing, directionUnavailable, onCancelDirection, onExtensionsChange, onManageExtensions }: ComposerProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const localInputRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = composerRef ?? localInputRef;
  const selection = resolveModel(catalog, draft.modelId);
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const [localView, setLocalView] = useState<'help' | 'tools' | 'skills' | null>(null);
  const commands = ['help', 'tools', 'skills', 'clear'].map(id => ({
    id, token: id, description: copy[`chat.input.commands.command.${id}.description` as keyof typeof copy],
  }));
  const recovery = selection.unavailable ? copy[`chat.model.unavailable.${selection.unavailable}`] : null;
  const selected = extensions.filter(item => item.enabled && draft.extensionIds.includes(item.capabilityId));
  const permissionActions = [
    { id: 'composer.permission.ask',
      label: <ChoiceLabel label={t('agent.composer.permissionAsk')} description={t('agent.composer.askHint')} />,
      leading: <ChoiceMark selected={!draft.fullAccess} />,
      onActivate: () => onDraftChange({ fullAccess: false }) },
    { id: 'composer.permission.full',
      label: <ChoiceLabel label={t('agent.composer.fullAccessOn')} description={t('agent.composer.fullHint')} />,
      leading: <ChoiceMark selected={draft.fullAccess} />,
      onActivate: () => onDraftChange({ fullAccess: true }) },
  ];
  const attach = (items: AttachmentView[]) => {
    onDraftChange({
      attachments: [...draft.attachments, ...items.filter(item =>
        !draft.attachments.some(existing => existing.id === item.id))],
    });
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };
  const hasInput = !!draft.text.trim() || (directionEditing && (!!draft.resources.length || !!draft.attachments.length));
  const submit = () => {
    const local = /^\/(help|tools|skills)\s*$/.exec(draft.text)?.[1];
    if (local) { setLocalView(local as 'help' | 'tools' | 'skills'); return; }
    if (!localView && hasInput && !selection.unavailable && executionSpaceId && !directionUnavailable) onSend();
  };

  const sendAvailability = recovery ? { kind: 'disabled' as const, reason: recovery }
    : !executionSpaceId ? { kind: 'disabled' as const, reason: copy['chat.input.resource.spaceInit'] }
    : directionUnavailable ? { kind: 'disabled' as const, reason: copy['chat.input.resource.directionUnavailable'] }
    : hasInput ? undefined : { kind: 'disabled' as const, reason: t('agent.composer.empty') };

  const resourceTargetControl = <Menu label={copy['chat.input.resource.target']} placement="top"
    actions={resourceTargets.map(target => ({ id: `resource.target.${target.id}`, label: target.label,
      leading: <ChoiceMark selected={target.id === resourceTarget} />,
      availability: target.id !== resourceTarget && (editingPosition !== undefined || (directionEditing && hasInput && target.id !== 'draft'))
        ? { kind: 'disabled' as const, reason: editingPosition !== undefined ? t('agent.queue.editFirst') : copy['chat.input.resource.returnDraft'] } : undefined,
      onActivate: () => onResourceTargetChange(target.id) }))}>
    <Button actionId="resource.target" emphasis="quiet" density="compact"
      label={`${copy['chat.input.resource.target']} ${resourceTargets.find(item => item.id === resourceTarget)?.label ?? copy['chat.input.resource.direction']}`}
      trailing={<Icon iconId="chevron-down" size={12} />} data-pt-resource-target />
  </Menu>;
  const suggestions = useCommandSuggestions(draft.text, [
    ...commands,
    ...SLASH_COMMANDS.filter(command => command.label !== '/clear').map(command => ({
      id: command.id, token: command.label.replace(/^\//, ''), description: command.hint,
    })),
  ], command => {
    if (['help', 'tools', 'skills'].includes(command.id)) setLocalView(command.id as 'help' | 'tools' | 'skills');
    else onDraftChange({ text: `/${command.token} ` });
  });
  const inspection: CommandInspection | undefined = localView ? {
    title: `/${localView}`,
    items: localView === 'help' ? commands.map(item => ({ ...item, token: `/${item.token}`, disabled: true }))
      : extensions.filter(item => localView === 'skills' ? item.kind === 'skill' : item.kind === 'mcp')
        .map(item => ({ id: item.capabilityId, token: item.name, description: item.description,
          version: '1', disabled: !item.enabled,
          reason: item.enabled ? undefined : copy['chat.input.commands.state.unavailable'] })),
    snapshotId: localView === 'help' ? undefined : 'prototype-current-snapshot',
    snapshotLabel: localView === 'help' ? undefined : 'prototype-current-snapshot',
    state: extensions.length ? 'ready' : 'empty',
    stateLabel: localView === 'help' ? undefined : copy[extensions.length
      ? 'chat.input.commands.state.ready' : 'chat.input.commands.state.empty'],
    emptyText: copy[`chat.input.commands.empty.${localView}` as keyof typeof copy],
  } : undefined;
  const dismissInspection = () => {
    suggestions.dismiss();
    setLocalView(null);
    inputRef.current?.focus();
  };

  return (<>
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
      <ComposerResourceStrip removeLabel={copy['chat.input.resource.remove']}
        items={[
          ...draft.resources.map(item => ({ id: item.id, label: item.name, detail: item.detail,
            iconId: (item.kind === 'directory' ? 'folder' : item.kind === 'connector' ? 'link' : 'file') as IconId })),
          ...draft.attachments.map(item => ({ id: `attachment:${item.id}`, label: item.name, detail: item.path ?? item.sizeLabel, iconId: 'paperclip' as const })),
          ...selected.map(item => ({ id: `extension:${item.capabilityId}`, label: item.name, detail: item.description,
            iconId: (item.kind === 'skill' ? 'book-open' : 'plug') as IconId })),
        ]}
        onRemove={id => id.startsWith('attachment:') ? onDraftChange({ attachments: draft.attachments.filter(item => `attachment:${item.id}` !== id) })
          : id.startsWith('extension:') ? onDraftChange({ extensionIds: draft.extensionIds.filter(item => `extension:${item}` !== id) })
          : onDraftChange({ resources: draft.resources.filter(item => item.id !== id) })}
        targetControl={draft.resources.length || draft.attachments.length || directionEditing || editingPosition !== undefined ? resourceTargetControl : undefined} />
      {directionUnavailable && <Alert tone="warning" variant="inline" title={copy['chat.input.resource.directionUnavailable']} />}
      {directionEditing && <Button actionId="resource.direction.return-draft" emphasis="quiet" density="compact"
        label={copy['chat.input.resource.returnDraft']} onActivate={onCancelDirection} />}
      <div className="pa-composer__input">
        <CommandSuggestions items={suggestions.items} activeIndex={suggestions.activeIndex}
          label={t('agent.composer.slash')} inspection={inspection}
          onDismissInspection={dismissInspection}
          onSelect={item => {
            if (!localView) suggestions.select(item);
            else if (!item.disabled) { setLocalView(null); onDraftChange({ text: `/${item.token} ` }); }
          }} />
        <TextArea ref={inputRef} autoFocus value={draft.text} minimumRows={3} maximumRows={8} framing="embedded"
          aria-label={t('agent.composer.placeholder')} placeholder={t('agent.composer.placeholder')}
          data-pt-agent-composer-input onValueChange={text => { setLocalView(null); onDraftChange({ text }); }}
          onKeyDown={event => {
            if (localView) {
              if (event.key === 'Escape') { event.preventDefault(); dismissInspection(); }
              return;
            }
            suggestions.onKeyDown(event);
          }} onEnter={event => {
            if (event.defaultPrevented) return;
            if (event.shiftKey) return;
            event.preventDefault(); submit();
          }} />
      </div>
      <Flex direction="row" align="center" className="pa-composer__footer">
        <Flex direction="row" align="center" gap={2} className="pa-composer__tools">
          <ComposerMenu resources={draft.resources} extensions={extensions} extensionIds={draft.extensionIds}
            targetControl={resourceTargetControl}
            onResourcesChange={resources => onDraftChange({ resources })}
            onExtensionsChange={onExtensionsChange} onManageExtensions={onManageExtensions}
            onExtensionIdsChange={extensionIds => onDraftChange({ extensionIds })}
            artifacts={artifacts} recent={recent} onAttach={attach} onPickRecent={onPickRecent}
            onFilesPicked={files => attach(files.map(file => ({
              id: draftId(), name: file.name, source: 'upload',
              kind: file.type.startsWith('image/') ? 'image' : 'file',
              sizeLabel: `${Math.max(1, Math.round(file.size / 1024))} KB`,
            })))} />
          <Menu label={t('agent.composer.permission')} placement="top" actions={permissionActions}
            className="pa-composer-menu">
            <Button actionId="composer.full-access-chip" emphasis="quiet" density="compact"
              leading={<Icon iconId={draft.fullAccess ? 'shield-alert' : 'shield-check'} size={14} />}
              label={t(draft.fullAccess ? 'agent.composer.fullAccessOn' : 'agent.composer.permissionAsk')}
              trailing={<Icon iconId="chevron-down" size={12} />}
              data-pt-agent-full-access={draft.fullAccess} />
          </Menu>
        </Flex>
        <span className="pa-composer__footer-spacer" />
        <Flex direction="row" align="center" gap={4} className="pa-composer__actions">
          <AgentModelPicker catalog={catalog} modelId={draft.modelId} onSelect={modelId => onDraftChange({ modelId })} />
          {editingPosition !== undefined && (
            <IconButton actionId="queue.edit.save" iconId="check" iconSize={16} emphasis="primary" appearance="composer"
              label={t('agent.queue.save')} data-pt-queue-save
              availability={sendAvailability} onActivate={submit} />
          )}
          {streaming ? (
            <IconButton actionId="agent.stop" iconId="square" iconSize={15} emphasis="primary" appearance="composer"
              label={t('agent.composer.stop')} data-pt-agent-stop onActivate={onStop} />
          ) : null}
          {editingPosition === undefined && (
            <IconButton actionId="agent.composer-send" iconId="send" iconSize={16} emphasis="primary" appearance="composer"
              label={directionEditing ? copy['chat.input.resource.direction'] : t(paused || streaming ? 'agent.queue.add' : 'agent.composer.send')} data-pt-agent-composer-send
              availability={sendAvailability} onActivate={submit} />
          )}
        </Flex>
      </Flex>
    </div>
    <ComposerExecutionSpace space={WORKSPACE_CHOICES.find(item => item.id === executionSpaceId)
      ? { id: executionSpaceId!, label: WORKSPACE_CHOICES.find(item => item.id === executionSpaceId)!.label,
        detail: WORKSPACE_CHOICES.find(item => item.id === executionSpaceId)!.detail } : undefined}
      choices={WORKSPACE_CHOICES} onConfirm={onBindSpace} labels={{
        title: copy['chat.input.resource.space'], choose: copy['chat.input.resource.spaceInit'],
        hint: copy['chat.input.resource.spaceHint'], fixed: copy['chat.input.resource.spaceFixed'],
        confirm: copy['chat.input.resource.spaceConfirm'],
      }} />
    </>
  );
}

export function sampleAttachments(): AttachmentView[] {
  return SAMPLE_ATTACHMENTS.map((item, index) => ({ ...item, id: `sample-${index}` }));
}
