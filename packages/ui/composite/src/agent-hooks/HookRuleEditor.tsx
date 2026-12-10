import { useState } from 'react';
import {
  Alert, Button, Collapsible, Dialog, Field, Flex, IconButton, NumberField,
  Select, Switch, Text, TextArea, TextField,
} from '@peers-touch/ui';
import { changeHookEvent, hookDefinitionError, newHookAction, parseHookAttributes } from './definition';
import {
  BLOCKING_HOOK_EVENTS, HOOK_EVENTS, type HookAction, type HookDefinition,
  type HookEvent, type HookManagementView, type HookRule, type HookTranslate,
} from './types';

export interface HookEditorDraft {
  id: string;
  version: string;
  definition: HookDefinition;
}

export function HookRuleEditor({ draft, current, view, busy, error, onSave, onClose, t }: {
  draft: HookEditorDraft;
  current?: HookRule;
  view: HookManagementView;
  busy: boolean;
  error: string;
  onSave: (draft: HookEditorDraft) => void;
  onClose: () => void;
  t: HookTranslate;
}) {
  const [definition, setDefinition] = useState(draft.definition);
  const [attributes, setAttributes] = useState(JSON.stringify(draft.definition.taskAttributes, null, 2));
  const [validation, setValidation] = useState('');
  const stale = Boolean(draft.id && (!current || current.version !== draft.version || !current.editable));
  const patch = (values: Partial<HookDefinition>) => {
    setValidation('');
    setDefinition(old => ({ ...old, ...values }));
  };
  const patchAction = (index: number, value: HookAction) =>
    patch({ actions: definition.actions.map((action, at) => at === index ? value : action) });
  const save = () => {
    const taskAttributes = parseHookAttributes(attributes);
    const candidate = { ...definition, taskAttributes: taskAttributes ?? {} };
    const unavailable = candidate.actions.some(action => action.kind === 'model'
      ? !view.models.some(model => model.key === action.modelKey && !model.unavailableReason)
      : !view.capabilities.some(capability => capability.capabilityId === action.capabilityId &&
        capability.toolName === action.toolName && capability.kinds.includes(action.kind as 'command' | 'http') &&
        !capability.unavailableReason));
    const failure = taskAttributes === null ? 'hooks.invalidAttributes'
      : hookDefinitionError(candidate) ?? (unavailable ? 'hooks.capabilityUnavailable' : null);
    setValidation(failure ? t(failure) : '');
    if (failure || stale || busy) return;
    onSave({ ...draft, definition: candidate });
  };
  return <Dialog open title={t(draft.id ? 'hooks.edit' : 'hooks.create')} width={600}
    className="ptc-agent-hooks-dialog" closeLabel={t('hooks.close')}
    onDismiss={() => { if (!busy) onClose(); }}
    footer={<Flex direction="row" align="center" justify="flex-end" gap={8}>
      <div className="ptc-agent-hooks-editor-status" role="status" aria-live="polite">
        {(stale || error || validation) && <Alert variant="inline" tone="danger"
          title={stale ? t('hooks.stale') : error || validation} />}
      </div>
      <Button actionId="hooks.editor.cancel" label={t('hooks.cancel')} emphasis="quiet"
        availability={busy ? { kind: 'disabled', reason: t('hooks.pending') } : undefined} onActivate={onClose} />
      <Button actionId="hooks.editor.save" label={t('hooks.save')} emphasis="primary"
        execution={busy ? 'pending' : 'idle'} executionLabel={t('hooks.pending')}
        availability={stale ? { kind: 'disabled', reason: t('hooks.stale') } : undefined} onActivate={save} />
    </Flex>}>
    <div className="ptc-agent-hooks-editor" data-pt-hook-editor={draft.id || 'new'}>
      <Field label={t('hooks.name')} required><TextField maxLength={128} value={definition.name}
        onValueChange={name => patch({ name })} autoFocus disabled={busy} /></Field>
      <Field label={t('hooks.event')} description={t(`hooks.event.${definition.event}`)}>
        <Select value={definition.event} disabled={busy} aria-label={t('hooks.event')}
          options={HOOK_EVENTS.map(event => ({ value: event, label: event }))}
          onValueChange={event => { if (typeof event === 'string') {
            setValidation(''); setDefinition(old => changeHookEvent(old, event as HookEvent));
          } }} />
      </Field>
      <Flex direction="row" align="center" justify="space-between" gap={16}>
        <Text>{t('hooks.enabled')}</Text><Switch aria-label={t('hooks.enabled')} checked={definition.enabled}
          onCheckedChange={enabled => patch({ enabled })} availability={busy ? { kind: 'disabled', reason: t('hooks.pending') } : undefined} />
      </Flex>
      <Flex direction="row" align="center" justify="space-between" gap={16}>
        <Text>{t('hooks.global')}</Text><Switch aria-label={t('hooks.global')} checked={definition.global}
          onCheckedChange={global => patch({ global })} availability={busy ? { kind: 'disabled', reason: t('hooks.pending') } : undefined} />
      </Flex>
      <Field label={t('hooks.failurePolicy')}>
        <Select aria-label={t('hooks.failurePolicy')} value={definition.failurePolicy} disabled={busy}
          options={[
            { value: 'continue', label: t('hooks.continue') },
            { value: 'deny', label: t('hooks.deny'),
              availability: BLOCKING_HOOK_EVENTS.includes(definition.event) ? undefined
                : { kind: 'disabled', reason: t('hooks.observationOnly') } },
          ]} onValueChange={value => { if (value === 'continue' || value === 'deny') patch({ failurePolicy: value }); }} />
      </Field>
      <Collapsible title={t('hooks.matchers')} appearance="inline" density="compact">
        <Flex direction="column" gap={16}>
          <Field label={t('hooks.toolNames')} description={t('hooks.toolNamesHint')}>
            <TextField value={definition.toolNames.join(', ')} disabled={busy}
              onValueChange={value => patch({ toolNames: value.split(',').map(item => item.trim()).filter(Boolean) })} />
          </Field>
          <Field label={t('hooks.taskAttributes')} description={t('hooks.taskAttributesHint')}>
            <TextArea value={attributes} rows={3} onValueChange={value => {
              setValidation(''); setAttributes(value);
            }} disabled={busy} />
          </Field>
          <Field label={t('hooks.executors')} description={t('hooks.executorsHint')}>
            <Select multiple searchable value={definition.executorRecordIds} disabled={busy}
              aria-label={t('hooks.executors')} placeholder={t('hooks.allExecutors')}
              options={view.executors.map(executor => ({ value: executor.recordId, label: executor.label }))}
              onValueChange={value => patch({ executorRecordIds: Array.isArray(value) ? value : [] })} />
          </Field>
          {view.executors.filter(executor => definition.executorRecordIds.includes(executor.recordId)).map(executor =>
            <Text key={executor.recordId} tone="muted">
              {executor.label} · {t(executor.events.includes(definition.event)
                ? executor.blockingEvents.includes(definition.event) ? 'hooks.supportsBlocking' : 'hooks.supportsObservation'
                : 'hooks.unsupportedEvent')}
            </Text>)}
          <Field label={t('hooks.order')}><NumberField value={definition.order}
            precision={0} onValueChange={value => patch({ order: value ?? 0 })} disabled={busy} /></Field>
        </Flex>
      </Collapsible>
      <Flex direction="row" align="center" justify="space-between" gap={8}>
        <Text strong>{t('hooks.actions')}</Text>
        <Button actionId="hooks.action.add" label={t('hooks.addAction')} emphasis="quiet" density="compact"
          availability={busy || definition.actions.length >= 8 ? { kind: 'disabled', reason: t(busy ? 'hooks.pending' : 'hooks.actionLimit') } : undefined}
          onActivate={() => patch({ actions: [...definition.actions, newHookAction()] })} />
      </Flex>
      {definition.actions.map((action, index) => <Collapsible key={index} defaultOpen={index === 0}
        appearance="inline" density="compact" title={`${index + 1} · ${t(`hooks.kind.${action.kind}`)}`}>
        <Flex direction="column" gap={16} data-pt-hook-action={index}>
          <Flex direction="row" align="center" justify="space-between" gap={8}>
            <Text tone="muted">{t('hooks.actionHint')}</Text>
            <IconButton actionId={`hooks.action.remove.${index}`} iconId="delete" label={t('hooks.removeAction')}
              emphasis="quiet" density="compact" tone="danger"
              availability={busy || definition.actions.length === 1 ? { kind: 'disabled', reason: t(busy ? 'hooks.pending' : 'hooks.oneActionRequired') } : undefined}
              onActivate={() => patch({ actions: definition.actions.filter((_, at) => at !== index) })} />
          </Flex>
          <Field label={t('hooks.actionKind')}>
            <Select aria-label={t('hooks.actionKind')} value={action.kind} disabled={busy}
              options={(['command', 'http', 'model'] as const).map(kind => ({ value: kind, label: t(`hooks.kind.${kind}`) }))}
              onValueChange={kind => { if (typeof kind === 'string') patchAction(index, { ...newHookAction(), kind: kind as HookAction['kind'], timeoutMs: action.timeoutMs }); }} />
          </Field>
          {action.kind === 'model' ? <>
            <Field label={t('hooks.model')}>
              <Select aria-label={t('hooks.model')} value={action.modelKey} searchable disabled={busy}
                placeholder={t('hooks.chooseModel')} options={view.models.map(model => ({
                  value: model.key, label: model.label, availability: model.unavailableReason
                    ? { kind: 'disabled' as const, reason: model.unavailableReason } : undefined,
                }))} onValueChange={value => { if (typeof value === 'string') patchAction(index, { ...action, modelKey: value }); }} />
            </Field>
            <Field label={t('hooks.prompt')} description={t('hooks.promptHint')}>
              <TextArea value={action.prompt} rows={4} disabled={busy}
                onValueChange={prompt => patchAction(index, { ...action, prompt })} />
            </Field>
          </> : <>
            <Field label={t('hooks.capability')} description={t('hooks.capabilityHint')}>
              <Select aria-label={t('hooks.capability')} searchable disabled={busy}
                value={`${action.capabilityId}/${action.toolName}`} placeholder={t('hooks.chooseCapability')}
                options={view.capabilities.filter(capability => capability.kinds.includes(action.kind as 'command' | 'http'))
                  .map(capability => ({ value: `${capability.capabilityId}/${capability.toolName}`, label: capability.label,
                    availability: capability.unavailableReason ? { kind: 'disabled' as const, reason: capability.unavailableReason } : undefined }))}
                onValueChange={value => {
                  const capability = view.capabilities.find(item => `${item.capabilityId}/${item.toolName}` === value);
                  if (capability) patchAction(index, { ...action, capabilityId: capability.capabilityId, toolName: capability.toolName });
                }} />
            </Field>
            <Field label={t('hooks.arguments')} description={t('hooks.argumentsHint')}>
              <TextArea value={action.argumentsJson} rows={3} disabled={busy}
                onValueChange={argumentsJson => patchAction(index, { ...action, argumentsJson })} />
            </Field>
          </>}
          <Field label={t('hooks.timeout')} description={t('hooks.timeoutHint')}>
            <NumberField value={action.timeoutMs} min={1} max={120000} precision={0} disabled={busy}
              onValueChange={timeoutMs => patchAction(index, { ...action, timeoutMs: timeoutMs ?? 0 })} />
          </Field>
        </Flex>
      </Collapsible>)}
    </div>
  </Dialog>;
}
