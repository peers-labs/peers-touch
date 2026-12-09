import type { MobileAuthSession } from '../features/auth/authSession';
import { ScheduledJobRunStatus, ScheduledJobScheduleKind, type ScheduledJob, type ScheduledJobRun } from '../gen/proto/domain/agent/agent_pb';
import { AgentGatewayError, type AgentGateway } from '../services/gateways/agentGateway';

export interface AgentReminderSnapshot {
  phase: 'idle' | 'loading' | 'ready' | 'failed';
  error: string;
  jobs: readonly ScheduledJob[];
  page: number;
  nextPage: number;
  detail?: {
    jobId: string; job?: ScheduledJob; phase: 'loading' | 'ready' | 'failed'; error: string;
    runs: readonly ScheduledJobRun[]; page: number; nextPage: number;
  };
}
type Active = { gateway: AgentGateway; session: MobileAuthSession; generation: number; signal: AbortSignal };
type Reader = { revision: number; controller?: AbortController };
const empty = (): AgentReminderSnapshot => ({ phase: 'idle', error: '', jobs: [], page: 1, nextPage: 0 });
const pageSize = 20;
const errorText = (error: unknown) => error instanceof AgentGatewayError
  ? [403, 404].includes(error.response.status) ? '这条提醒已取消或不再可访问。'
    : error.response.status === 401 ? '登录已过期，请重新登录后读取提醒。' : '提醒暂时无法读取，请重试。'
  : '提醒暂时无法读取，请恢复连接后重试。';

/** Session-owned reads of original ScheduledJob / ScheduledJobRun. Each next
 * page replaces the bounded page; no local scheduler or mutation path exists. */
