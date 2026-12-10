import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import {
  Button,
  Card,
  Checkbox,
  CheckboxGroup,
  Drawer,
  Flex,
  Form,
  FormField,
  FormValidationError,
  NumberField,
  Select,
  Switch,
  Text,
  TextArea,
  TextField,
  useFormController,
} from '@peers-touch/ui';
import { Sparkles, Bot } from 'lucide-react';
import { ModelSelect } from './ModelSelect';
import { findUniqueAvailableModelById } from '../utils/modelIdentity';
import type { ModelRef, CronJob, CronJobCreate } from '../services/desktop_api';
import { parseSchedulePhrase } from '../services/scheduled-task-parser';
import {
  api,
  type Agent,
  type AvailableModel,
} from '../services/desktop_api';
import { useTranslation } from 'react-i18next';
import { AgentIconTile } from './agent/AgentIconTile';
import { notifyError, notifySuccess } from '../ui/feedback';
import { resolvePinnedClientCapabilitySessionId } from '../runtimes/agentCapabilityRuntime';
import { ScheduledWakeDetails } from './ScheduledWakeDetails';
import { scheduledTimeLabel } from '../services/scheduledWakePresentation';
import { scheduledWakeCopy } from '@peers-touch/ui-composite/scheduled-wake';
import { useSessionStore } from '../store/session';


function parseCronFields(expr: string) {
  const parts = expr.trim().split(/\s+/);
  return {
    minute: parts[0] || '*',
    hour: parts[1] || '*',
    dom: parts[2] || '*',
    month: parts[3] || '*',
    dow: parts[4] || '*',
  };
}

function parseFieldValues(field: string, min: number, max: number): number[] | 'all' {
  if (field === '*') return 'all';
  const values: number[] = [];
  for (const part of field.split(',')) {
    if (part.includes('-')) {
      const [lo, hi] = part.split('-').map(Number);
      for (let i = lo; i <= hi; i++) values.push(i);
    } else if (part.startsWith('*/')) {
      const step = parseInt(part.slice(2));
      for (let i = min; i <= max; i += step) values.push(i);
    } else {
      values.push(parseInt(part));
    }
  }
  return values.filter((v) => !Number.isNaN(v));
}

function buildFieldFromValues(values: number[] | 'all', min: number, max: number): string {
  if (values === 'all') return '*';
  if (values.length === 0) return '*';
  const total = max - min + 1;
  if (values.length === total) return '*';
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.join(',');
}

interface CronScheduleSelectorProps {
  cronExpr: string;
  onChange: (expr: string) => void;
}

