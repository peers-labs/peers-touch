import { prototypeId } from './identity';

export type ScheduleDraft = { id: string; name: string; prompt: string; taskId: string; agentId: string; enabled: boolean;
  mode: 'once' | 'interval' | 'cron'; at: string; minutes: number; cron: string; timezone: string };
export type ScheduleRun = { id: string; slot: number; time: string; taskId: string; turnId?: string; version?: number;
  status: 'queued' | 'running' | 'replied' | 'failed' | 'unknown' | 'cancelled'; detail: string };
export type Schedule = ScheduleDraft & { revision: number; nextDue?: number; runs: ScheduleRun[]; removed?: boolean };
export function newSchedule(taskId: string, agentId: string): ScheduleDraft {
  return { id: prototypeId(), name: '', prompt: '', taskId, agentId, enabled: false,
    mode: 'cron', at: '', minutes: 60, cron: '0 9 * * *', timezone: 'Asia/Shanghai' };
}
function values(text: string, min: number, max: number): number[] | undefined {
  const selected = new Set<number>();
  for (const part of text.split(',')) {
    const match = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!match) return;
    const step = Number(match[2] ?? 1);
    if (step < 1 || step > max + 1) return;
    const range = match[1] === '*' ? [min, max] : match[1].split('-').map(Number);
    const [from, to = match[2] ? max : from] = range;
    if (from < min || from > max || to < from || to > max) return;
    for (let value = from; value <= to; value += step) selected.add(value);
  }
  return [...selected].sort((a, b) => a - b);
}
function zonedParts(at: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (key: string) => Number(parts.find(p => p.type === key)?.value);
  return [get('year'), get('month'), get('day'), get('hour'), get('minute'), get('second')];
}
function instant(parts: number[], timezone: string): number | undefined {
  const utc = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3] ?? 0, parts[4] ?? 0);
  let at = utc;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(at, timezone);
    at += utc - Date.UTC(p[0], p[1] - 1, p[2], p[3], p[4], p[5]);
  }
  return zonedParts(at, timezone).slice(0, 5).every((value, i) => value === (parts[i] ?? 0)) ? at : undefined;
}
export function nextDue(d: ScheduleDraft, now = Date.now()): number | undefined {
  if (d.mode === 'interval') return now + d.minutes * 60000;
  if (d.mode === 'once') {
    const p = d.at.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)?.slice(1).map(Number);
    return p ? instant(p, d.timezone) : undefined;
  }
  const f = d.cron.trim().split(/\s+/);
  if (f.length !== 5) return;
  const minutes = values(f[0], 0, 59), hours = values(f[1], 0, 23), days = values(f[2], 1, 31), months = values(f[3], 1, 12), weekdays = values(f[4], 0, 7);
  if (!minutes || !hours || !days || !months || !weekdays) return;
  const today = zonedParts(now, d.timezone);
  const day = new Date(Date.UTC(today[0], today[1] - 1, today[2]));
  for (let i = 0; i < 366 * 6; i++, day.setUTCDate(day.getUTCDate() + 1)) {
    if (!months.includes(day.getUTCMonth() + 1)) continue;
    const dom = days.includes(day.getUTCDate()), dow = weekdays.some(w => w % 7 === day.getUTCDay());
    if (!(f[2] === '*' ? dow : f[4] === '*' ? dom : dom || dow)) continue;
    let candidateForDay: number | undefined;
    for (const hour of hours) for (const minute of minutes) {
      const candidate = instant([day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute], d.timezone);
      if (candidate !== undefined && candidate > now && (candidateForDay === undefined || candidate < candidateForDay)) candidateForDay = candidate;
    }
    if (candidateForDay !== undefined) return candidateForDay;
  }
}
export function scheduleProblem(d: ScheduleDraft): string | undefined {
  if (!d.name.trim() || !d.prompt.trim() || !d.taskId || !d.agentId) return '填写名称、要求、目标任务和助手。';
  try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { return '填写有效 IANA 时区，例如 Asia/Shanghai。'; }
  if (d.mode === 'interval' && (!Number.isInteger(d.minutes) || d.minutes < 1 || d.minutes > 525600)) return '间隔需为 1–525600 分钟的整数。';
  const due = nextDue(d);
  return due === undefined ? '无法计算下次时间。Cron 使用五段数字、*、范围、列表或步长；请核对日期和时区。'
    : due <= Date.now() ? '单次时间已过去，请选择未来时间；原要求保留。' : undefined;
}
export function dueLabel(at: number | undefined, timezone: string): string {
  if (!at) return '无下次触发';
  try { return `${new Intl.DateTimeFormat('zh-CN', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }).format(at)} · ${timezone}`; }
  catch { return '时区无效，请修复配置。'; }
}
