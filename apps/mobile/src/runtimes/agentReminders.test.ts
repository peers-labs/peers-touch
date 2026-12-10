import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import type { MobileAuthSession } from '../features/auth/authSession';
import * as wire from '../gen/proto/domain/agent/agent_pb';
import { AgentGatewayError, createAgentGateway } from '../services/gateways/agentGateway';
import { createAgentReminders, type AgentReminderSnapshot } from './agentReminders';

function harness() {
  const session = { actorRef: { ptid: 'alice' }, stationPeerId: 's1' } as MobileAuthSession;
  const gateway = createAgentGateway(session);
  const job = create(wire.ScheduledJobSchema, {
    jobId: 'job-1', agentId: 'agent-1', conversationId: 'conv-1', name: '摘要', revision: 3n,
    scheduleKind: wire.ScheduledJobScheduleKind.INTERVAL, intervalSec: 60n, enabled: true,
  });
  const run = create(wire.ScheduledJobRunSchema, {
    runId: 'run-1', jobId: job.jobId, agentId: job.agentId, conversationId: job.conversationId,
    turnId: 'turn-1', status: wire.ScheduledJobRunStatus.FAILED, errorMessage: 'execution offline',
  });
  const list = vi.spyOn(gateway, 'listReminders').mockResolvedValue(create(wire.ListScheduledJobsResponseSchema, { jobs: [job] }));
  const get = vi.spyOn(gateway, 'getReminder').mockResolvedValue(create(wire.GetScheduledJobResponseSchema, { job }));
  const runs = vi.spyOn(gateway, 'listReminderRuns').mockResolvedValue(create(wire.ListScheduledJobRunsResponseSchema, { runs: [run] }));
  let generation = 1, owned = true, snapshot: AgentReminderSnapshot | undefined;
  const controller = new AbortController();
  const runtime = createAgentReminders({
    active: () => ({ gateway, session, generation, signal: controller.signal }),
    current: expected => generation === expected && !controller.signal.aborted,
    ownsAgent: id => owned && id === 'agent-1',
    publish: next => { snapshot = next; },
  });
  return { runtime, list, get, runs, job, run, read: () => snapshot!,
    supersede: () => { generation++; }, revoke: () => { owned = false; } };
}
describe('original Mobile reminder reader', () => {
  it('replaces each bounded inventory page and preserves confirmed rows on failure', async () => {
    const { runtime, list, job, read } = harness();
    list.mockResolvedValueOnce(create(wire.ListScheduledJobsResponseSchema, { jobs: [job], nextPage: 2 }));
    await runtime.list();
    list.mockResolvedValueOnce(create(wire.ListScheduledJobsResponseSchema, { jobs: [{ ...job, jobId: 'job-2' }] }));
    await runtime.next();
    expect(list).toHaveBeenLastCalledWith({ includePaused: true, page: 2, pageSize: 20 }, expect.any(AbortSignal));
    expect(read().jobs.map(row => row.jobId)).toEqual(['job-2']);
    list.mockRejectedValueOnce(new Error('network offline'));
    await runtime.retry();
    expect(read()).toMatchObject({ phase: 'failed', page: 2, jobs: [{ jobId: 'job-2' }] });
  });
  it('rejects oversized, duplicate, foreign and nonprogressing original pages', async () => {
    const { runtime, list, job, read, revoke } = harness();
    for (const response of [
      { jobs: Array.from({ length: 21 }, (_, i) => ({ ...job, jobId: `job-${i}` })) },
      { jobs: [job, job] }, { jobs: [job], nextPage: 1 }, { jobs: [{ ...job, revision: 0n }] },
    ]) {
      list.mockResolvedValueOnce(create(wire.ListScheduledJobsResponseSchema, response));
      await runtime.list();
      expect(read().phase).toBe('failed');
      expect(read().jobs).toEqual([]);
    }
    revoke(); await runtime.list();
    expect(read().phase).toBe('failed');
  });
  it('ignores an old account response and a closed detail response', async () => {
    const { runtime, list, get, job, read, supersede } = harness();
    let finishList!: (value: wire.ListScheduledJobsResponse) => void;
    list.mockImplementationOnce(() => new Promise(resolve => { finishList = resolve; }));
    const pending = runtime.list();
    supersede(); runtime.reset();
    finishList(create(wire.ListScheduledJobsResponseSchema, { jobs: [job] }));
    await pending;
    expect(read()).toMatchObject({ phase: 'idle', jobs: [] });
    let finishDetail!: (value: wire.GetScheduledJobResponse) => void;
    get.mockImplementationOnce(() => new Promise(resolve => { finishDetail = resolve; }));
    const detail = runtime.read('job-1');
    runtime.close();
    finishDetail(create(wire.GetScheduledJobResponseSchema, { job }));
    await detail;
    expect(read().detail).toBeUndefined();
  });
  it('rereads exact original binding before opening a run and rejects mismatched history', async () => {
    const { runtime, runs, run, get, read } = harness();
    await runtime.read('job-1');
    expect(read().detail?.runs[0].errorMessage).toBe('execution offline');
    expect(await runtime.origin('job-1', 'run-1')).toEqual({ agentId: 'agent-1', conversationId: 'conv-1', turnId: 'turn-1' });
    expect(get).toHaveBeenCalledTimes(2);
    runs.mockResolvedValueOnce(create(wire.ListScheduledJobRunsResponseSchema, { runs: [{ ...run, conversationId: 'other' }] }));
    await expect(runtime.origin('job-1', 'run-1')).rejects.toThrow('提醒暂时无法读取');
    expect(read().detail?.phase).toBe('failed');
  });
  it('removes cancelled objects after a 404 without manufacturing a successful history', async () => {
    const { runtime, get, read } = harness();
    await runtime.list(); await runtime.read('job-1');
    get.mockRejectedValueOnce(new AgentGatewayError({ status: 404, contentType: 'application/json', bodyBytes: [] }, {}));
    await runtime.retryDetail();
    expect(read()).toMatchObject({ jobs: [], detail: { phase: 'failed', job: undefined, runs: [], nextPage: 0 } });
  });
  it('reconciles opened inventory and detail on return or resume, while unopened readers stay idle', async () => {
    const { runtime, list, get, job, read } = harness();
    await runtime.refresh();
    expect(list).not.toHaveBeenCalled();
    await runtime.list(); await runtime.read('job-1');
    runtime.pause();
    get.mockResolvedValueOnce(create(wire.GetScheduledJobResponseSchema, { job: { ...job, revision: 4n, enabled: false } }));
    await runtime.refresh();
    expect(list).toHaveBeenCalledTimes(2);
    expect(read().detail?.job).toMatchObject({ revision: 4n, enabled: false });
  });
});