function CronScheduleSelector({ cronExpr, onChange }: CronScheduleSelectorProps) {
  const { t } = useTranslation('cron');
  const fields = parseCronFields(cronExpr || '0 9 * * *');

  const DAYS_OF_WEEK = [
    { label: t('cron.drawer.cron.dayMon'), value: 1 },
    { label: t('cron.drawer.cron.dayTue'), value: 2 },
    { label: t('cron.drawer.cron.dayWed'), value: 3 },
    { label: t('cron.drawer.cron.dayThu'), value: 4 },
    { label: t('cron.drawer.cron.dayFri'), value: 5 },
    { label: t('cron.drawer.cron.daySat'), value: 6 },
    { label: t('cron.drawer.cron.daySun'), value: 0 },
  ];

  const MONTHS = [
    { label: 'Jan', value: 1 }, { label: 'Feb', value: 2 }, { label: 'Mar', value: 3 },
    { label: 'Apr', value: 4 }, { label: 'May', value: 5 }, { label: 'Jun', value: 6 },
    { label: 'Jul', value: 7 }, { label: 'Aug', value: 8 }, { label: 'Sep', value: 9 },
    { label: 'Oct', value: 10 }, { label: 'Nov', value: 11 }, { label: 'Dec', value: 12 },
  ];

  const CRON_TEMPLATES = [
    { label: t('cron.drawer.cron.templateEveryHour'), expr: '0 * * * *' },
    { label: t('cron.drawer.cron.templateDailyAt9'), expr: '0 9 * * *' },
    { label: t('cron.drawer.cron.templateWeekdays9'), expr: '0 9 * * 1-5' },
    { label: t('cron.drawer.cron.templateEveryMonday'), expr: '0 9 * * 1' },
    { label: t('cron.drawer.cron.templateMonthly1st'), expr: '0 9 1 * *' },
  ];

  const updateField = (key: keyof typeof fields, value: string) => {
    onChange([
      key === 'minute' ? value : fields.minute,
      key === 'hour' ? value : fields.hour,
      key === 'dom' ? value : fields.dom,
      key === 'month' ? value : fields.month,
      key === 'dow' ? value : fields.dow,
    ].join(' '));
  };

  const hourValues = parseFieldValues(fields.hour, 0, 23);
  const minuteValues = parseFieldValues(fields.minute, 0, 59);
  const dowValues = parseFieldValues(fields.dow, 0, 6);
  const monthValues = parseFieldValues(fields.month, 1, 12);

  return (
    <Flex gap={12}>
      <Flex direction="row" gap={4} wrap="wrap">
        {CRON_TEMPLATES.map((template) => (
          <Button
            key={template.expr}
            actionId={`cron-template-${template.expr}`}
            density="compact"
            emphasis="quiet"
            aria-pressed={cronExpr === template.expr}
            label={template.label}
            onActivate={() => onChange(template.expr)}
          />
        ))}
      </Flex>

      <Flex direction="row" gap={12} align="center">
        <Text style={{ width: 60, fontSize: 12, flexShrink: 0 }}>{t('cron.drawer.cron.fieldTime')}</Text>
        <Select
          multiple
          style={{ flex: 1 }}
          placeholder={t('cron.drawer.cron.fieldHourPlaceholder')}
          value={hourValues === 'all' ? [] : hourValues}
          onValueChange={(vals) => updateField('hour', buildFieldFromValues(Array.isArray(vals) && vals.length ? vals : 'all', 0, 23))}
          options={Array.from({ length: 24 }, (_, i) => ({
            label: String(i).padStart(2, '0'),
            value: i,
          }))}
          clearable
          density="compact"
        />
        <Text style={{ fontSize: 12 }}>:</Text>
        <Select
          multiple
          style={{ flex: 1 }}
          placeholder={t('cron.drawer.cron.fieldMinutePlaceholder')}
          value={minuteValues === 'all' ? [] : minuteValues}
          onValueChange={(vals) => updateField('minute', buildFieldFromValues(Array.isArray(vals) && vals.length ? vals : 'all', 0, 59))}
          options={[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => ({
            label: String(m).padStart(2, '0'),
            value: m,
          }))}
          clearable
          density="compact"
        />
      </Flex>

      <Flex direction="row" gap={12} align="center">
        <Text style={{ width: 60, fontSize: 12, flexShrink: 0 }}>{t('cron.drawer.cron.fieldDays')}</Text>
        <CheckboxGroup
          value={dowValues === 'all' ? DAYS_OF_WEEK.map((d) => d.value) : dowValues}
          onValueChange={(numVals) => {
            updateField('dow', buildFieldFromValues(
              numVals.length === 7 ? 'all' : numVals, 0, 6,
            ));
          }}
          options={DAYS_OF_WEEK}
          style={{ fontSize: 12 }}
        />
      </Flex>

      <Flex direction="row" gap={12} align="center">
        <Text style={{ width: 60, fontSize: 12, flexShrink: 0 }}>{t('cron.drawer.cron.fieldMonths')}</Text>
        <Select
          multiple
          style={{ flex: 1 }}
          placeholder={t('cron.drawer.cron.fieldMonthsPlaceholder')}
          value={monthValues === 'all' ? [] : monthValues}
          onValueChange={(vals) => updateField('month', buildFieldFromValues(Array.isArray(vals) && vals.length ? vals : 'all', 1, 12))}
          options={MONTHS}
          clearable
          density="compact"
        />
      </Flex>

      <Flex direction="row" gap={12} align="center">
        <Text style={{ width: 60, fontSize: 12, flexShrink: 0 }}>{t('cron.drawer.cron.fieldExpr')}</Text>
        <TextField
          density="compact"
          value={cronExpr}
          onValueChange={onChange}
          style={{ fontFamily: 'monospace', fontSize: 12 }}
          placeholder={t('cron.drawer.cron.fieldExprPlaceholder')}
        />
      </Flex>
    </Flex>
  );
}

