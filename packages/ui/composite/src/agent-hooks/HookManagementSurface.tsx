import { useRef, useState } from 'react';
import {
  Alert, Button, Empty, Flex, IconButton, ListRow, ListSection,
  LoadingLine, Select, Switch, Tabs, Text, TextField, Dialog,
} from '@peers-touch/ui';
import { newHookDefinition } from './definition';
import { HookRuleEditor, type HookEditorDraft } from './HookRuleEditor';
import { HookRunList } from './HookRunList';
import type { HookRule } from './types';
import type { HookManagementSurfaceProps } from './types';
import './hooks.css';

/** Hosts own authorization, readback and commands; this owns presentation. */
export function HookManagementSurface({ view, actions, t }: HookManagementSurfaceProps) {
  const [query, setQuery] = useState('');
  const [agentId, setAgentId] = useState('');
  const [draft, setDraft] = useState<HookEditorDraft | null>(null);
  const [deletion, setDeletion] = useState<HookRule | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const busyRef = useRef(false);
  const latest = useRef(view);
  latest.current = view;
  const run = async (key: string, operation: () => Promise<void>) => {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(key); setError('');
    try { await operation(); return true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('hooks.operationFailed')); return false; }
    finally { busyRef.current = false; setBusy(''); }
  };
  const selected = view.agents.find(agent => agent.id === agentId) ?? view.agents[0];
  const rules = view.rules.filter(rule => !query.trim() ||
    `${rule.definition.name} ${rule.definition.event}`.toLowerCase().includes(query.trim().toLowerCase()));
  const editable = (rule: HookRule) => {
    const current = latest.current.rules.find(item => item.id === rule.id);
    if (!current?.editable || current.version !== rule.version) throw new Error(t('hooks.stale'));
    return current;
  };
  const select = (inheritGlobal: boolean, hookIds: string[]) => {
    if (!selected?.editable) return;
    void run(`selection:${selected.id}`, () => actions.select(selected.id, selected.version, inheritGlobal, hookIds));
  };
  const disabled = busy ? { kind: 'disabled' as const, reason: t('hooks.pending') } : undefined;
  const ruleContent = <ListSection inset aria-label={t('hooks.rules')}
    toolbar={<TextField appearance="search" density="compact" aria-label={t('hooks.search')}
      placeholder={t('hooks.search')} value={query} onValueChange={setQuery} />}
    actions={<Button actionId="hooks.create" label={t('hooks.create')} emphasis="primary" density="compact"
      availability={disabled ?? (view.loading ? { kind: 'disabled', reason: t('hooks.loading') } : undefined)}
      onActivate={() => { setError(''); setDraft({ id: '', version: '0', definition: newHookDefinition() }); }} />}>
    {view.loading && !view.rules.length ? <LoadingLine active label={t('hooks.loading')} />
      : view.error && !view.rules.length ? null : !rules.length
      ? <Empty description={t(query ? 'hooks.noMatches' : 'hooks.empty')} />
      : rules.map(rule => <ListRow key={rule.id} data-pt-hook-rule={rule.id}
        label={<Flex direction="row" align="center" gap={8}><Text strong>{rule.definition.name}</Text>
          <Text tone="muted" className="ptc-agent-hooks-version">{t('hooks.version', { version: rule.version })}</Text></Flex>}
        description={`${rule.definition.event} · ${t(rule.definition.required ? 'hooks.required'
          : rule.definition.global ? 'hooks.global' : 'hooks.selectedOnly')}`}
        control={<Flex direction="row" align="center" gap={8}>
          <Switch aria-label={`${rule.definition.name} · ${t('hooks.enabled')}`} checked={rule.definition.enabled}
            availability={disabled ?? (!rule.editable ? { kind: 'disabled', reason: t('hooks.systemManaged') } : undefined)}
            onCheckedChange={enabled => { void run(`rule:${rule.id}`, async () => {
              editable(rule); await actions.save(rule.id, rule.version, { ...rule.definition, enabled });
            }); }} />
          <IconButton actionId={`hooks.edit.${rule.id}`} iconId="edit" label={t('hooks.edit')}
            emphasis="quiet" density="compact"
            availability={disabled ?? (!rule.editable ? { kind: 'disabled', reason: t('hooks.systemManaged') } : undefined)}
            onActivate={() => { setError(''); setDraft({ id: rule.id, version: rule.version,
              definition: structuredClone(rule.definition) }); }} />
          <IconButton actionId={`hooks.remove.${rule.id}`} iconId="delete" label={t('hooks.remove')}
            tone="danger" emphasis="quiet" density="compact"
            availability={disabled ?? (!rule.editable ? { kind: 'disabled', reason: t('hooks.systemManaged') } : undefined)}
            onActivate={() => { setError(''); setDeletion(rule); }} />
        </Flex>} />)}
  </ListSection>;
  const agentContent = <ListSection inset aria-label={t('hooks.agents')}
    toolbar={<Select aria-label={t('hooks.chooseAgent')} value={selected?.id} disabled={!!busy}
      placeholder={t('hooks.chooseAgent')} options={view.agents.map(agent => ({ value: agent.id, label: agent.name }))}
      onValueChange={value => { if (typeof value === 'string') setAgentId(value); }} />}>
    {!selected ? view.error ? null : <Empty description={t('hooks.noAgents')} /> : <>
      <ListRow label={t('hooks.inheritGlobal')} description={t('hooks.inheritGlobalHint')}
        control={<Switch aria-label={t('hooks.inheritGlobal')} checked={selected.inheritGlobal}
          availability={disabled ?? (!selected.editable ? { kind: 'disabled', reason: t('hooks.agentNotOwned') } : undefined)}
          onCheckedChange={value => select(value, selected.hookIds)} />} />
      {view.rules.map(rule => {
        const inherited = rule.definition.required || (rule.definition.global && selected.inheritGlobal);
        return <ListRow key={rule.id} label={rule.definition.name}
          description={t(inherited ? 'hooks.inherited' : rule.definition.enabled ? 'hooks.explicit' : 'hooks.disabledRule')}
          control={<Switch aria-label={`${rule.definition.name} · ${t('hooks.selectRule')}`}
            checked={inherited || selected.hookIds.includes(rule.id)}
            availability={disabled ?? (inherited || !selected.editable ? { kind: 'disabled',
              reason: t(inherited ? 'hooks.inheritedHint' : 'hooks.agentNotOwned') } : undefined)}
            onCheckedChange={checked => select(selected.inheritGlobal, checked
              ? [...new Set([...selected.hookIds, rule.id])] : selected.hookIds.filter(id => id !== rule.id))} />} />;
      })}
    </>}
  </ListSection>;
  return <Flex direction="column" gap={12} className="ptc-agent-hooks" data-pt-agent-hooks>
    {view.previewLabel && <Text tone="muted">{view.previewLabel}</Text>}
    {(view.error || error) && !draft && !deletion && <Alert variant="inline" tone="danger" title={view.error || error} />}
    <Tabs panelClassName="ptc-agent-hooks-panel" aria-label={t('hooks.title')} items={[
      { id: 'rules', label: t('hooks.rules'), content: ruleContent, keepMounted: true },
      { id: 'agents', label: t('hooks.agents'), content: agentContent, keepMounted: true },
      { id: 'runs', label: t('hooks.runs'), content: <ListSection inset aria-label={t('hooks.runs')}
        description={t('hooks.recentRuns')}>
        {view.loading && !view.runs.length ? <LoadingLine active label={t('hooks.loading')} />
          : view.error && !view.runs.length ? null
          : <HookRunList runs={view.runs} busy={busy} t={t} onDecide={async (call, approved) => {
          await run(`decision:${call.id}`, () => actions.decide(call, approved));
        }} />}
      </ListSection> },
    ]} />
    {draft && <HookRuleEditor key={`${draft.id}:${draft.version}`} draft={draft} view={view} t={t}
      current={view.rules.find(rule => rule.id === draft.id)} busy={!!busy} error={error}
      onClose={() => setDraft(null)} onSave={next => { void run('editor', async () => {
        if (next.id) editable({ id: next.id, version: next.version, editable: true, definition: next.definition });
        await actions.save(next.id, next.version, next.definition);
      }).then(saved => { if (saved) setDraft(null); }); }} />}
    {deletion && <Dialog open title={t('hooks.removeTitle')} closeLabel={t('hooks.close')}
      onDismiss={() => { if (!busy) setDeletion(null); }} footer={<Flex direction="row" justify="flex-end" gap={8}>
        <Button actionId="hooks.delete.cancel" label={t('hooks.cancel')} emphasis="quiet" availability={disabled}
          onActivate={() => setDeletion(null)} />
        <Button actionId="hooks.delete.confirm" label={t('hooks.remove')} emphasis="primary" tone="danger"
          execution={busy ? 'pending' : 'idle'} onActivate={() => { void run('delete', async () => {
            editable(deletion); await actions.remove(deletion.id, deletion.version);
          }).then(removed => { if (removed) setDeletion(null); }); }} />
      </Flex>}>
      <Text>{t('hooks.removeHint', { name: deletion.definition.name })}</Text>
      {error && <Alert variant="inline" tone="danger" title={error} />}
    </Dialog>}
  </Flex>;
}
