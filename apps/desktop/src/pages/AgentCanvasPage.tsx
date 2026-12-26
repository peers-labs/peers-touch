import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';
import {
  Button,
  Empty,
  Flex,
  Select,
  Tag,
  TextArea,
  TextField,
} from '@peers-touch/ui';
import {
  Activity,
  ArrowLeft,
  Bot,
  ChevronRight,
  CheckCircle2,
  CircleStop,
  Layers3,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { CollaborationEngineType, CollaborationTaskStatus, TaskNodeStatus } from '../gen/proto/domain/agent/orchestration_pb';
import { api, streamAgentCollaborationEvents } from '../services/desktop_api';
import type { Agent } from '../services/desktop_api';
import { AgentIconTile } from '../components/agent/AgentIconTile';
import { openAgentCreateFlow } from '../components/agent/create';
import { useAgentStore } from '../store/agent';
import { enforce_canvas_single_agent_readiness } from '../services/agentCanvasReadinessGuard';

type CanvasRunState = 'idle' | 'matched' | 'running' | 'completed' | 'failed' | 'cancelled';

interface CanvasNode {
  id: string;
  agent: Agent;
  status: CanvasRunState;
  role?: string;
  turnId?: string;
  resultSummary?: string;
}

interface DesktopExecutorNodeResult {
  status: 'completed' | 'failed';
  resultSummary: string;
  turnId: string;
  leaseId: string;
  executorId: string;
}

interface AgentCanvasPageProps {
  onBack: () => void;
  onCreateAgent: (agentName: string) => void;
}

function inferEngine(prompt: string, nodes: CanvasNode[], t: (key: string) => string) {
  const source = prompt.toLowerCase();
  if (/review|validate|risk|评审|风险|验收/.test(source)) return t('agent.canvas.engine.review');
  if (/build|implement|code|实现|落地|代码/.test(source)) return t('agent.canvas.engine.delivery');
  if (/summary|report|总结|汇总|报告/.test(source)) return t('agent.canvas.engine.synthesis');
  return nodes.length > 1 ? t('agent.canvas.engine.parallel') : t('agent.canvas.engine.single');
}

function inferEngineType(prompt: string) {
  const source = prompt.toLowerCase();
  if (/review|validate|risk|评审|风险|验收/.test(source)) return CollaborationEngineType.EXPERT_HIERARCHY;
  if (/build|implement|code|实现|落地|代码/.test(source)) return CollaborationEngineType.HIERARCHY;
  if (/debate|比较|取舍|争论/.test(source)) return CollaborationEngineType.DEBATE_JUDGE;
  return CollaborationEngineType.EXPERT_MESH;
}

function enumName(value: unknown) {
  return String(value ?? '').toUpperCase();
}

function nodeStatusToRunState(status: TaskNodeStatus | string | undefined): CanvasRunState {
  const name = enumName(status);
  if (status === TaskNodeStatus.RUNNING || name.includes('RUNNING')) return 'running';
  if (status === TaskNodeStatus.COMPLETED || name.includes('COMPLETED')) return 'completed';
  if (status === TaskNodeStatus.FAILED || name.includes('FAILED')) return 'failed';
  if (status === TaskNodeStatus.SKIPPED || name.includes('SKIPPED')) return 'cancelled';
  return 'matched';
}

function taskStatusToRunState(status?: CollaborationTaskStatus | string): CanvasRunState {
  const name = enumName(status);
  if (status === CollaborationTaskStatus.FAILED || name.includes('FAILED')) return 'failed';
  if (status === CollaborationTaskStatus.COMPLETED || name.includes('COMPLETED')) return 'completed';
  if (status === CollaborationTaskStatus.CANCELLED || name.includes('CANCELLED')) return 'cancelled';
  return 'running';
}


function formatCanvasResultSummary(summary: string | undefined, t: (key: string) => string) {
  if (!summary) return '';
  if (/no credentials|credential|provider/i.test(summary)) return t('agent.canvas.resultRuntimeUnavailable');
  return summary;
}

function formatBudgetFailure(task: unknown, t: (key: string, options?: Record<string, unknown>) => string) {
  if (taskMetaString(task, 'failure_reason') !== 'time_budget_exceeded') return '';
  const elapsed = taskMetaString(task, 'budget_elapsed_ms') || '?';
  const budget = taskMetaString(task, 'budget_time_ms') || '?';
  return t('agent.canvas.timeBudgetExceeded', { elapsed, budget });
}

function formatAcceptanceVerdict(verdict: string, t: (key: string) => string) {
  const normalized = verdict.trim().toLowerCase();
  if (normalized === 'accepted') return t('agent.canvas.acceptanceAccepted');
  if (normalized === 'rejected') return t('agent.canvas.acceptanceRejected');
  if (normalized === 'pending') return t('agent.canvas.acceptancePending');
  return t('agent.canvas.acceptanceUnknown');
}

function fieldString(value: unknown, ...keys: string[]) {
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  for (const key of keys) {
    const raw = record[key];
    if (raw !== undefined && raw !== null) return String(raw);
  }
  return '';
}

function taskMetaString(task: unknown, key: string) {
  if (!task || typeof task !== 'object') return '';
  const meta = (task as Record<string, unknown>).meta;
  if (!meta || typeof meta !== 'object') return '';
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function extractDesktopExecutorSummary(result: Record<string, unknown> | undefined) {
  if (!result) return '';
  const responseMessage = recordValue(result.response_message || result.responseMessage);
  const turn = recordValue(result.turn);
  const trace = recordValue(result.trace);
  return (
    stringValue(responseMessage.content) ||
    stringValue(responseMessage.text) ||
    stringValue(result.content) ||
    stringValue(result.text) ||
    stringValue(result.final_response) ||
    stringValue(result.finalResponse) ||
    stringValue(turn.final_response) ||
    stringValue(turn.finalResponse) ||
    stringValue(trace.final_response) ||
    stringValue(trace.finalResponse)
  );
}

function extractDesktopExecutorTurnId(result: Record<string, unknown> | undefined) {
  if (!result) return '';
  const turn = recordValue(result.turn);
  const trace = recordValue(result.trace);
  return (
    stringValue(result.turn_id) ||
    stringValue(result.turnId) ||
    stringValue(turn.turn_id) ||
    stringValue(turn.turnId) ||
    stringValue(trace.turn_id) ||
    stringValue(trace.turnId)
  );
}

function desktopExecutorPrompt(
  persisted: unknown,
  detail: { nodes: unknown[] },
  fallbackPrompt: string,
  t: (key: string, options?: Record<string, unknown>) => string,
) {
  const role = fieldString(persisted, 'role').toLowerCase();
  if (role !== 'synthesizer') return fallbackPrompt.trim();
  const description = fieldString(persisted, 'description') || t('agent.canvas.synthesizer');
  const outputs = detail.nodes
    .filter((node) => fieldString(node, 'role').toLowerCase() !== 'synthesizer')
    .map((node, index) => {
      const summary = fieldString(node, 'resultSummary', 'result_summary') || t('agent.canvas.resultRuntimeUnavailable');
      const agentId = fieldString(node, 'agentId', 'agent_id') || t('agent.canvas.agentIndex', { index: index + 1 });
      return `${index + 1}. ${agentId}: ${summary}`;
    });
  return [
    description,
    '',
    'Task:',
    fallbackPrompt.trim(),
    '',
    'Node outputs:',
    outputs.join('\n') || t('agent.canvas.resultNoNodes'),
  ].join('\n');
}

export function AgentCanvasPage({ onBack, onCreateAgent }: AgentCanvasPageProps) {
  const { t } = useTranslation('agent');
  const agents = useAgentStore(s => s.agents);
  const loadAgents = useAgentStore(s => s.loadAgents);
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [prompt, setPrompt] = useState('');
  const [runState, setRunState] = useState<CanvasRunState>('idle');
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [judgeAgentId, setJudgeAgentId] = useState('');
  const [budgetTimeMs, setBudgetTimeMs] = useState(0);
  const [taskId, setTaskId] = useState('');
  const [finalSummary, setFinalSummary] = useState('');
  const [acceptanceVerdict, setAcceptanceVerdict] = useState('');
  const [acceptanceReason, setAcceptanceReason] = useState('');
  const [runError, setRunError] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(true);
  const streamControllersRef = useRef<AbortController[]>([]);
  const taskEventSeqRef = useRef<Record<string, number>>({});
  const runSeqRef = useRef(0);
  const desktopExecutorNodeIdsRef = useRef<Set<string>>(new Set());
  const desktopExecutorInFlightRef = useRef<Set<string>>(new Set());
  const desktopExecutorResultCacheRef = useRef<Map<string, DesktopExecutorNodeResult>>(new Map());

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  useEffect(() => () => {
    streamControllersRef.current.forEach((controller) => controller.abort());
    streamControllersRef.current = [];
  }, []);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId);
  const selectedJudgeAgentId = judgeAgentId || nodes[0]?.agent.id || '';
  const engineLabel = useMemo(() => inferEngine(prompt, nodes, t), [nodes, prompt, t]);
  const canRun = nodes.length > 0 && prompt.trim().length > 0;
  const isRunning = runState === 'running';
  const judgeOptions = useMemo(() => {
    const seen = new Set<string>();
    return nodes
      .filter((node) => node.role !== 'synthesizer')
      .filter((node) => {
        if (seen.has(node.agent.id)) return false;
        seen.add(node.agent.id);
        return true;
      })
      .map((node) => ({
        label: node.agent.title || node.agent.name,
        value: node.agent.id,
      }));
  }, [nodes]);
  const budgetOptions = useMemo(() => [
    { label: t('agent.canvas.budgetUnlimited'), value: 0 },
    { label: t('agent.canvas.budgetOneMinute'), value: 60_000 },
    { label: t('agent.canvas.budgetFiveMinutes'), value: 300_000 },
    { label: t('agent.canvas.budgetFifteenMinutes'), value: 900_000 },
  ], [t]);
  const visibleAgents = useMemo(() => {
    const query = agentSearch.trim().toLowerCase();
    if (!query) return agents;
    return agents.filter((agent) =>
      [agent.title, agent.name, agent.description, agent.tags].some((value) =>
        String(value || '').toLowerCase().includes(query),
      ),
    );
  }, [agentSearch, agents]);
  const canvasTemplates = useMemo(() => [
    {
      id: 'architecture-review',
      title: t('agent.canvas.template.review'),
      description: t('agent.canvas.template.reviewDesc'),
      prompt: t('agent.canvas.template.reviewPrompt'),
      count: 3,
    },
    {
      id: 'delivery',
      title: t('agent.canvas.template.delivery'),
      description: t('agent.canvas.template.deliveryDesc'),
      prompt: t('agent.canvas.examplePrompt'),
      count: 4,
    },
    {
      id: 'research-summary',
      title: t('agent.canvas.template.research'),
      description: t('agent.canvas.template.researchDesc'),
      prompt: t('agent.canvas.template.researchPrompt'),
      count: 3,
    },
  ], [t]);
  const completedNodes = nodes.filter((node) => node.status === 'completed');
  const failedNodes = nodes.filter((node) => node.status === 'failed');
  const hasResult = runState === 'completed' || runState === 'failed' || runState === 'cancelled' || nodes.some((node) => node.resultSummary);
  const resultCards = useMemo(() => {
    const contributionLines = nodes.length
      ? nodes.map((node) => `${node.agent.title || node.agent.name}: ${formatCanvasResultSummary(node.resultSummary, t) || t(`agent.canvas.status.${node.status}`)}`)
      : [t('agent.canvas.resultNoNodes')];
    return [
      {
        title: t('agent.canvas.resultFinal'),
        tone: 'purple' as const,
        lines: [
          finalSummary || prompt.trim() || t('agent.canvas.resultNoPrompt'),
          t('agent.canvas.resultEngine', { engine: engineLabel }),
          t('agent.canvas.resultState', { state: t(`agent.canvas.status.${runState}`) }),
        ],
      },
      {
        title: t('agent.canvas.resultContributions'),
        tone: 'blue' as const,
        lines: contributionLines,
      },
      {
        title: t('agent.canvas.resultQualityCheck'),
        tone: 'green' as const,
        lines: [
          t('agent.canvas.resultAcceptanceVerdict', { verdict: formatAcceptanceVerdict(acceptanceVerdict, t) }),
          t('agent.canvas.resultCoverageNodes', { completed: completedNodes.length, total: nodes.length }),
          t('agent.canvas.resultCoverageTask', { taskId: taskId || t('agent.canvas.none') }),
          t('agent.canvas.resultCoverageTrace', { traced: nodes.filter((node) => node.turnId).length, total: nodes.length }),
          acceptanceReason || t('agent.canvas.resultAcceptancePending'),
        ],
      },
      {
        title: t('agent.canvas.resultRisks'),
        tone: failedNodes.length ? 'red' as const : 'orange' as const,
        lines: failedNodes.length
          ? failedNodes.map((node) => `${node.agent.title || node.agent.name}: ${formatCanvasResultSummary(node.resultSummary, t) || t('agent.canvas.failed')}`)
          : [
            t('agent.canvas.resultRiskCancel'),
            t('agent.canvas.resultRiskE2e'),
            t('agent.canvas.resultNextStep'),
          ],
      },
    ];
  }, [acceptanceReason, acceptanceVerdict, completedNodes.length, engineLabel, failedNodes, finalSummary, nodes, prompt, runState, t, taskId]);

  const fillExamplePrompt = useCallback(() => {
    if (isRunning) return;
    setPrompt(t('agent.canvas.examplePrompt'));
    setRunState(nodes.length ? 'matched' : 'idle');
  }, [isRunning, nodes.length, t]);

  const addAgent = useCallback((agent: Agent) => {
    if (isRunning) return;
    setNodes((current) => {
      if (current.some((node) => node.agent.id === agent.id)) return current;
      return [...current, { id: `${agent.id}:${Date.now()}`, agent, status: 'idle' }];
    });
    setRunState(prompt.trim() ? 'matched' : 'idle');
  }, [isRunning, prompt]);

  const handleCreateAgent = useCallback(() => {
    if (isRunning) return;
    openAgentCreateFlow(onCreateAgent);
  }, [isRunning, onCreateAgent]);

  const removeNode = useCallback((nodeId: string) => {
    if (isRunning) return;
    setNodes((current) => {
      const next = current.filter((node) => node.id !== nodeId);
      setRunState(next.length > 0 && prompt.trim() ? 'matched' : 'idle');
      setJudgeAgentId((currentJudge) => (next.some((node) => node.agent.id === currentJudge) ? currentJudge : ''));
      return next;
    });
    setSelectedNodeId((current) => (current === nodeId ? '' : current));
  }, [isRunning, prompt]);

  const runCanvas = useCallback(() => {
    if (!canRun) return;
    const blocker = enforce_canvas_single_agent_readiness();
    if (blocker.terminal) {
      setRunError(t(blocker.localeKey, {
        required_gate: blocker.details.required_gate,
      }));
      return;
    }

    const runSeq = runSeqRef.current + 1;
    runSeqRef.current = runSeq;
    desktopExecutorNodeIdsRef.current.clear();
    desktopExecutorInFlightRef.current.clear();
    desktopExecutorResultCacheRef.current.clear();
    const agentById = new Map([...agents, ...nodes.map((node) => node.agent)].map((agent) => [agent.id, agent]));
    const runJudgeAgentId = selectedJudgeAgentId;
    streamControllersRef.current.forEach((controller) => controller.abort());
    streamControllersRef.current = [];
    const startTaskStreams = (nextTaskId: string) => {
      streamControllersRef.current.forEach((controller) => controller.abort());
      const afterEventSeq = taskEventSeqRef.current[nextTaskId] || 0;
      streamControllersRef.current = nodes.map((node) => streamAgentCollaborationEvents(
        node.agent.id,
        (event) => {
          if (runSeqRef.current !== runSeq) return;
          if (!event.event.startsWith('agent.collaboration.')) return;
          const payload = (event.data?.payload || {}) as Record<string, any>;
          const metadata = (event.data?.metadata || {}) as Record<string, any>;
          const eventTaskId = String(payload.task_id || metadata.task_id || nextTaskId);
          const eventSeq = Number(metadata.event_seq || 0);
          if (eventTaskId && Number.isFinite(eventSeq) && eventSeq > (taskEventSeqRef.current[eventTaskId] || 0)) {
            taskEventSeqRef.current[eventTaskId] = eventSeq;
          }
          if (eventTaskId) setTaskId(eventTaskId);
          if (event.event === 'agent.collaboration.node.running') {
            setNodes((current) => current.map((currentNode) => {
              const payloadNodeId = String(payload.node_id || '');
              if (payloadNodeId ? currentNode.id !== payloadNodeId : currentNode.agent.id !== event.agentId) return currentNode;
              return {
                ...currentNode,
                id: String(payload.node_id || currentNode.id),
                role: typeof payload.role === 'string' ? payload.role : currentNode.role,
                status: 'running',
              };
            }));
          }
          if (event.event === 'agent.collaboration.node.completed' || event.event === 'agent.collaboration.node.failed') {
            setNodes((current) => current.map((currentNode) => {
              const payloadNodeId = String(payload.node_id || '');
              if (payloadNodeId ? currentNode.id !== payloadNodeId : currentNode.agent.id !== event.agentId) return currentNode;
              return {
                ...currentNode,
                id: String(payload.node_id || currentNode.id),
                role: typeof payload.role === 'string' ? payload.role : currentNode.role,
                status: event.event === 'agent.collaboration.node.failed' ? 'failed' : 'completed',
                turnId: typeof payload.turn_id === 'string' ? payload.turn_id : currentNode.turnId,
                resultSummary: typeof payload.result_summary === 'string' ? payload.result_summary : currentNode.resultSummary,
              };
            }));
          }
          if (event.event === 'agent.collaboration.task.completed') {
            setRunState('completed');
          }
          if (event.event === 'agent.collaboration.task.failed') {
            setRunState('failed');
            setRunError((current) => current || t('agent.canvas.failed'));
          }
          if (event.event === 'agent.collaboration.task.cancelled') {
            setRunState('cancelled');
          }
        },
        (error) => {
          if (runSeqRef.current !== runSeq) return;
          // HTTP gateway/dev modes may not expose long-lived Tauri streams yet;
          // the create/get fallback below still keeps the Canvas state correct.
          setRunError((current) => current || error.message);
        },
        { taskId: nextTaskId, afterEventSeq },
      ));
    };
    setRunState('running');
    setNodes((current) => current.map((node) => ({ ...node, status: 'running' })));
    setRunError('');
    void api.createAgentCollaborationTask({
      title: prompt.trim().slice(0, 80) || t('agent.canvas.title'),
      description: prompt.trim(),
      engine_type: inferEngineType(prompt),
      agent_ids: nodes.map((node) => node.agent.id),
      judge_agent_id: runJudgeAgentId,
      budget_time_ms: budgetTimeMs,
    }).then(async (created) => {
      const createdTaskId = fieldString(created.task, 'taskId', 'task_id');
      if (!createdTaskId) throw new Error(t('agent.canvas.errorNoTask'));
      if (runSeqRef.current !== runSeq) return;
      setTaskId(createdTaskId);
      taskEventSeqRef.current[createdTaskId] = taskEventSeqRef.current[createdTaskId] || 0;
      startTaskStreams(createdTaskId);
      const desktopExecutorId = `desktop-canvas-${createdTaskId}-${runSeq}`;

      const applyTaskDetail = (detail: Awaited<ReturnType<typeof api.getAgentCollaborationTask>>) => {
        const taskStatus = detail.task?.status;
        const summary = taskMetaString(detail.task, 'final_summary');
        if (summary) setFinalSummary(summary);
        const verdict = taskMetaString(detail.task, 'acceptance_verdict');
        const reason = taskMetaString(detail.task, 'acceptance_reason');
        if (verdict) setAcceptanceVerdict(verdict);
        if (reason) setAcceptanceReason(reason);
        const nextRunState = taskStatusToRunState(taskStatus);
        setRunState(nextRunState);
        if (nextRunState === 'failed') {
          const failedNode = detail.nodes.find((node) => nodeStatusToRunState(node.status) === 'failed');
          const failureSummary = fieldString(failedNode, 'resultSummary', 'result_summary');
          setRunError(formatBudgetFailure(detail.task, t) || formatCanvasResultSummary(failureSummary, t) || t('agent.canvas.failed'));
        }
        setNodes((current) => {
          const currentByNodeId = new Map(current.map((node) => [node.id, node]));
          return detail.nodes.map((persisted, index) => {
            const nodeId = fieldString(persisted, 'nodeId', 'node_id');
            const agentId = fieldString(persisted, 'agentId', 'agent_id');
            const existing = currentByNodeId.get(nodeId) || current[index];
            const agent = agentById.get(agentId) || existing?.agent || current[0]?.agent;
            return {
              id: nodeId || existing?.id || `${agentId || 'node'}:${index}`,
              agent,
              role: fieldString(persisted, 'role'),
              status: nodeStatusToRunState(persisted.status),
              turnId: fieldString(persisted, 'turnId', 'turn_id') || existing?.turnId,
              resultSummary: fieldString(persisted, 'resultSummary', 'result_summary'),
            };
          });
        });
        return nextRunState;
      };

      const executeDesktopNodes = (
        detail: Awaited<ReturnType<typeof api.getAgentCollaborationTask>>,
        schedulePoll: (delayMs?: number) => void,
      ) => {
        detail.nodes.forEach((persisted, index) => {
          const nodeId = fieldString(persisted, 'nodeId', 'node_id');
          if (!nodeId || nodeStatusToRunState(persisted.status) !== 'running') return;
          if (desktopExecutorInFlightRef.current.has(nodeId)) return;

          const submitCachedResult = async (cached: DesktopExecutorNodeResult) => {
            desktopExecutorInFlightRef.current.add(nodeId);
            let submitted = false;
            try {
              await api.submitAgentCollaborationNodeResult({
                task_id: createdTaskId,
                node_id: nodeId,
                result_summary: cached.resultSummary,
                status: cached.status,
                turn_id: cached.turnId,
                lease_id: cached.leaseId,
                executor_id: cached.executorId,
              });
              submitted = true;
              desktopExecutorResultCacheRef.current.delete(nodeId);
            } catch (error) {
              if (runSeqRef.current !== runSeq) return;
              setRunError((current) => current || (error instanceof Error ? error.message : String(error)));
            } finally {
              desktopExecutorInFlightRef.current.delete(nodeId);
              if (runSeqRef.current === runSeq) schedulePoll(submitted ? 0 : 1500);
            }
          };

          const cachedResult = desktopExecutorResultCacheRef.current.get(nodeId);
          if (cachedResult) {
            void submitCachedResult(cachedResult);
            return;
          }

          if (desktopExecutorNodeIdsRef.current.has(nodeId)) return;

          const stationAgentId = fieldString(persisted, 'agentId', 'agent_id');
          const agent = agentById.get(stationAgentId) || nodes[index]?.agent;
          if (!agent) return;

          desktopExecutorInFlightRef.current.add(nodeId);
          setNodes((current) => current.map((node) => (
            node.id === nodeId ? { ...node, status: 'running' } : node
          )));

          void (async () => {
            let status: 'completed' | 'failed' = 'completed';
            let resultSummary = t('agent.canvas.desktopExecutorCompleted');
            let turnId = '';
            let leaseId = '';
            let heartbeatTimer: number | undefined;
            try {
              const claim = await api.claimAgentCollaborationExecutorTask({
                executor_id: desktopExecutorId,
                lease_ttl_ms: 300000,
                task_id: createdTaskId,
                agent_id: stationAgentId,
                node_id: nodeId,
                capabilities: ['cli'],
              });
              if (runSeqRef.current !== runSeq) return;
              if (!claim.claimed) {
                desktopExecutorInFlightRef.current.delete(nodeId);
                schedulePoll(1500);
                return;
              }
              const claimedNodeId = fieldString(claim.node, 'nodeId', 'node_id');
              if (claimedNodeId && claimedNodeId !== nodeId) {
                throw new Error(`claimed unexpected node ${claimedNodeId}`);
              }
              leaseId = fieldString(claim.lease, 'leaseId', 'lease_id');
              if (!leaseId) {
                throw new Error('desktop executor lease is missing');
              }
              desktopExecutorNodeIdsRef.current.add(nodeId);
              heartbeatTimer = window.setInterval(() => {
                void api.heartbeatAgentCollaborationExecutorLease({
                  lease_id: leaseId,
                  executor_id: desktopExecutorId,
                  lease_ttl_ms: 300000,
                }).catch(() => undefined);
              }, 15000);
              const result = await api.executeGuardedCanvasTurnOnce({
                client_idempotency_key: crypto.randomUUID(),
                conversation_id: `${createdTaskId}:${nodeId}`,
                agent_id: agent.id,
                user_input: desktopExecutorPrompt(persisted, detail, prompt, t),
                provider: agent.provider,
                model: agent.model,
                effort: agent.effort,
              });
              if (runSeqRef.current !== runSeq) return;
              resultSummary = extractDesktopExecutorSummary(result) || t('agent.canvas.desktopExecutorCompleted');
              turnId = extractDesktopExecutorTurnId(result);
            } catch (error) {
              if (runSeqRef.current !== runSeq) return;
              if (!leaseId) {
                desktopExecutorInFlightRef.current.delete(nodeId);
                const message = error instanceof Error ? error.message : String(error);
                setRunError((current) => current || message);
                schedulePoll(1500);
                return;
              }
              status = 'failed';
              const message = error instanceof Error ? error.message : String(error);
              resultSummary = message || t('agent.canvas.desktopExecutorFailed');
            } finally {
              if (heartbeatTimer !== undefined) {
                window.clearInterval(heartbeatTimer);
              }
            }
            if (runSeqRef.current !== runSeq) return;
            const executorResult = { resultSummary, status, turnId, leaseId, executorId: desktopExecutorId };
            desktopExecutorResultCacheRef.current.set(nodeId, executorResult);
            await submitCachedResult(executorResult);
          })();
        });
      };

      const pollTask = async (attempt = 0): Promise<void> => {
        const detail = await api.getAgentCollaborationTask(createdTaskId);
        if (runSeqRef.current !== runSeq) return;
        const nextRunState = applyTaskDetail(detail);
        executeDesktopNodes(detail, (delayMs = 0) => {
          window.setTimeout(() => {
            void pollTask(attempt + 1);
          }, delayMs);
        });
        if (nextRunState === 'running' && (attempt < 120 || desktopExecutorInFlightRef.current.size > 0)) {
          window.setTimeout(() => {
            void pollTask(attempt + 1);
          }, 1500);
        }
      };
      await pollTask();
    }).catch((error) => {
      if (runSeqRef.current !== runSeq) return;
      setRunState('failed');
      setRunError(error instanceof Error ? error.message : String(error));
      setNodes((current) => current.map((node) => ({ ...node, status: 'failed' })));
    });
  }, [agents, budgetTimeMs, canRun, nodes, prompt, selectedJudgeAgentId, t]);

  const resetCanvas = useCallback(() => {
    runSeqRef.current += 1;
    streamControllersRef.current.forEach((controller) => controller.abort());
    streamControllersRef.current = [];
    desktopExecutorNodeIdsRef.current.clear();
    desktopExecutorInFlightRef.current.clear();
    desktopExecutorResultCacheRef.current.clear();
    setNodes([]);
    setPrompt('');
    setSelectedNodeId('');
    setJudgeAgentId('');
    setBudgetTimeMs(0);
    setTaskId('');
    setFinalSummary('');
    setAcceptanceVerdict('');
    setAcceptanceReason('');
    setRunError('');
    setRunState('idle');
  }, []);

  const stopCanvas = useCallback(() => {
    runSeqRef.current += 1;
    const currentTaskId = taskId;
    streamControllersRef.current.forEach((controller) => controller.abort());
    streamControllersRef.current = [];
    desktopExecutorNodeIdsRef.current.clear();
    desktopExecutorInFlightRef.current.clear();
    desktopExecutorResultCacheRef.current.clear();
    if (currentTaskId) {
      void api.cancelAgentCollaborationTask(currentTaskId).catch((error) => {
        setRunError(error instanceof Error ? error.message : String(error));
      });
    }
    setRunState('cancelled');
    setNodes((current) => current.map((node) => (node.status === 'running' ? { ...node, status: 'cancelled' } : node)));
  }, [taskId]);

  const applyCanvasTemplate = useCallback((template: (typeof canvasTemplates)[number]) => {
    if (isRunning) return;
    const selectedAgents = agents.slice(0, Math.min(template.count, agents.length));
    setNodes(selectedAgents.map((agent, index) => ({
      id: `${agent.id}:template:${template.id}:${index}`,
      agent,
      status: 'idle',
    })));
    setSelectedNodeId('');
    setTaskId('');
    setRunError('');
    setPrompt(template.prompt);
    setRunState(selectedAgents.length ? 'matched' : 'idle');
  }, [agents, canvasTemplates, isRunning]);

  return (
    <div
      style={{
        height: '100%',
        minWidth: 0,
        display: 'flex',
        background: 'var(--pt-frame)',
        color: 'var(--pt-text)',
        overflow: 'hidden',
      }}
    >
      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <WindowDragRegion><header
          style={{
            flexShrink: 0,
            minHeight: 86,
            padding: '16px 22px',
            borderBottom: `1px solid var(--pt-border)`,
            background: 'var(--pt-surface)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <Flex direction="row" align="center" gap={12} style={{ minWidth: 0 }}>
            <Button
              actionId="canvas.back"
              density="compact"
              leading={<ArrowLeft size={15} />}
              onActivate={onBack}
              title={t('agent.canvas.back')}
              aria-label={t('agent.canvas.back')}
              style={{ width: 32, height: 32, padding: 0 }}
            />
            <Flex gap={2} style={{ minWidth: 0 }}>
              <span style={{ fontSize: 11, fontWeight: 750, color: 'var(--pt-muted)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                {t('agent.canvas.eyebrow')}
              </span>
              <span style={{ fontSize: 22, fontWeight: 850, color: 'var(--pt-text)', letterSpacing: -0.4 }}>
                {t('agent.canvas.title')}
              </span>
              <span style={{ fontSize: 12, color: 'var(--pt-secondary)' }}>
                {t('agent.canvas.subtitle')}
              </span>
            </Flex>
          </Flex>
          <Flex direction="row" align="center" gap={8} style={{ flexShrink: 0 }}>
            <Tag tone="info" style={{ margin: 0 }}>{engineLabel}</Tag>
            <Tag tone="success" style={{ margin: 0 }}>{t('agent.canvas.goalKeeperEnabled')}</Tag>
          </Flex>
        </header></WindowDragRegion>

        <section
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: `${libraryOpen ? '250px' : '56px'} minmax(520px, 1fr) 320px`,
            gap: 16,
            padding: 16,
            overflow: 'auto',
          }}
        >
          <aside
            style={{
              minHeight: 0,
              borderRadius: 22,
              border: `1px solid var(--pt-border)`,
              background: 'var(--pt-surface)',
              boxShadow: 'var(--pt-shadow-float)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {libraryOpen ? (
              <>
            <Flex direction="row" align="center" justify="space-between" gap={12} style={{ padding: 14, borderBottom: `1px solid var(--pt-border)` }}>
              <Flex gap={2} style={{ minWidth: 0 }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.library')}</span>
                <span style={{ fontSize: 11, color: 'var(--pt-muted)' }}>{t('agent.canvas.libraryHint')}</span>
              </Flex>
              <Flex direction="row" gap={6} style={{ flexShrink: 0 }}>
                <Button
                  actionId="canvas.create-agent"
                  data-pt-agent-create
                  availability={isRunning ? { kind: 'disabled', reason: t('agent.canvas.status.running') } : undefined}
                  leading={<Plus size={14} />}
                  density="compact"
                  title={t('agent.sidebar.createAgent')}
                  onActivate={handleCreateAgent}
                />
                <Button actionId="canvas.collapse-library" density="compact" leading={<PanelLeftClose size={14} />} onActivate={() => setLibraryOpen(false)} title={t('agent.canvas.collapseLibrary')} />
              </Flex>
            </Flex>
            <div style={{ padding: '12px 12px 8px' }}>
              <TextField
                appearance="search"
                density="compact"
                leading={<Search size={14} color={'var(--pt-muted)'} />}
                value={agentSearch}
                onValueChange={setAgentSearch}
                placeholder={t('agent.sidebar.searchAgents')}
                style={{ height: 36, borderRadius: 10 }}
              />
            </div>
            <Flex gap={8} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 12px 12px' }}>
              {visibleAgents.map((agent) => {
                const selected = nodes.some((node) => node.agent.id === agent.id);
                return (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => addAgent(agent)}
                    disabled={isRunning}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      width: '100%',
                      minHeight: 58,
                      padding: '9px 10px',
                      borderRadius: 14,
                      border: `1px solid ${selected ? 'var(--pt-primary)' : 'var(--pt-border)'}`,
                      background: selected ? 'var(--pt-primary-subtle)' : 'var(--pt-surface)',
                      color: 'var(--pt-text)',
                      cursor: isRunning ? 'not-allowed' : 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <AgentIconTile agent={agent} size={34} selected={selected} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 750, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {agent.title || agent.name}
                      </span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--pt-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {agent.description || t('agent.canvas.agentFallback')}
                      </span>
                    </span>
                    <Plus size={14} color={'var(--pt-muted)'} />
                  </button>
                );
              })}
              {visibleAgents.length === 0 && <Empty description={t('agent.sidebar.noMatchingAgents')} />}
            </Flex>
            <div style={{ padding: 12, borderTop: `1px solid var(--pt-border)` }}>
              <div style={{ marginBottom: 8, fontSize: 13, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.templates')}</div>
              <Flex gap={6}>
                {canvasTemplates.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => applyCanvasTemplate(template)}
                    disabled={isRunning}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '9px 10px',
                      border: 0,
                      borderRadius: 12,
                      background: 'var(--pt-subtle)',
                      color: 'var(--pt-text)',
                      cursor: isRunning ? 'not-allowed' : 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 12, fontWeight: 800 }}>{template.title}</span>
                      <span style={{ display: 'block', fontSize: 11, color: 'var(--pt-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{template.description}</span>
                    </span>
                    <ChevronRight size={14} color={'var(--pt-muted)'} />
                  </button>
                ))}
              </Flex>
            </div>
              </>
            ) : (
              <Flex align="center" gap={10} style={{ height: '100%', padding: '12px 0' }}>
                <Button actionId="canvas.expand-library" density="compact" leading={<PanelLeftOpen size={14} />} onActivate={() => setLibraryOpen(true)} title={t('agent.canvas.expandLibrary')} />
                <span style={{ width: 26, height: 1, background: 'var(--pt-border)' }} />
                <Flex align="center" gap={8} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
                  {visibleAgents.map((agent) => {
                    const selected = nodes.some((node) => node.agent.id === agent.id);
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        onClick={() => addAgent(agent)}
                        disabled={isRunning}
                        title={agent.title || agent.name}
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 12,
                          border: 0,
                          background: selected ? 'var(--pt-primary-subtle)' : 'transparent',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: isRunning ? 'not-allowed' : 'pointer',
                        }}
                      >
                        <AgentIconTile agent={agent} size={28} selected={selected} subtle />
                      </button>
                    );
                  })}
                </Flex>
              </Flex>
            )}
          </aside>

          <section style={{ minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div
              style={{
                flexShrink: 0,
                padding: '14px 16px',
                borderRadius: '22px 22px 0 0',
                border: `1px solid var(--pt-border)`,
                borderBottom: 0,
                background: 'var(--pt-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <Flex gap={2}>
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.boardTitle')}</span>
                <span style={{ fontSize: 12, color: 'var(--pt-muted)' }}>{t('agent.canvas.boardHint')}</span>
              </Flex>
              <Button
                actionId="canvas.reset"
                density="compact"
                leading={<RotateCcw size={14} />}
                onActivate={resetCanvas}
                title={t('agent.canvas.reset')}
                aria-label={t('agent.canvas.reset')}
                style={{ width: 32, height: 32, padding: 0 }}
              />
            </div>
            <div
              style={{
                flex: 1,
                minHeight: 220,
                overflow: 'auto',
                padding: 16,
                border: `1px solid var(--pt-border)`,
                borderBottom: 0,
                background: 'var(--pt-canvas)',
              }}
            >
              {nodes.length === 0 ? (
                <Flex align="center" justify="center" gap={10} style={{ height: '100%', minHeight: 240, color: 'var(--pt-muted)', textAlign: 'center' }}>
                  <MousePointer2 size={28} />
                  <span style={{ maxWidth: 360, fontSize: 15, fontWeight: 750, color: 'var(--pt-secondary)' }}>{t('agent.canvas.emptyTitle')}</span>
                  <span style={{ maxWidth: 360, fontSize: 12 }}>{t('agent.canvas.empty')}</span>
                </Flex>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
                  {nodes.map((node, index) => {
                    const selected = selectedNodeId === node.id;
                    const statusStyle = node.status === 'completed'
                      ? { color: 'var(--pt-success)', background: 'var(--pt-success-subtle)' }
                      : node.status === 'running'
                        ? { color: 'var(--pt-primary)', background: 'var(--pt-primary-subtle)' }
                        : node.status === 'failed'
                          ? { color: 'var(--pt-danger)', background: 'var(--pt-danger-subtle)' }
                          : node.status === 'cancelled'
                            ? { color: 'var(--pt-warning)', background: 'var(--pt-warning-subtle)' }
                            : { color: 'var(--pt-secondary)', background: 'var(--pt-subtle)' };
                    return (
                      <div
                        key={node.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedNodeId(node.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedNodeId(node.id);
                          }
                        }}
                        style={{
                          minHeight: 140,
                          borderRadius: 18,
                          border: `1px solid ${selected ? 'var(--pt-primary)' : 'var(--pt-border)'}`,
                          background: selected ? 'var(--pt-primary-subtle)' : 'var(--pt-surface)',
                          padding: 14,
                          textAlign: 'left',
                          cursor: 'pointer',
                          boxShadow: selected ? 'var(--pt-shadow-float)' : 'var(--pt-shadow-soft)',
                        }}
                      >
                        <Flex direction="row" align="center" justify="space-between" gap={10}>
                          <Flex direction="row" align="center" gap={10} style={{ minWidth: 0 }}>
                            <AgentIconTile agent={node.agent} size={38} selected={selected} />
                            <Flex style={{ minWidth: 0 }}>
                              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--pt-muted)' }}>
                                {node.role === 'synthesizer' ? t('agent.canvas.synthesizer') : t('agent.canvas.agentIndex', { index: index + 1 })}
                              </span>
                              <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {node.agent.title || node.agent.name}
                              </span>
                            </Flex>
                          </Flex>
                          <button
                            type="button"
                            title={t('agent.canvas.removeNode')}
                            disabled={isRunning}
                            onClick={(event) => {
                              event.stopPropagation();
                              removeNode(node.id);
                            }}
                            style={{
                              width: 26,
                              height: 26,
                              border: 0,
                              borderRadius: 9,
                              background: 'var(--pt-subtle)',
                              color: 'var(--pt-secondary)',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: isRunning ? 'not-allowed' : 'pointer',
                              flexShrink: 0,
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </Flex>
                        <span style={{ ...statusStyle, display: 'inline-flex', marginTop: 12, borderRadius: 999, padding: '4px 8px', fontSize: 11, fontWeight: 750 }}>
                          {t(`agent.canvas.status.${node.status}`)}
                        </span>
                        <p style={{ margin: '10px 0 0', fontSize: 12, lineHeight: 1.5, color: 'var(--pt-secondary)' }}>
                          {node.agent.description || t('agent.canvas.agentFallback')}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div
              style={{
                flexShrink: 0,
                padding: 16,
                borderRadius: '0 0 22px 22px',
                border: `1px solid var(--pt-border)`,
                background: 'var(--pt-surface)',
              }}
            >
              <Flex direction="row" align="center" justify="space-between" gap={12} style={{ marginBottom: 10 }}>
                <Flex gap={2}>
                  <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.promptTitle')}</span>
                  <span style={{ fontSize: 12, color: 'var(--pt-muted)' }}>{t('agent.canvas.promptHint')}</span>
                </Flex>
                <Button
                  actionId="canvas.fill-example"
                  density="compact"
                  leading={<Sparkles size={14} />}
                  onActivate={fillExamplePrompt}
                  availability={isRunning ? { kind: 'disabled', reason: t('agent.canvas.status.running') } : undefined}
                >
                  {t('agent.canvas.fillExample')}
                </Button>
              </Flex>
              <TextArea
                value={prompt}
                onValueChange={(value) => {
                  setPrompt(value);
                  setRunState(value.trim() && nodes.length > 0 ? 'matched' : 'idle');
                }}
                placeholder={t('agent.canvas.promptPlaceholder')}
                disabled={isRunning}
                autoGrow
                minimumRows={4}
                maximumRows={7}
                style={{ borderRadius: 16, padding: 12, boxShadow: 'none' }}
              />
            </div>
          </section>

          <aside style={{ minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <section style={{ padding: 14, borderRadius: 20, border: `1px solid var(--pt-border)`, background: 'var(--pt-surface)', boxShadow: 'var(--pt-shadow-float)' }}>
              <Flex direction="row" align="center" gap={8} style={{ marginBottom: 12 }}>
                <Layers3 size={16} color={'var(--pt-primary)'} />
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.engineTitle')}</span>
              </Flex>
              <Flex gap={8}>
                <InfoRow icon={<Layers3 size={14} />} label={t('agent.canvas.matchedEngine')} value={engineLabel} />
                <InfoRow icon={<Bot size={14} />} label={t('agent.canvas.nodeCount')} value={String(nodes.length)} />
                <InfoRow icon={<CircleStop size={14} />} label={t('agent.canvas.runState')} value={t(`agent.canvas.status.${runState}`)} />
              </Flex>
              <Flex gap={6} style={{ marginTop: 12 }}>
                <span style={{ fontSize: 12, fontWeight: 750, color: 'var(--pt-secondary)' }}>
                  {t('agent.canvas.timeBudget')}
                </span>
                <Select<number>
                  density="compact"
                  value={budgetTimeMs}
                  disabled={isRunning}
                  options={budgetOptions}
                  onValueChange={(value) => setBudgetTimeMs(typeof value === 'number' ? value : 0)}
                  style={{ width: '100%' }}
                />
                <span style={{ fontSize: 11, lineHeight: 1.45, color: 'var(--pt-muted)' }}>
                  {t('agent.canvas.timeBudgetHint')}
                </span>
              </Flex>
              <Flex gap={6} style={{ marginTop: 12 }}>
                <span style={{ fontSize: 12, fontWeight: 750, color: 'var(--pt-secondary)' }}>
                  {t('agent.canvas.judgeAgent')}
                </span>
                <Select<string>
                  density="compact"
                  value={selectedJudgeAgentId || undefined}
                  placeholder={t('agent.canvas.judgeAgentPlaceholder')}
                  disabled={isRunning || judgeOptions.length === 0}
                  options={judgeOptions}
                  onValueChange={(value) => setJudgeAgentId(typeof value === 'string' ? value : '')}
                  style={{ width: '100%' }}
                />
                <span style={{ fontSize: 11, lineHeight: 1.45, color: 'var(--pt-muted)' }}>
                  {t('agent.canvas.judgeAgentHint')}
                </span>
              </Flex>
              <Flex direction="row" gap={8} style={{ marginTop: 12 }}>
                {runState === 'running' && (
                  <Button actionId="canvas.stop" density="compact" leading={<CircleStop size={14} />} onActivate={stopCanvas}>
                    {t('agent.canvas.stop')}
                  </Button>
                )}
                <Button
                  actionId="canvas.run"
                  density="compact"
                  emphasis="primary"
                  leading={<Play size={14} />}
                  availability={!canRun || isRunning
                    ? { kind: 'disabled', reason: nodes.length === 0 ? t('agent.canvas.resultNoNodes') : t('agent.canvas.resultNoPrompt') }
                    : undefined}
                  onActivate={runCanvas}
                  style={{ flex: 1 }}
                >
                  {t('agent.canvas.run')}
                </Button>
              </Flex>
            </section>

            <section style={{ padding: 14, borderRadius: 20, border: `1px solid var(--pt-border)`, background: 'var(--pt-surface)' }}>
              <Flex direction="row" align="center" gap={8} style={{ marginBottom: 12 }}>
                <Activity size={16} color={'var(--pt-primary)'} />
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.progressTitle')}</span>
              </Flex>
              <Flex gap={8}>
                {nodes.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--pt-muted)' }}>{t('agent.canvas.progressEmpty')}</span>
                ) : nodes.map((node) => (
                  <InfoRow key={node.id} icon={<CheckCircle2 size={14} />} label={node.agent.title || node.agent.name} value={t(`agent.canvas.status.${node.status}`)} />
                ))}
              </Flex>
            </section>

            <section style={{ padding: 14, borderRadius: 20, border: `1px solid var(--pt-border)`, background: 'var(--pt-surface)' }}>
              <Flex direction="row" align="center" gap={8} style={{ marginBottom: 12 }}>
                <Bot size={16} color={'var(--pt-primary)'} />
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{selectedNode ? t('agent.canvas.nodeSettings') : t('agent.canvas.agentDetails')}</span>
              </Flex>
              <Flex gap={8}>
                <InfoRow icon={<MousePointer2 size={14} />} label={t('agent.canvas.selectedNode')} value={selectedNode?.agent.title || selectedNode?.agent.name || t('agent.canvas.none')} />
                <InfoRow icon={<Layers3 size={14} />} label={t('agent.canvas.taskId')} value={taskId || t('agent.canvas.none')} />
                <InfoRow icon={<Layers3 size={14} />} label={t('agent.canvas.nodeId')} value={selectedNode?.id || t('agent.canvas.none')} />
                <InfoRow icon={<Bot size={14} />} label={t('agent.canvas.turnId')} value={selectedNode?.turnId || t('agent.canvas.none')} />
                {selectedNode?.resultSummary && (
                  <div style={{ padding: 10, borderRadius: 12, border: `1px solid var(--pt-border)`, background: 'var(--pt-subtle)' }}>
                    <div style={{ marginBottom: 4, fontSize: 12, fontWeight: 700, color: 'var(--pt-text)' }}>{t('agent.canvas.resultSummary')}</div>
                    <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--pt-secondary)' }}>{formatCanvasResultSummary(selectedNode.resultSummary, t)}</div>
                  </div>
                )}
                {selectedNode && (
                  <Button
                    actionId={`canvas.remove-node:${selectedNode.id}`}
                    density="compact"
                    leading={<Trash2 size={14} />}
                    onActivate={() => removeNode(selectedNode.id)}
                    availability={isRunning ? { kind: 'disabled', reason: t('agent.canvas.status.running') } : undefined}
                    title={t('agent.canvas.removeNode')}
                    aria-label={t('agent.canvas.removeNode')}
                    style={{ width: 32, height: 32, padding: 0 }}
                  />
                )}
              </Flex>
            </section>

            <section style={{ padding: 14, borderRadius: 20, border: `1px solid var(--pt-border)`, background: 'var(--pt-surface)' }}>
              <Flex direction="row" align="center" justify="space-between" style={{ marginBottom: 10 }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--pt-text)' }}>{t('agent.canvas.resultTitle')}</span>
                <Tag style={{ margin: 0 }}>{t(`agent.canvas.status.${runState}`)}</Tag>
              </Flex>
              {hasResult ? (
                <Flex gap={10}>
                  {resultCards.map((card) => (
                    <ResultCard key={card.title} title={card.title} tone={card.tone} lines={card.lines} />
                  ))}
                </Flex>
              ) : (
                <Flex direction="row" align="center" gap={10} style={{ padding: 14, borderRadius: 16, border: `1px dashed var(--pt-border)`, background: 'var(--pt-subtle)', color: 'var(--pt-secondary)' }}>
                  <Activity size={18} />
                  <span style={{ fontSize: 12, lineHeight: 1.5 }}>{t('agent.canvas.resultIdle')}</span>
                </Flex>
              )}
              {runState === 'failed' && runError && (
                <div style={{ marginTop: 10, fontSize: 12, color: 'var(--pt-danger)' }}>{runError}</div>
              )}
            </section>
          </aside>
        </section>
      </main>
    </div>
  );
}

function InfoRow({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <Flex direction="row" align="center" gap={8} style={{ padding: 10, borderRadius: 10, border: `1px solid var(--pt-border)` }}>
      <span style={{ color: 'var(--pt-muted)', display: 'flex' }}>{icon}</span>
      <span style={{ flex: 1, fontSize: 12, color: 'var(--pt-secondary)' }}>{label}</span>
      <span style={{ maxWidth: 150, fontSize: 12, fontWeight: 650, color: 'var(--pt-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
    </Flex>
  );
}

function ResultCard({
  title,
  tone,
  lines,
}: {
  title: string;
  tone: 'purple' | 'blue' | 'green' | 'orange' | 'red';
  lines: string[];
}) {
  const toneColor = {
    purple: 'var(--pt-primary)',
    blue: 'var(--pt-info)',
    green: 'var(--pt-success)',
    orange: 'var(--pt-warning)',
    red: 'var(--pt-danger)',
  }[tone];

  return (
    <div
      style={{
        minHeight: 150,
        padding: 14,
        borderRadius: 18,
        border: `1px solid var(--pt-border)`,
        background: 'var(--pt-surface)',
        boxShadow: 'var(--pt-shadow-soft)',
      }}
    >
      <Flex direction="row" align="center" gap={8} style={{ marginBottom: 10 }}>
        <span style={{ width: 8, height: 8, borderRadius: 999, background: toneColor }} />
        <span style={{ fontSize: 13, fontWeight: 750, color: 'var(--pt-text)' }}>{title}</span>
      </Flex>
      <Flex gap={7}>
        {lines.map((line, index) => (
          <div key={`${title}-${index}`} style={{ fontSize: 12, lineHeight: 1.55, color: 'var(--pt-secondary)' }}>
            {line}
          </div>
        ))}
      </Flex>
    </div>
  );
}