function SectionCard({ title, description, children }: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card appearance="plain" heading={title}>
      <Flex gap={12}>
        {description && <Text tone="secondary" style={{ fontSize: 12 }}>{description}</Text>}
        {children}
      </Flex>
    </Card>
  );
}

/** Parse a compound "provider/model" string to ModelRef, or look up plain model ID. */
function parseModelOverride(raw: string, models: AvailableModel[]): ModelRef | undefined {
  if (!raw) return undefined;
  if (raw.includes('/')) {
    const sep = raw.indexOf('/');
    return { provider: raw.slice(0, sep), model: raw.slice(sep + 1) };
  }
  const found = findUniqueAvailableModelById(models, raw);
  return found ? { provider: found.provider_id, model: found.id } : undefined;
}

function inferIntervalUnit(sec: number): string {
  if (sec >= 86400 && sec % 86400 === 0) return 'days';
  if (sec >= 3600 && sec % 3600 === 0) return 'hours';
  return 'minutes';
}

function inferIntervalValue(sec: number): number {
  if (sec >= 86400 && sec % 86400 === 0) return sec / 86400;
  if (sec >= 3600 && sec % 3600 === 0) return sec / 3600;
  return sec / 60;
}

function toLocalDateTimeInput(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface CronJobDrawerProps {
  open: boolean;
  editingJob: CronJob | null;
  onClose: () => void;
  onSaved: () => void;
}

interface CronDraft {
  name?: string;
  description?: string;
  scheduleKind?: string;
  cronExpr?: string;
  intervalUnit?: string;
  intervalValue?: number;
  runAt?: string;
  timezone?: string;
  prompt?: string;
  agentId?: string;
  effort?: string;
  timeoutSec?: number;
  deleteAfterRun?: boolean;
  enabled?: boolean;
}

export function CronJobDrawer({ open, editingJob, onClose, onSaved }: CronJobDrawerProps) {
  const { t, i18n } = useTranslation('cron');
  const form = useFormController<CronDraft>();
  const draft = useSyncExternalStore(form.subscribe, form.getSnapshot).values;
  const generation = useRef(0);
  const createCommand = useRef({ payload: '', key: '' });
  const [saving, setSaving] = useState(false);
  const [aiParsing, setAiParsing] = useState(false);
  const [aiInput, setAiInput] = useState('');
  const [parseError, setParseError] = useState('');
  const [scheduleKind, setScheduleKind] = useState<string>('interval');
  const [cronExpr, setCronExpr] = useState('0 9 * * *');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [cronDefaultRef, setCronDefaultRef] = useState<ModelRef | null>(null);
  const [modelOverride, setModelOverride] = useState<string>('');

  const handleModelChange = useCallback((ref: ModelRef) => {
    setModelOverride(`${ref.provider}/${ref.model}`);
  }, []);

  const modelValue = parseModelOverride(modelOverride, availableModels) || cronDefaultRef || undefined;

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const current = () => generation.current === currentGeneration;
    if (open) {
      createCommand.current = { payload: '', key: '' };
      api.listAgents().then((roster) => {
        if (!current()) return;
        setAgents(roster);
        if (!editingJob) {
          form.setValues({ agentId: roster.find((agent) => agent.isDefault)?.id || roster[0]?.id || '' });
        }
      }).catch(() => {});
      api.listAvailableModels().then((r) => { if (current()) setAvailableModels(r.models || []); }).catch(() => {});
      api.getRuntimeDefault().then((r) => {
        if (!current()) return;
        setCronDefaultRef(r?.providerId && r.modelId ? { provider: r.providerId, model: r.modelId } : null);
      }).catch(() => {});

      if (editingJob) {
        form.reset({
          name: editingJob.name,
          description: editingJob.description,
          scheduleKind: editingJob.scheduleKind,
          cronExpr: editingJob.cronExpr,
          intervalUnit: inferIntervalUnit(editingJob.intervalSec),
          intervalValue: inferIntervalValue(editingJob.intervalSec),
          runAt: toLocalDateTimeInput(editingJob.runAt),
          timezone: editingJob.timezone || undefined,
          prompt: editingJob.agentPrompt,
          agentId: editingJob.agentId || 'assistant',
          effort: editingJob.effortOverride || 'medium',
          timeoutSec: editingJob.timeoutSec || 0,
          deleteAfterRun: editingJob.deleteAfterRun || false,
          enabled: editingJob.enabled,
        });
        setModelOverride(
          editingJob.modelOverride && editingJob.providerOverride
            ? `${editingJob.providerOverride}/${editingJob.modelOverride}`
            : editingJob.modelOverride || '',
        );
        setScheduleKind(editingJob.scheduleKind);
        setCronExpr(editingJob.cronExpr || '0 9 * * *');
      } else {
        form.reset({
          scheduleKind: 'interval',
          intervalUnit: 'hours',
          intervalValue: 1,
          agentId: 'assistant',
          effort: 'medium',
          enabled: true,
          deleteAfterRun: false,
          timeoutSec: 0,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        });
        setModelOverride('');
        setScheduleKind('interval');
        setCronExpr('0 9 * * *');
      }
      setAiInput('');
      setParseError('');
    }
    return () => { generation.current += 1; };
  }, [open, editingJob, form]);

  const handleAiParse = () => {
    if (!aiInput.trim()) return;
    setAiParsing(true);
    setParseError('');
    try {
      const result = parseSchedulePhrase(aiInput);
      if (!result) {
        setParseError(t('cron.drawer.ai.unparsed'));
        return;
      }
      setScheduleKind(result.scheduleKind);
      form.setValues({ scheduleKind: result.scheduleKind });
      if (result.cronExpr) {
        setCronExpr(result.cronExpr);
        form.setValues({ cronExpr: result.cronExpr });
      }
      if (result.intervalSec) {
        form.setValues({
          intervalUnit: inferIntervalUnit(result.intervalSec),
          intervalValue: inferIntervalValue(result.intervalSec),
        });
      }
      if (result.runAt) {
        form.setValues({ runAt: toLocalDateTimeInput(result.runAt) });
      }
      if (result.timezone) form.setValues({ timezone: result.timezone });
      if (result.name && !editingJob) form.setValues({ name: result.name });
      if (result.prompt) form.setValues({ prompt: result.prompt });
      notifySuccess(t('cron.drawer.ai.parseSuccess', { fields: 'schedule' }));
    } finally {
      setAiParsing(false);
    }
  };

  const handleSubmit = async () => {
    const requestGeneration = generation.current;
    const sourceEpoch = useSessionStore.getState().sessionEpoch;
    const current = () => requestGeneration === generation.current && sourceEpoch === useSessionStore.getState().sessionEpoch;
    try {
      const values = await form.validate();
      if (!current()) return;

      setSaving(true);

      let intervalSec = 0;
      if (values.scheduleKind === 'interval') {
        const multipliers: Record<string, number> = { minutes: 60, hours: 3600, days: 86400 };
        intervalSec = (values.intervalValue || 1) * (multipliers[values.intervalUnit || 'hours'] || 3600);
      }
      let runAt = '';
      if (values.scheduleKind === 'once' && values.runAt) {
        const instant = new Date(values.runAt);
        if (Number.isNaN(instant.getTime())) {
          notifyError(t('cron.drawer.field.runAtInvalid'));
          return;
        }
        runAt = instant.toISOString();
      }
      const modelRef = parseModelOverride(modelOverride, availableModels);
      const data: CronJobCreate = {
        agentId: values.agentId || 'assistant',
        name: values.name || '',
        description: values.description || '',
        scheduleKind: values.scheduleKind || scheduleKind,
        cronExpr: values.scheduleKind === 'cron' ? cronExpr : '',
        intervalSec: values.scheduleKind === 'interval' ? intervalSec : 0,
        runAt,
        timezone: values.timezone || '',
        prompt: values.prompt || '',
        runtimeOverride: {
          model: modelRef?.model || '',
          provider: modelRef?.provider || '',
          effort: values.effort && values.effort !== 'medium' ? values.effort : '',
          timeoutSec: values.timeoutSec || 0,
        },
        deleteAfterRun: values.deleteAfterRun || false,
        enabled: values.enabled ?? true,
        conversationMode: 'dedicated',
        clientCapabilitySessionId: resolvePinnedClientCapabilitySessionId(undefined),
      };
      const payload = JSON.stringify(data);
      if (createCommand.current.payload !== payload) {
        createCommand.current = { payload, key: `scheduled-job:${crypto.randomUUID()}` };
      }
      data.idempotencyKey = createCommand.current.key;

      if (editingJob) {
        await api.updateCronJob(editingJob.id, {
          ...data,
          expectedRevision: editingJob.revision,
        });
        if (!current()) return;
        notifySuccess(t('cron.drawer.jobUpdated'));
      } else {
        await api.createCronJob(data);
        if (!current()) return;
        notifySuccess(t('cron.drawer.jobCreated'));
      }
      onSaved();
    } catch (err: unknown) {
      if (!current()) return;
      if (err instanceof FormValidationError) return;
      notifyError((err as Error)?.message || 'failed to save scheduled job');
    } finally {
      if (current()) setSaving(false);
    }
  };

  return (
    <Drawer
      title={editingJob ? t('cron.drawer.titleEdit') : t('cron.drawer.titleCreate')}
      open={open}
      onDismiss={onClose}
      closeLabel={t('common.action.close', { ns: 'common' })}
      width={640}
      extra={
        <Button
          actionId="cron-editor-save"
          emphasis="primary"
          execution={saving ? 'pending' : 'idle'}
          onActivate={() => void handleSubmit()}
          label={editingJob ? t('cron.drawer.saveButton') : t('cron.drawer.addButton')}
        />
      }
    >
      <Flex gap={24} className="sc-cron-editor">
      <Text tone="secondary" style={{ fontSize: 12 }}>
        {editingJob ? t('cron.drawer.descriptionEdit') : t('cron.drawer.descriptionCreate')}
        {' '}{t('cron.drawer.required')}
      </Text>

      {/* Local deterministic schedule phrase parser */}
      <Flex direction="row" gap={8} align="flex-start">
          <Sparkles size={16} style={{ marginTop: 4, flexShrink: 0 }} />
          <Flex gap={8} flex={1}>
            <Text style={{ fontSize: 12, fontWeight: 500 }}>{t('cron.drawer.ai.title')}</Text>
            <Flex direction="row" gap={8}>
              <TextField
                density="compact"
                placeholder={t('cron.drawer.ai.placeholder')}
                value={aiInput}
                onValueChange={setAiInput}
                onEnter={handleAiParse}
                style={{ flex: 1 }}
              />
              <Button
                actionId="cron-editor-parse"
                density="compact"
                execution={aiParsing ? 'pending' : 'idle'}
                onActivate={handleAiParse}
                availability={!aiInput.trim() ? { kind: 'disabled', reason: t('cron.drawer.ai.placeholder') } : undefined}
                label={t('cron.drawer.ai.parseButton')}
              />
            </Flex>
            {parseError && (
              <Text tone="danger" style={{ fontSize: 12 }}>{parseError}</Text>
            )}
          </Flex>
      </Flex>

      <Form controller={form} disabled={saving} onCommit={() => void handleSubmit()}>
        <Flex gap={24}>
        <SectionCard title={t('cron.drawer.section.basics')} description={t('cron.drawer.section.basicsDesc')}>
          <div className="sc-cron-editor__fields">
            <FormField
              name="name"
              label={t('cron.drawer.field.name')}
              rules={[{ required: true, message: t('cron.drawer.field.nameRequired') }]}
              required
            >
              <TextField placeholder={t('cron.drawer.field.namePlaceholder')} />
            </FormField>
            <FormField name="description" label={t('cron.drawer.field.description')}>
              <TextField placeholder={t('cron.drawer.field.descriptionPlaceholder')} />
            </FormField>
          </div>

          <div className="sc-cron-editor__fields">
            <FormField
              name="agentId"
              label={t('cron.drawer.field.agent')}
              description={t('cron.drawer.field.agentHint')}
            >
              <Select
                options={agents.map((agent) => ({
                  label: (
                    <Flex direction="row" align="center" gap={8}>
                      <AgentIconTile agent={agent} size={20} subtle />
                      <span>{agent.title || agent.name}{agent.isDefault ? ` ${t('cron.drawer.field.defaultSuffix')}` : ''}</span>
                    </Flex>
                  ),
                  value: agent.id,
                }))}
              />
            </FormField>
            <FormField name="enabled" label={t('cron.drawer.field.enabled')} valueKind="checked">
              <Switch label={t('cron.drawer.field.enabled')} />
            </FormField>
          </div>
        </SectionCard>

        <SectionCard title={t('cron.drawer.section.schedule')} description={t('cron.drawer.section.scheduleDesc')}>
          <FormField name="scheduleKind" label={t('cron.drawer.field.scheduleKind')}>
            <Select
              options={[
                { label: t('cron.drawer.field.scheduleInterval'), value: 'interval' },
                { label: t('cron.drawer.field.scheduleCron'), value: 'cron' },
                { label: t('cron.drawer.field.scheduleOnce'), value: 'once' },
              ]}
              onValueChange={(val) => { if (typeof val === 'string') setScheduleKind(val); }}
            />
          </FormField>

          {scheduleKind === 'interval' && (
            <div className="sc-cron-editor__fields">
              <FormField
                name="intervalValue"
                label={t('cron.drawer.field.every')}
                rules={[{ required: true, minimum: 1, maximum: 999 }]}
              >
                <NumberField min={1} max={999} />
              </FormField>
              <FormField name="intervalUnit" label={t('cron.drawer.field.unit')}>
                <Select
                  options={[
                    { label: t('cron.drawer.field.unitMinutes'), value: 'minutes' },
                    { label: t('cron.drawer.field.unitHours'), value: 'hours' },
                    { label: t('cron.drawer.field.unitDays'), value: 'days' },
                  ]}
                />
              </FormField>
            </div>
          )}

          {scheduleKind === 'cron' && (
            <div style={{ marginBottom: 12 }}>
              <CronScheduleSelector cronExpr={cronExpr} onChange={setCronExpr} />
            </div>
          )}

          {scheduleKind === 'once' && (
            <FormField
              name="runAt"
              label={t('cron.drawer.field.runAt')}
              rules={[{ required: true }]}
            >
              <TextField type="datetime-local" />
            </FormField>
          )}

          {scheduleKind === 'once' && <Text tone="secondary">{scheduledWakeCopy(i18n.language).localTime}</Text>}
          {scheduleKind === 'cron' && (
            <FormField name="timezone" label={t('cron.drawer.field.timezone')}>
              <Select
                clearable
                searchable
                placeholder={t('cron.drawer.field.timezonePlaceholder')}
                options={[
                  { label: 'UTC', value: 'UTC' },
                  { label: 'Asia/Shanghai', value: 'Asia/Shanghai' },
                  { label: 'Asia/Tokyo', value: 'Asia/Tokyo' },
                  { label: 'US/Eastern', value: 'US/Eastern' },
                  { label: 'US/Pacific', value: 'US/Pacific' },
                  { label: 'Europe/London', value: 'Europe/London' },
                  { label: 'Europe/Berlin', value: 'Europe/Berlin' },
                ]}
              />
            </FormField>
          )}
        </SectionCard>
        <ScheduledWakeDetails locale={i18n.language} name={draft.name} prompt={draft.prompt}
          timezone={draft.timezone || 'UTC'} conversation={editingJob?.conversationId || scheduledWakeCopy(i18n.language).dedicated}
          schedule={scheduledTimeLabel(scheduleKind, cronExpr,
            (draft.intervalValue || 1) * ({ minutes: 60, hours: 3600, days: 86400 }[draft.intervalUnit || 'hours'] || 3600),
            draft.runAt || '', draft.timezone || 'UTC', i18n.language)}
          confirmation />

        <SectionCard title={t('cron.drawer.section.execution')} description={t('cron.drawer.section.executionDesc')}>
          <Flex direction="row" align="center" gap={6}>
            <Bot size={14} />
            <Text style={{ fontSize: 12 }} tone="secondary">{t('cron.drawer.field.execAgentOnly')}</Text>
          </Flex>

          <FormField
            name="prompt"
            label={t('cron.drawer.field.promptLabel')}
            rules={[{ required: true, message: t('cron.drawer.field.promptRequired') }]}
            description={t('cron.drawer.field.promptHint')}
            required
          >
            <TextArea minimumRows={4} placeholder={t('cron.drawer.field.promptPlaceholder')} />
          </FormField>

          <div className="sc-cron-editor__fields">
            <FormField
              name="timeoutSec"
              label={t('cron.drawer.field.timeoutLabel')}
              description={t('cron.drawer.field.timeoutHint')}
              rules={[{ minimum: 0, maximum: 3600 }]}
            >
              <NumberField min={0} max={3600} placeholder="0" />
            </FormField>
            <FormField name="effort" label={t('cron.drawer.field.effortLabel')}>
              <Select
                options={[
                  { label: t('cron.drawer.field.effortLow'), value: 'low' },
                  { label: t('cron.drawer.field.effortMedium'), value: 'medium' },
                  { label: t('cron.drawer.field.effortHigh'), value: 'high' },
                ]}
              />
            </FormField>
          </div>
          <Flex gap={6}>
            <Text strong>{t('cron.drawer.field.modelLabel')}</Text>
              <ModelSelect
                models={availableModels}
                value={modelValue}
                onChange={(next) => {
                  if (next) handleModelChange(next);
                  else setModelOverride('');
                }}
                placeholder={t('cron.drawer.field.modelPlaceholder')}
              />
            <Text tone="secondary" style={{ fontSize: 12 }}>{t('cron.drawer.field.modelHint')}</Text>
          </Flex>
        </SectionCard>

        <details className="sc-cron-editor__advanced">
          <summary>{t('cron.drawer.section.advanced')}</summary>
                <Flex gap={12}>
                  <Text tone="secondary" style={{ fontSize: 12 }}>
                    {t('cron.drawer.advancedDesc')}
                  </Text>
                  <FormField name="deleteAfterRun" valueKind="checked">
                    <Checkbox>
                      <Flex>
                        <Text style={{ fontSize: 13 }}>{t('cron.drawer.field.deleteAfterRun')}</Text>
                        <Text tone="secondary" style={{ fontSize: 12 }}>
                          {t('cron.drawer.field.deleteAfterRunHint')}
                        </Text>
                      </Flex>
                    </Checkbox>
                  </FormField>
                  <Text tone="secondary" style={{ fontSize: 12 }}>
                    {t('cron.drawer.field.deliveryHidden')}
                  </Text>
                </Flex>
        </details>
        </Flex>
      </Form>
      </Flex>
    </Drawer>
  );
}