export function createAgentReminders(owner: {
  active(): Active;
  current(generation: number): boolean;
  ownsAgent(agentId: string): boolean;
  publish(snapshot: AgentReminderSnapshot): void;
}) {
  let snapshot = empty();
  let opened = false;
  const inventory: Reader = { revision: 0 }, detail: Reader = { revision: 0 };
  const publish = (next: Partial<AgentReminderSnapshot>) => { snapshot = { ...snapshot, ...next }; owner.publish(snapshot); };
  const stop = (reader: Reader) => { reader.revision++; reader.controller?.abort(); reader.controller = undefined; };
  const readScope = (reader: Reader) => {
    stop(reader);
    const active = owner.active(), revision = reader.revision;
    const controller = new AbortController();
    reader.controller = controller;
    const abort = () => controller.abort();
    active.signal.addEventListener('abort', abort, { once: true });
    return {
      ...active, signal: controller.signal,
      current: () => owner.current(active.generation) && reader.revision === revision && !controller.signal.aborted,
      release: () => {
        active.signal.removeEventListener('abort', abort);
        if (reader.controller === controller) reader.controller = undefined;
      },
    };
  };
  const validJob = (job: ScheduledJob | undefined, id?: string): job is ScheduledJob =>
    !!job?.jobId && (!id || job.jobId === id) && !!job.agentId && owner.ownsAgent(job.agentId)
    && !!job.conversationId && job.revision > 0n && job.revision <= BigInt(Number.MAX_SAFE_INTEGER)
    && [ScheduledJobScheduleKind.CRON, ScheduledJobScheduleKind.INTERVAL, ScheduledJobScheduleKind.ONCE].includes(job.scheduleKind);
  const validPage = (length: number, next: number, page: number) => length <= pageSize
    && (!next || (length > 0 && next === page + 1));
  async function list(page = 1) {
    opened = true;
    const active = readScope(inventory);
    publish({ phase: 'loading', error: '' });
    try {
      const response = await active.gateway.listReminders({ includePaused: true, page, pageSize }, active.signal);
      if (!active.current()) return;
      if (!validPage(response.jobs.length, response.nextPage, page) ||
        response.jobs.some(job => !validJob(job)) || new Set(response.jobs.map(job => job.jobId)).size !== response.jobs.length) {
        throw new Error('mobile.agent.invalidReminderPage');
      }
      publish({ jobs: response.jobs, page, nextPage: response.nextPage, phase: 'ready', error: '' });
    } catch (error) {
      if (active.current()) publish({ phase: 'failed', error: errorText(error) });
    } finally { active.release(); }
  }
  async function read(jobId: string, page = 1) {
    const active = readScope(detail);
    const previous = snapshot.detail?.jobId === jobId ? snapshot.detail : undefined;
    publish({ detail: { jobId, job: previous?.job ?? snapshot.jobs.find(job => job.jobId === jobId),
      phase: 'loading', error: '', runs: previous?.runs ?? [], page: previous?.page ?? 1, nextPage: previous?.nextPage ?? 0 } });
    try {
      const response = await active.gateway.getReminder(jobId, active.signal);
      if (!active.current()) return;
      if (!validJob(response.job, jobId)) throw new Error('mobile.agent.invalidReminderReadback');
      const job = response.job;
      const history = await active.gateway.listReminderRuns({ jobId, page, pageSize }, active.signal);
      if (!active.current()) return;
      if (!validPage(history.runs.length, history.nextPage, page)
        || new Set(history.runs.map(run => run.runId)).size !== history.runs.length
        || history.runs.some(run => !run.runId || run.jobId !== jobId || run.agentId !== job.agentId
          || run.conversationId !== job.conversationId || run.status < ScheduledJobRunStatus.PENDING
          || run.status > ScheduledJobRunStatus.FAILED)) throw new Error('mobile.agent.invalidReminderRunPage');
      publish({ jobs: snapshot.jobs.map(row => row.jobId === jobId ? job : row),
        detail: { jobId, job, phase: 'ready', error: '', runs: history.runs, page, nextPage: history.nextPage } });
    } catch (error) {
      if (active.current()) {
        const gone = error instanceof AgentGatewayError && [403, 404].includes(error.response.status);
        publish({ ...(gone ? { jobs: snapshot.jobs.filter(job => job.jobId !== jobId) } : {}),
          detail: { ...snapshot.detail!, ...(gone ? { job: undefined, runs: [], nextPage: 0 } : {}),
            phase: 'failed', error: errorText(error) } });
      }
    } finally { active.release(); }
  }
  return {
    list, read,
    next: () => snapshot.phase === 'ready' && snapshot.nextPage ? list(snapshot.nextPage) : Promise.resolve(),
    retry: () => list(snapshot.page),
    retryDetail: () => snapshot.detail ? read(snapshot.detail.jobId, snapshot.detail.page) : Promise.resolve(),
    nextRuns: () => snapshot.detail?.phase === 'ready' && snapshot.detail.nextPage
      ? read(snapshot.detail.jobId, snapshot.detail.nextPage) : Promise.resolve(),
    close() { stop(detail); publish({ detail: undefined }); },
    pause() { stop(inventory); stop(detail); },
    reset() { stop(inventory); stop(detail); opened = false; publish(empty()); },
    async refresh() {
      const id = snapshot.detail?.jobId;
      if (opened) await list();
      if (id) await read(id);
    },
    async origin(jobId: string, runId?: string) {
      if (snapshot.detail?.jobId !== jobId || snapshot.detail.phase !== 'ready') throw new Error('请先读取这条提醒。');
      const active = owner.active();
      const page = snapshot.detail.page;
      const pending = read(jobId, page), revision = detail.revision;
      await pending;
      if (!owner.current(active.generation) || active.signal.aborted || detail.revision !== revision) {
        throw new Error('mobile.agent.scopeSuperseded');
      }
      const state = snapshot.detail;
      if (state?.jobId !== jobId || state.phase !== 'ready' || !state.job) throw new Error(state?.error || '这条提醒已不可访问。');
      const run = runId ? state.runs.find(item => item.runId === runId) : undefined;
      if (runId && (!run?.turnId || run.conversationId !== state.job.conversationId)) throw new Error('这次执行已不可访问，请重新读取记录。');
      return { conversationId: state.job.conversationId, agentId: state.job.agentId, turnId: run?.turnId };
    },
  };
}
