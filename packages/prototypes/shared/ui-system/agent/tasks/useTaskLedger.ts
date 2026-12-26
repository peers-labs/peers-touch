/**
 * Local deterministic controller for the task ledger.
 *
 * The prototype intentionally simulates execution with timers; every mutation
 * is plain React state so the same controller can later be replaced by a
 * Station-backed runtime without changing the view components.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEMO_GOAL_STEPS, SEED_ARTIFACTS, SEED_TASKS } from './task-data';
import type { Artifact, Task } from './task-types';

let goalSequence = 0;

function nowLabel(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function useTaskLedger() {
  const [tasks, setTasks] = useState<Task[]>(() => SEED_TASKS.map(task => ({
    ...task,
    artifactIds: task.artifactIds ?? [],
    steps: task.steps.map(step => ({ ...step })),
    question: task.question ? { ...task.question, choices: [...task.question.choices] } : undefined,
    approval: task.approval ? { ...task.approval, plan: [...task.approval.plan] } : undefined,
  })));
  const [artifacts, setArtifacts] = useState<Artifact[]>(() => SEED_ARTIFACTS.map(a => ({ ...a })));
  const [delivery, setDelivery] = useState<{ id: string; tone: 'pending' | 'accepted'; label: string } | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => () => {
    timers.current.forEach(id => window.clearTimeout(id));
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timers.current.push(id);
  }, []);

  /** Answer a structured question from either the ledger card or the stream card. */
  const answerQuestion = useCallback((taskId: string, answer: string) => {
    const value = answer.trim();
    if (!value) return;
    setTasks(current => current.map(task => {
      if (task.id !== taskId || !task.question || task.question.answer) return task;
      const answered: Task = {
        ...task,
        question: { ...task.question, answer: value },
        updatedLabel: nowLabel(),
      };
      // Resolving the scope question unblocks the parent delivery task.
      if (taskId === 'task-scope') {
        return {
          ...answered,
          status: 'active',
          blockedReason: undefined,
          nextStep: `范围已确认（${value}），定稿发布说明的范围声明。`,
        };
      }
      // Light/medium items are one decision: answering moves them out of the
      // “waiting on you” group into a calm in-progress/kept state.
      if (task.depth !== 'heavy') {
        return { ...answered, status: 'active', nextStep: `已按「${value}」记下，小派接着安排。` };
      }
      return answered;
    }));
  }, []);

  /** Approve or decline the plan/authorization card. */
  const decideApproval = useCallback((taskId: string, approve: boolean) => {
    setTasks(current => current.map(task => {
      if (task.id !== taskId || !task.approval || task.approval.decision) return task;
      const decision = approve ? 'approved' : 'denied';
      if (!approve) {
        return {
          ...task,
          approval: { ...task.approval, decision },
          status: 'planned',
          updatedLabel: nowLabel(),
          nextStep: '仅做静态验证；真机证据标记为 UNPROVEN，不伪造。',
        };
      }
      return {
        ...task,
        approval: { ...task.approval, decision },
        status: 'active',
        progress: Math.max(task.progress, 24),
        updatedLabel: nowLabel(),
        steps: task.steps.map((step, index) => index === 0 ? { ...step, status: 'active' } : step),
        nextStep: '启动 two Profile Desktop 并执行自适应与对话验证。',
      };
    }));
  }, []);

  /** Check a light/medium item off, or reopen it. Kept local like the rest. */
  const toggleDone = useCallback((taskId: string) => {
    setTasks(current => current.map(task => {
      if (task.id !== taskId) return task;
      const done = task.status === 'done' || task.status === 'cancelled';
      if (done) {
        return { ...task, status: task.question || task.approval ? 'waiting_user' : 'active', updatedLabel: nowLabel() };
      }
      return { ...task, status: 'done', progress: 100, updatedLabel: nowLabel() };
    }));
  }, []);

  /** Delete a task from the local ledger (prototype; artifacts are retained). */
  const removeTask = useCallback((taskId: string) => {
    setTasks(current => current.filter(task => task.id !== taskId));
  }, []);

  /** Create a goal and simulate the goal → steps → artifact loop. */
  const createGoal = useCallback((raw: string, options?: { agentId?: string; workspaceId?: string }) => {
    const title = raw.trim();
    if (!title) return null;
    goalSequence += 1;
    const id = `task-goal-${Date.now()}`;
    const stepTitles = DEMO_GOAL_STEPS[goalSequence % DEMO_GOAL_STEPS.length];
    const task: Task = {
      id,
      title,
      goal: title,
      acceptance: '步骤全部完成，并产出可打开的成果；失败或需决策时主动回到「需要你」。',
      status: 'active',
      depth: 'heavy',
      category: 'work',
      agentId: options?.agentId,
      workspaceId: options?.workspaceId,
      progress: 4,
      createdAtLabel: nowLabel(),
      updatedLabel: nowLabel(),
      origin: 'user',
      steps: stepTitles.map((stepTitle, index) => ({
        id: `${id}-s${index}`,
        title: stepTitle,
        status: index === 0 ? 'active' : 'planned',
      })),
      nextStep: stepTitles[0],
      artifactIds: [],
    };
    setTasks(current => [task, ...current]);
    setDelivery({ id, tone: 'pending', label: '发送中…' });
    later(() => setDelivery({ id, tone: 'accepted', label: '已受理 · 已持久化（不代表模型已读）' }), 420);

    const total = stepTitles.length;
    stepTitles.forEach((_, index) => {
      later(() => {
        setTasks(current => current.map(item => {
          if (item.id !== id) return item;
          const steps = item.steps.map((step, stepIndex) => {
            if (stepIndex < index) return { ...step, status: 'done' as const };
            if (stepIndex === index) return { ...step, status: 'active' as const };
            return step;
          });
          const progress = Math.min(96, Math.round(((index + 0.5) / total) * 100));
          return { ...item, steps, progress, nextStep: stepTitles[index] };
        }));
      }, 700 + index * 1100);
    });

    later(() => {
      const artifactId = `art-${id}`;
      const artifact: Artifact = {
        id: artifactId,
        title: title,
        kind: 'doc',
        summary: '小派生成 · 含结论、依据与可打开引用（原型模拟产物）。',
        updatedLabel: nowLabel(),
      };
      setArtifacts(current => [artifact, ...current]);
      setTasks(current => current.map(item => item.id === id ? {
        ...item,
        status: 'done',
        progress: 100,
        updatedLabel: nowLabel(),
        nextStep: undefined,
        steps: item.steps.map(step => ({ ...step, status: 'done' as const })),
        artifactIds: [artifactId, ...item.artifactIds],
      } : item));
    }, 700 + total * 1100 + 500);

    return id;
  }, [later]);

  const selectors = useMemo(() => {
    const needsAttention = (task: Task) =>
      task.status === 'waiting_user'
      || task.status === 'waiting_approval'
      || (task.status === 'blocked' && Boolean(task.blockedReason));
    const need = tasks.filter(needsAttention);
    const doing = tasks.filter(task => ['active', 'blocked', 'planned'].includes(task.status));
    const history = tasks.filter(task => ['done', 'cancelled'].includes(task.status));
    return {
      need,
      doing,
      history,
      needCount: need.length,
      doingCount: doing.length,
      artifactCount: artifacts.length,
    };
  }, [tasks, artifacts]);

  const scopeQuestion = useMemo(
    () => tasks.find(task => task.id === 'task-scope')?.question,
    [tasks],
  );

  return {
    tasks,
    artifacts,
    delivery,
    ...selectors,
    scopeQuestion,
    answerQuestion,
    decideApproval,
    toggleDone,
    removeTask,
    createGoal,
  };
}

export type TaskLedgerController = ReturnType<typeof useTaskLedger>;
