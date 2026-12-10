import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import * as wire from '../../gen/proto/domain/agent/agent_pb';
import { projectAgentReminders } from './agentReminderProjection';

describe('original reminder presentation', () => {
  it('keeps one-shot trigger separate from original execution failure', () => {
    const job = create(wire.ScheduledJobSchema, {
      jobId: 'job-1', agentId: 'agent-1', conversationId: 'original-conversation',
      scheduleKind: wire.ScheduledJobScheduleKind.ONCE, runAt: '2026-12-07T09:00:00Z',
      revision: 9n, lastRunAt: { seconds: 1796634000n }, lastStatus: 'failed', lastError: 'execution offline',
    });
    const projected = projectAgentReminders({
      phase: 'ready', error: '', jobs: [job], page: 1, nextPage: 0,
      detail: { jobId: job.jobId, job, phase: 'ready', error: '', page: 1, nextPage: 0,
        runs: [create(wire.ScheduledJobRunSchema, {
          runId: 'run-1', jobId: job.jobId, status: wire.ScheduledJobRunStatus.FAILED,
          conversationId: job.conversationId, turnId: 'original-turn', errorMessage: 'execution offline',
        })] },
    }, 'alice');
    expect(projected.tasks[0]).toMatchObject({ id: 'job-1', ownerId: 'alice', version: 9, status: 'triggered',
      source: { lastStatus: 'failed', lastError: 'execution offline', conversationId: 'original-conversation' } });
    expect(projected.reminderReadback?.detail?.runs[0]).toMatchObject({ status: 'failed', time: '时间未记录',
      conversationId: 'original-conversation', turnId: 'original-turn' });
  });
  it('clears former-account projections and keeps exact paused reminders', () => {
    expect(projectAgentReminders(undefined, '')).toMatchObject({ tasks: [], reminderReadback: { phase: 'idle' } });
    const job = create(wire.ScheduledJobSchema, { jobId: 'job-1', revision: 2n,
      scheduleKind: wire.ScheduledJobScheduleKind.INTERVAL, intervalSec: 3600n });
    expect(projectAgentReminders({ phase: 'ready', error: '', jobs: [job], page: 1, nextPage: 0 }, 'alice').tasks[0])
      .toMatchObject({ status: 'paused', schedule: '每 60 分钟', nextRunAt: '' });
  });
});
