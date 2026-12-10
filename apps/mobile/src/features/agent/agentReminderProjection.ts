import { timestampMs } from '@bufbuild/protobuf/wkt';
import type { MobileAgentModel } from '@peers-touch/ui-composite';
import { ScheduledJobScheduleKind, ScheduledJobRunStatus, type ScheduledJob } from '../../gen/proto/domain/agent/agent_pb';
import type { AgentReminderSnapshot } from '../../runtimes/agentReminders';
import { checkedAgentNumber } from '../../services/gateways/agentCache';

const iso = (value: ScheduledJob['nextDueAt']) => value ? new Date(timestampMs(value)).toISOString() : '';
function projectJob(job: ScheduledJob, ownerId: string): MobileAgentModel['tasks'][number] {
  const schedule = job.scheduleKind === ScheduledJobScheduleKind.CRON ? `${job.cronExpr} · ${job.timezone}`
    : job.scheduleKind === ScheduledJobScheduleKind.INTERVAL
      ? `每 ${job.intervalSec % 60n === 0n ? `${job.intervalSec / 60n} 分钟` : `${job.intervalSec} 秒`}`
      : `${job.runAt} · ${job.timezone}`;
  return {
    id: job.jobId, ownerId, title: job.name, schedule, nextRunAt: iso(job.nextDueAt),
    version: checkedAgentNumber(job.revision),
    status: job.enabled ? 'active' : job.scheduleKind === ScheduledJobScheduleKind.ONCE && job.lastRunAt ? 'triggered' : 'paused',
    source: { agentId: job.agentId, conversationId: job.conversationId, prompt: job.prompt,
      lastStatus: job.lastStatus, lastError: job.lastError },
  };
}
export function projectAgentReminders(snapshot: AgentReminderSnapshot | undefined, ownerId: string): Pick<MobileAgentModel, 'tasks' | 'reminderReadback'> {
  if (!snapshot || !ownerId) return { tasks: [], reminderReadback: { phase: 'idle', error: '', hasMore: false } };
  const jobs = [...snapshot.jobs];
  if (snapshot.detail?.job) {
    const job = snapshot.detail.job, index = jobs.findIndex(row => row.jobId === job.jobId);
    if (index < 0) jobs.push(job);
    else if (job.revision >= jobs[index].revision) jobs[index] = job;
  }
  const detail = snapshot.detail;
  return {
    tasks: jobs.map(job => projectJob(job, ownerId)),
    reminderReadback: {
      phase: snapshot.phase, error: snapshot.error, hasMore: snapshot.nextPage !== 0,
      detail: detail ? {
        jobId: detail.jobId, phase: detail.phase, error: detail.error, hasMore: detail.nextPage !== 0,
        runs: detail.runs.map(run => ({
          id: run.runId, status: run.status === ScheduledJobRunStatus.SUCCESS ? 'success'
            : run.status === ScheduledJobRunStatus.FAILED ? 'failed' : run.status === ScheduledJobRunStatus.RUNNING ? 'running' : 'pending',
          time: iso(run.scheduledFor ?? run.startedAt ?? run.finishedAt) || '时间未记录',
          error: run.errorMessage, conversationId: run.conversationId, turnId: run.turnId,
        })),
      } : undefined,
    },
  };
}
