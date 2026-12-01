import { useState } from 'react';
import {
  Button, Checkbox, Collapsible, Dialog, Field, IconButton, NumberField, RadioGroup, Select, TextField,
} from '@peers-touch/ui';
import { useT } from '../../prefs';
import {
  newDraftPair, newMcpDraftId, validateMcpDraft,
  type DraftPair, type McpDraft, type McpIssue, type McpProtocol,
} from './mcp-config';

function PairFields({ kind, rows, error, onChange }: {
  kind: 'environment' | 'headers'; rows: DraftPair[]; error?: string;
  onChange: (rows: DraftPair[]) => void;
}) {
  const { t } = useT();
  const label = t(`ai.mcp.${kind}`);
  return <div className="sk-mcp-pairs" role="group" aria-label={label}>
    <div className="sk-mcp-pair-heading">
      <strong>{label}</strong>
      <Button actionId={`mcp.${kind}.add`} emphasis="inline" density="compact" label={t('ai.mcp.addBtn')}
        onActivate={() => onChange([...rows, newDraftPair()])} />
    </div>
    {rows.map((row, index) => <div className="sk-mcp-pair" key={row.id}>
      <TextField density="compact" aria-label={`${label} ${index + 1} ${t('ai.mcp.key')}`}
        placeholder={t('ai.mcp.key')} value={row.key}
        onValueChange={key => onChange(rows.map(pair => pair.id === row.id ? { ...pair, key } : pair))} />
      <TextField density="compact" aria-label={`${label} ${index + 1} ${t('ai.mcp.value')}`}
        placeholder={t('ai.mcp.value')} value={row.value}
        onValueChange={value => onChange(rows.map(pair => pair.id === row.id ? { ...pair, value } : pair))} />
      <IconButton actionId={`mcp.${kind}.${row.id}.remove`} iconId="close" density="compact"
        emphasis="quiet" label={`${t('common.delete')} ${label} ${index + 1}`}
        onActivate={() => onChange(rows.filter(pair => pair.id !== row.id))} />
    </div>)}
    {error && <p role="alert" className="sk-error-text">{error}</p>}
  </div>;
}

