/**
 * ScheduleDock — create and manage scheduled Agent runs from the workbench.
 *
 * This is the working surface for scheduled jobs: the user creates and
 * toggles jobs for the current Agent/topic here, while the global Settings ›
 * 定时任务列表 stays the read-mostly registry across every Agent. Both read
 * the same CronJobRecord contract and the same seed, so the two surfaces never
 * diverge into two models.
 *
 * The dock is local and deterministic (no real scheduler): creating a job
 * computes its next run from the chosen schedule kind and every mutation is a
 * plain state change. Narrow geometry (260–420px) drives a card list rather
 * than the Settings DataTable.
 */
import { useState } from 'react';
import type { IconId } from '@peers-touch/ui-assets';
import {
  Button, Empty, Flex, Icon, IconButton, ScrollArea, Segmented,
  Switch, Tag, Text, TextArea, TextField,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs, type StringKey } from '../../../prefs';
import { SEED_CRON_JOBS } from '../../settings/ai-settings-data';
import type { CronJobRecord, CronRunStatus, CronScheduleKind } from '../../settings/types';

const STATUS_LABEL_KEY: Record<CronRunStatus, StringKey> = {
  ok: 'agent.ai.cron.status.ok',
  error: 'agent.ai.cron.status.error',
  running: 'agent.ai.cron.status.running',
  never: 'agent.ai.cron.status.never',
};

const STATUS_TONE: Record<CronRunStatus, 'success' | 'danger' | 'info' | 'neutral'> = {
  ok: 'success',
  error: 'danger',
  running: 'info',
  never: 'neutral',
};

const SCHEDULE_GLYPH: Record<CronScheduleKind, IconId> = {
  interval: 'timer',
  cron: 'calendar-clock',
  once: 'zap',
};

interface ScheduleDockProps {
  /** The Agent that will own the scheduled run. */
  agentName: string;
  /** Current topic, used to prefill the job name/prompt context. */
  topicTitle: string;
}

