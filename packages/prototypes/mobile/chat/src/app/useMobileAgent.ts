import { useCallback, useEffect, useReducer, useRef } from 'react';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer } from './agent-state';
import { prototypeAgentId } from './agent-identity';
import { mobileAgentWorkActive } from './agent-queue';
import { mobileAgentExecutionBlocked, mobileAgentReadOnlyReason } from '@peers-touch/ui-composite';

/** The sample lifecycle belongs to the mounted app, outside hidden tab views. */
export function useMobileAgent(scenario: string, active: boolean) {
  const [model, dispatch] = useReducer(mobileAgentReducer, scenario, createMobileAgentModel);
  const [lifecycleRevision, wakeLifecycle] = useReducer((revision: number) => revision + 1, 0);
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const wake = () => wakeLifecycle();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('offline', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('offline', wake);
    };
  }, []);
  useEffect(() => {
    const desired = new Set<string>();
    const actor = { actorId: model.actor.id, generation: model.actor.generation };
    const schedule = (key: string, delay: number, callback: () => void) => {
      desired.add(key);
      if (!timers.current.has(key)) timers.current.set(key, window.setTimeout(() => {
        timers.current.delete(key);
        callback();
      }, delay));
    };
    if (active && !model.offline && !model.confirming) {
      for (const topic of model.topics) {
        if (!model.agents.some(agent => agent.id === topic.agentId && agent.ownerId === model.actor.id)) continue;
        const scope = `${actor.actorId}:${actor.generation}:${topic.id}`;
        // This controlled owner snapshot is a fixture, not a Desktop transport.
        // Lifecycle signals wake observation; only owner readback changes readiness.
        const original = topic.continuation;
        if (scenario === 'agent-desktop-reconnect' && topic.id === model.topicId && original
          && !original.placement.ready && document.visibilityState !== 'hidden' && navigator.onLine) {
          schedule(`${scope}:readback:${original.taskId}:${original.revision}`, 1200, () =>
            dispatch({ type: 'task-readback', topicId: topic.id, ...actor,
              continuation: { ...original, revision: original.revision + 1,
                placement: { ...original.placement, ready: true } },
              turns: topic.turns.map(turn => turn.phase === 'waiting-device' ? { ...turn, phase: 'running' } : turn) }));
        }
        for (const turn of topic.turns) {
          if (turn.phase === 'running' && !topic.stopRequest && !mobileAgentExecutionBlocked(topic)) schedule(`${scope}:run:${turn.id}:${turn.seconds}`, 2200, () =>
            dispatch({ type: 'advance', topicId: topic.id, turnId: turn.id, ...actor }));
        }
        const stop = topic.stopRequest;
        if (stop) schedule(`${scope}:stop:${stop.commandId}:${stop.turnId}`, 1000, () =>
          dispatch({ type: 'confirm-stop', topicId: topic.id, turnId: stop.turnId, commandId: stop.commandId, ...actor }));
        if (topic.queued.length && !topic.queuePaused && !topic.queueEdit && !topic.archived
          && model.modelsAvailable && !mobileAgentReadOnlyReason(topic) && !mobileAgentExecutionBlocked(topic)
          && !topic.stopRequest && !topic.turns.some(mobileAgentWorkActive)) schedule(`${scope}:queue:${topic.queued[0].id}`, 120, () =>
          dispatch({ type: 'start-queued', topicId: topic.id, ...actor }));
        for (const file of [...topic.attachments, ...(topic.queueEdit?.draft.attachments ?? [])]) {
          if (file.status === 'uploading' && !file.reading) schedule(`${scope}:file:${file.id}`, 1200, () =>
            dispatch({ type: 'attachment-ready', topicId: topic.id, id: file.id, ...actor }));
        }
      }
    }
    for (const [key, timer] of timers.current) if (!desired.has(key)) {
      window.clearTimeout(timer);
      timers.current.delete(key);
    }
  }, [model.topics, model.topicId, model.agents, model.actor, model.offline, model.confirming,
    model.modelsAvailable, active, scenario, lifecycleRevision]);
  useEffect(() => {
    const owned = timers.current;
    return () => { owned.forEach(window.clearTimeout); owned.clear(); };
  }, []);

  const onFilesPicked = useCallback((files: File[]) => {
    const topicId = model.topicId;
    const actor = { actorId: model.actor.id, generation: model.actor.generation };
    for (const file of files) {
      const id = prototypeAgentId('file');
      const oversized = file.size > 10 * 1024 * 1024;
      const readable = !oversized && (file.type.startsWith('text/') || /\.(md|txt|csv|json|ya?ml)$/i.test(file.name));
      dispatch({ type: 'attach', attachment: { id, name: file.name, size: file.size,
        status: oversized ? 'failed' : 'uploading', reading: readable } });
      if (oversized) dispatch({ type: 'notice', value: '文件超过 10 MB，请换一个更小的文件。文字已保留。' });
      if (readable) void file.text().then(contentSnapshot =>
        dispatch({ type: 'attachment-ready', topicId, id, ...actor, contentSnapshot }),
      () => dispatch({ type: 'attachment-ready', topicId, id, ...actor }));
    }
  }, [model.topicId, model.actor]);
  return { model, dispatch, onFilesPicked };
}
