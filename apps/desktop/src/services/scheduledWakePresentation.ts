import { scheduledWakeCopy, type ScheduledWakeSurfaceProps } from '@peers-touch/ui-composite/scheduled-wake';
import type { CronJob } from './desktop_api';

export function scheduledTimeLabel(kind: string, cron: string, interval: number, instant: string, timezone: string, locale: string): string {
  if (kind === 'cron') return cron;
  if (kind === 'interval') return locale.startsWith('zh') ? `每 ${interval} 秒` : `Every ${interval} seconds`;
  if (!instant) return scheduledWakeCopy(locale).once;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'long', timeZone: timezone || 'UTC' })
      .format(new Date(instant));
  } catch { return instant; }
}

export function scheduledJobPresentation(job: CronJob, locale: string): ScheduledWakeSurfaceProps {
  const copy = scheduledWakeCopy(locale);
  const location = job.executionLocation;
  return {
    locale, source: job.origin === 'agent' ? copy.agent : copy.manual,
    location: location?.kind === 2 ? `${copy.device} · ${location.deviceId}`
      : location?.kind === 3 ? `${copy.sandbox}${location.sandboxRef ? ` · ${location.sandboxRef}` : ''}` : copy.station,
    timezone: job.timezone || 'UTC',
    conversation: job.conversationId,
  };
}

export function scheduledToolPresentation(args: string, locale: string, toolName: string): ScheduledWakeSurfaceProps | null {
  const action = ({
    'scheduled_job.create': 'create', 'scheduled_job.update': 'update',
    'scheduled_job.cancel': 'cancel', 'scheduled_job.trigger': 'trigger',
  } as const)[toolName as 'scheduled_job.create' | 'scheduled_job.update' | 'scheduled_job.cancel' | 'scheduled_job.trigger'];
  if (!action) return null;
  let value: unknown;
  try { value = JSON.parse(args); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const text = (key: string) => typeof row[key] === 'string' ? row[key] as string : '';
  const copy = scheduledWakeCopy(locale);
  const timezone = text('timezone') || (action === 'create' ? 'UTC' : '');
  return {
    locale, action, name: text('name') || text('job_id'), prompt: text('prompt'), timezone,
    schedule: text('schedule_kind') ? scheduledTimeLabel(text('schedule_kind'), text('cron_expr'),
      typeof row.interval_sec === 'number' ? row.interval_sec : 0, text('run_at'), timezone, locale) : undefined,
    conversation: text('target_conversation_id') || (action === 'create'
      ? text('conversation_mode') === 'dedicated' ? copy.dedicated : copy.current : undefined),
    confirmation: true,
  };
}