export function ScheduleDock({ agentName, topicTitle }: ScheduleDockProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [jobs, setJobs] = useState<CronJobRecord[]>([...SEED_CRON_JOBS]);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<CronScheduleKind>('cron');
  const [cronExpr, setCronExpr] = useState('0 9 * * *');
  const [intervalMin, setIntervalMin] = useState('60');

  const addJob = () => {
    if (!name.trim() || !prompt.trim()) return;
    const intervalSec = Math.max(1, Number(intervalMin) || 60) * 60;
    setJobs(list => [{
      id: `cron-${Date.now()}`,
      name: name.trim(),
      description: '',
      enabled: true,
      scheduleKind: kind,
      cronExpr: kind === 'cron' ? cronExpr.trim() : '',
      intervalSec: kind === 'interval' ? intervalSec : 0,
      timezone: 'Asia/Shanghai',
      prompt: prompt.trim(),
      nextRunAt: new Date(Date.now() + 3_600_000).toISOString(),
      lastRunAt: null,
      lastStatus: 'never',
      lastError: '',
      consecErrors: 0,
    }, ...list]);
    setName('');
    setPrompt('');
    setFormOpen(false);
  };

  const toggle = (id: string, enabled: boolean) =>
    setJobs(list => list.map(job => (job.id === id ? { ...job, enabled } : job)));

  const remove = (id: string) =>
    setJobs(list => list.filter(job => job.id !== id));

  const scheduleLabel = (job: CronJobRecord): string => {
    if (job.scheduleKind === 'cron') return job.cronExpr;
    if (job.scheduleKind === 'once') return t('agent.ai.cron.once');
    return t('agent.ai.cron.everyMinutes', { count: job.intervalSec / 60 });
  };

  const canSubmit = name.trim().length > 0 && prompt.trim().length > 0;

  return (
    <ScrollArea className="pa-wb-dock" data-pt-wb-schedule>
      <Flex direction="column" gap={10}>
        <Flex direction="row" align="center" justify="space-between" className="pa-schedule__head">
          <Text tone="secondary" truncate className="pa-schedule__context"
            title={t('agent.wb.schedule.context', { agent: agentName, topic: topicTitle })}>
            {agentName} · {topicTitle}
          </Text>
          <Button actionId="wb.schedule.add-open" emphasis="primary" density="compact"
            leading={<Icon iconId="plus" size={13} />}
            label={t('agent.ai.cron.add')}
            onActivate={() => setFormOpen(open => !open)} />
        </Flex>
        {formOpen && (
          <Flex direction="column" gap={8} className="pa-schedule__form" data-pt-schedule-form>
            <TextField aria-label={t('agent.ai.cron.name')} placeholder={t('agent.ai.cron.name')}
              value={name} onValueChange={setName} />
            <Segmented<CronScheduleKind>
              value={kind}
              options={[
                { value: 'cron', label: t('agent.ai.cron.kindCron') },
                { value: 'interval', label: t('agent.ai.cron.kindInterval') },
                { value: 'once', label: t('agent.ai.cron.kindOnce') },
              ]}
              onValueChange={value => setKind(value ?? 'cron')}
            />
            {kind === 'cron' && (
              <TextField aria-label={t('agent.ai.cron.cronExpr')} placeholder="0 9 * * *"
                value={cronExpr} onValueChange={setCronExpr} />
            )}
            {kind === 'interval' && (
              <TextField aria-label={t('agent.ai.cron.intervalMinutes')} type="number"
                value={intervalMin} onValueChange={setIntervalMin} />
            )}
            <TextArea
              aria-label={t('agent.ai.cron.promptPlaceholder')}
              placeholder={t('agent.wb.schedule.promptPrefill', { topic: topicTitle })}
              minimumRows={3}
              value={prompt}
              onValueChange={setPrompt}
            />
            <Flex direction="row" justify="flex-end" gap={6}>
              <Button actionId="wb.schedule.add-cancel" emphasis="quiet" density="compact"
                label={t('common.cancel')} onActivate={() => setFormOpen(false)} />
              <Button actionId="wb.schedule.add-confirm" emphasis="primary" density="compact"
                label={t('common.confirm')}
                availability={canSubmit
                  ? undefined
                  : { kind: 'disabled', reason: t('agent.ai.cron.name') }}
                onActivate={addJob} />
            </Flex>
          </Flex>
        )}

        {jobs.length === 0 ? (
          <div className="pa-wb-dock--centered" data-pt-schedule-empty>
            <Empty description={t('agent.ai.cron.empty')} />
          </div>
        ) : (
          <Flex direction="column" gap={8} className="pa-schedule__list">
            {jobs.map(job => (
              <Flex key={job.id} direction="column" gap={6}
                className="pa-schedule__card" data-pt-schedule-item={job.id}
                data-enabled={job.enabled || undefined}>
                <Flex direction="row" align="center" gap={8}>
                  <Icon iconId={SCHEDULE_GLYPH[job.scheduleKind]} size={14}
                    className="pa-schedule__glyph" />
                  <Text strong className="pa-schedule__name">{job.name}</Text>
                  <span className="pa-schedule__spacer" />
                  <Switch checked={job.enabled} label={`${job.name} enabled`}
                    data-pt-schedule-switch={job.id}
                    onCheckedChange={checked => toggle(job.id, checked)} />
                  <IconButton actionId={`wb.schedule.${job.id}.delete`} iconId="delete" iconSize={14}
                    label={t('common.delete')} emphasis="quiet" tone="danger" density="compact"
                    data-pt-schedule-delete={job.id} onActivate={() => remove(job.id)} />
                </Flex>
                <Text tone="secondary" className="pa-schedule__prompt">{job.prompt}</Text>
                <Flex direction="row" align="center" gap={6} className="pa-schedule__meta">
                  <Tag tone="neutral">{scheduleLabel(job)}</Tag>
                  <Tag tone={STATUS_TONE[job.lastStatus]}>{t(STATUS_LABEL_KEY[job.lastStatus])}</Tag>
                  <Text tone="muted" className="pa-schedule__next">
                    {t('agent.ai.cron.columnNextRun')} · {formatClock(job.nextRunAt, prefs.locale)}
                  </Text>
                </Flex>
                {job.consecErrors > 0 && (
                  <Text tone="danger" className="pa-schedule__errors">
                    {t('agent.ai.cron.consecErrors', { count: job.consecErrors })}
                  </Text>
                )}
              </Flex>
            ))}
          </Flex>
        )}
      </Flex>
    </ScrollArea>
  );
}

function formatClock(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale === 'zh-CN' ? 'zh-CN' : 'en', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