/** One controlled draft for both add/edit. Overlay dismissal retains it; explicit Cancel discards it. */
export function McpServerDialog({ open, editing, draft, otherNames, onChange, onDismiss, onCancel, onSave }: {
  open: boolean; editing: boolean; draft: McpDraft; otherNames: string[];
  onChange: (draft: McpDraft) => void; onDismiss: () => void; onCancel: () => void; onSave: () => void;
}) {
  const { t } = useT();
  const [issues, setIssues] = useState<McpIssue[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const patch = (value: Partial<McpDraft>) => { onChange({ ...draft, ...value }); setIssues([]); };
  const error = (field: string) => {
    const issue = issues.find(item => item.field === field);
    return issue ? t(`ai.mcp.error.${issue.code}`) : undefined;
  };
  const validation = (field: string) => error(field) ? { state: 'invalid' as const, message: error(field)! } : undefined;
  const save = () => {
    const next = validateMcpDraft(draft, otherNames);
    setIssues(next);
    if (next.some(issue => !['name', 'command', 'url'].includes(issue.field))) setAdvanced(true);
    if (!next.length) onSave();
  };
  const textField = (key: 'command' | 'cwd' | 'url', required = false, description?: string) =>
    <Field label={t(`ai.mcp.${key}`)} required={required} description={description} validation={validation(key)}>
      <TextField aria-label={t(`ai.mcp.${key}`)} data-mcp-field={key} value={draft[key]}
        placeholder={key === 'command' ? 'npx' : key === 'url' ? 'https://example.com/mcp' : undefined}
        onValueChange={value => patch({ [key]: value })} />
    </Field>;
  return <Dialog open={open} title={t(editing ? 'ai.mcp.edit' : 'ai.mcp.add')}
    width={560} closeLabel={t('common.close')} onDismiss={onDismiss}
    footer={<>
      <Button actionId="mcp.dialog.cancel" emphasis="quiet" label={t('common.cancel')} onActivate={onCancel} />
      <Button actionId={editing ? 'mcp.edit-confirm' : 'mcp.add-confirm'} emphasis="primary"
        label={t(editing ? 'common.save' : 'ai.mcp.addBtn')} onActivate={save} />
    </>}>
    <div className="sk-resource-form" data-mcp-form={editing ? 'edit' : 'add'}>
      <Field label={t('ai.mcp.name')} required validation={validation('name')}>
        <TextField aria-label={t('ai.mcp.name')} data-mcp-field="name" autoFocus value={draft.name}
          onValueChange={name => patch({ name })} />
      </Field>
      <RadioGroup label={t('ai.mcp.type')} value={draft.type}
        options={[{ value: 'local', label: t('ai.mcp.local') }, { value: 'remote', label: t('ai.mcp.remote') }]}
        onValueChange={type => patch({ type })} />
      {draft.type === 'local' ? <>
        {textField('command', true, t('ai.mcp.commandHint'))}
        <div className="sk-mcp-pairs" role="group" aria-label={t('ai.mcp.args')}>
          <div className="sk-mcp-pair-heading">
            <strong>{t('ai.mcp.args')}</strong>
            <Button actionId="mcp.args.add" emphasis="inline" density="compact" label={t('ai.mcp.addBtn')}
              onActivate={() => patch({ args: [...draft.args, { id: newMcpDraftId(), value: '' }] })} />
          </div>
          {draft.args.map((arg, index) => <div className="sk-mcp-argument" key={arg.id}>
            <TextField density="compact" aria-label={`${t('ai.mcp.args')} ${index + 1}`} value={arg.value}
              onValueChange={value => patch({ args: draft.args.map(item => item.id === arg.id ? { ...item, value } : item) })} />
            <IconButton actionId={`mcp.args.${arg.id}.remove`} iconId="close" emphasis="quiet" density="compact"
              label={`${t('common.delete')} ${t('ai.mcp.args')} ${index + 1}`}
              onActivate={() => patch({ args: draft.args.filter(item => item.id !== arg.id) })} />
          </div>)}
          <p className="sk-field-hint">{t('ai.mcp.argsHint')}</p>
        </div>
      </> : <>
        {textField('url', true)}
        <Field label={t('ai.mcp.auth')}>
          <Select aria-label={t('ai.mcp.auth')} value={draft.auth}
            options={[
              { value: 'auto', label: t('ai.mcp.authAuto') },
              { value: 'none', label: t('ai.mcp.authNone') },
              { value: 'custom', label: t('ai.mcp.authCustom') },
            ]}
            onValueChange={value => {
              const auth = (Array.isArray(value) ? value[0] : value) as McpDraft['auth'];
              patch({ auth }); if (auth === 'custom') setAdvanced(true);
            }} />
        </Field>
      </>}
      <Collapsible open={advanced} onOpenChange={setAdvanced} title={t('ai.mcp.advanced')}>
        <div className="sk-resource-form">
          {draft.type === 'local' ? <>
            {textField('cwd', false, t('ai.mcp.cwdHint'))}
            <PairFields kind="environment" rows={draft.environment} error={error('environment')}
              onChange={environment => patch({ environment })} />
          </> : <>
            <PairFields kind="headers" rows={draft.headers} error={error('headers')}
              onChange={headers => patch({ headers })} />
            {draft.auth === 'custom' && <div className="sk-resource-form" role="group" aria-label="OAuth">
              {(['client_id', 'client_secret', 'scope', 'redirect_uri', 'auth_server_metadata_url'] as const).map(key =>
                <Field key={key} label={t(`ai.mcp.${key}`)} validation={validation(key)}>
                  <TextField aria-label={t(`ai.mcp.${key}`)} type={key === 'client_secret' ? 'password' : 'text'}
                    autoComplete="off" value={draft.oauth[key] ?? ''}
                    onValueChange={value => patch({ oauth: { ...draft.oauth, [key]: value } })} />
                </Field>)}
              <Field label={t('ai.mcp.callback_port')} validation={validation('callback_port')}>
                <NumberField aria-label={t('ai.mcp.callback_port')} min={1} max={65535}
                  value={draft.oauth.callback_port ?? null} placeholder={t('ai.mcp.default')}
                  onValueChange={value => patch({ oauth: { ...draft.oauth, callback_port: value ?? undefined } })} />
              </Field>
            </div>}
          </>}
          <div className="sk-mcp-timeouts" role="group" aria-label={t('ai.mcp.timeout')}>
            {(['startup', 'catalog', 'execution'] as const).map(stage =>
              <Field key={stage} label={t(`ai.mcp.${stage}`)} validation={validation(stage)}>
                <NumberField aria-label={t(`ai.mcp.${stage}`)} min={1} value={draft.timeout[stage]}
                  placeholder={t('ai.mcp.default')}
                  onValueChange={value => patch({ timeout: { ...draft.timeout, [stage]: value } })} />
              </Field>)}
          </div>
          <Field label={t('ai.mcp.protocol')} validation={validation('protocol')}>
            <Select<McpProtocol> aria-label={t('ai.mcp.protocol')} value={draft.protocol}
              options={[
                { value: 'legacy', label: t('ai.mcp.protocolLegacy') },
                { value: 'auto', label: t('ai.mcp.protocolAuto') },
                { value: '2026-07-28', label: '2026-07-28' },
              ]}
              onValueChange={value => patch({ protocol: (Array.isArray(value) ? value[0] : value) ?? 'legacy' })} />
          </Field>
          <Checkbox label={t('ai.mcp.pool')} checked={draft.pool}
            onCheckedChange={pool => patch({ pool, protocol: pool && draft.protocol === 'legacy' ? 'auto' : draft.protocol })} />
          <p className="sk-field-hint">{t('ai.mcp.poolHint')}</p>
          <Checkbox label={t('ai.mcp.codemode')} checked={draft.codemode} onCheckedChange={codemode => patch({ codemode })} />
          <Checkbox label={t('ai.mcp.enabled')} checked={draft.enabled} onCheckedChange={enabled => patch({ enabled })} />
        </div>
      </Collapsible>
    </div>
  </Dialog>;
}
