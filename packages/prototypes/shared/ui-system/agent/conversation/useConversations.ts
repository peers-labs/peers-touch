import { useEffect, useRef, useState } from 'react';
import { makeTranslate, usePrefs } from '../../prefs';
import { resolveModel, type AiCatalog } from '../../ai-catalog';
import { carryDraftResources, draftId, emptyDraft, returnDirectionToDraft, submitResourceDirection, type ComposerDraft, type ConversationSession } from './composer-state';
import { activeDraft, admitQueued, beginQueueEdit, changeActiveDraft, finishQueueEdit, reorderQueue } from './queue-state';
import { buildTurnStream, codePointChunks } from './turn-stream';
import { extensionsForAgent } from '../profile/profile-data';
import { resultAnswerText, resultRetry } from './result-state';
import { OUTPUT_EXAMPLES, OUTPUT_EXAMPLE_TITLE } from './output-examples';
import type { AttachmentView, ConversationMessage, ToolCallView } from './types';
import { WORKSPACE_CHOICES } from './composer-data';
import {
  CONVERSATION_STORAGE_KEY, createTopic, discardTopics, forkTopic, relatedTopics,
  restoreWorkspace, selectTopic, sessionKey, bindExecutionSpace,
} from './workspace-state';

/** Topics, selection, drafts and timers have one atomic workspace owner. */
export function useConversations(agentId: string, extensionIds: string[], catalog: AiCatalog) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [workspace, setWorkspace] = useState(() => {
    let stored: string | null = null;
    try { stored = window.localStorage.getItem(CONVERSATION_STORAGE_KEY); } catch { /* memory remains usable */ }
    const state = restoreWorkspace(stored);
    if (!stored) for (const topic of state.topics) {
      state.sessions[sessionKey(topic.agentId, topic.id)].draft.extensionIds =
        extensionsForAgent(topic.agentId).filter(item => item.enabled).map(item => item.capabilityId);
    }
    return state;
  });
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const sessions = workspace.sessions;
  const streamers = useRef(new Map<string, { runId: string; handles: number[]; dead: boolean }>());
  const topicId = workspace.selectedByAgent[agentId] ?? null;
  const key = sessionKey(agentId, topicId ?? '');
  const session = sessions[key];
  const admissionLabels = () => ({
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    thinking: (draft: ComposerDraft) => t(draft.fullAccess ? 'agent.reply.fullAccessThinking' : 'agent.reply.thinking'),
    interrupted: t('agent.queue.interrupted'), restart: t('agent.stop.restart'),
  });

  const setSessions = (change: (previous: Record<string, ConversationSession>) => Record<string, ConversationSession>) =>
    setWorkspace(previous => {
      const next = change(previous.sessions);
      if (next === previous.sessions) return previous;
      return { ...previous, sessions: next, topics: previous.topics.map(topic => {
        const item = next[sessionKey(topic.agentId, topic.id)];
        const before = previous.sessions[sessionKey(topic.agentId, topic.id)];
        if (!item || item === before) return topic;
        return { ...topic, messageCount: item.messages.length, draft: item.draft.text,
          updatedAt: item.messages !== before?.messages || item.queue.length > (before?.queue.length ?? 0)
            ? new Date().toISOString() : topic.updatedAt };
      }) };
    });

  useEffect(() => {
    try {
      window.localStorage.setItem(CONVERSATION_STORAGE_KEY, JSON.stringify(workspace));
      setStorageUnavailable(false);
    } catch { setStorageUnavailable(true); }
  }, [workspace]);

  // Admit exactly one pending request per topic. Queue entries retain send-time settings.
  useEffect(() => {
    if (!Object.values(sessions).some(item => !item.running && !item.paused && !item.queueEdit && item.queue.length)) return;
    setSessions(previous => {
      const next = { ...previous };
      let changed = false;
      for (const [sessionKey, item] of Object.entries(previous)) {
        if (item.running || item.paused || item.queueEdit || !item.queue.length) continue;
        if (resolveModel(catalog, item.queue[0].draft.modelId).unavailable) continue;
        next[sessionKey] = admitQueued(item, item.queue[0].id, admissionLabels());
        changed = true;
      }
      return changed ? next : previous;
    });
  }, [sessions, prefs.locale, catalog.providers, catalog.defaultModel]);

  // Prototype turn director: reveal reasoning lines, then stream the answer
  // chunk by chunk so a freshly sent turn progresses like seeded turns. Each
  // running turn owns a cancellable controller keyed by its assistant id.
  useEffect(() => {
    // Reconcile: cancel directors whose run is no longer the live running turn
    // (Stop, supersede by run-now, or completion).
    for (const [streamId, controller] of streamers.current) {
      const stillRunning = Object.values(sessions).some(session => session.running?.id === streamId);
      if (!stillRunning) {
        controller.dead = true;
        controller.handles.forEach(handle => window.clearTimeout(handle));
        streamers.current.delete(streamId);
      }
    }

    for (const [streamSessionKey, session] of Object.entries(sessions)) {
      const run = session.running;
      if (!run || streamers.current.has(run.id)) continue;

      const script = buildTurnStream({
        locale: prefs.locale,
        prompt: run.draft.text,
        workspaceLabel: WORKSPACE_CHOICES.find(choice => choice.id === session.executionSpaceId)?.label,
      });
      const controller: { runId: string; handles: number[]; dead: boolean } = {
        runId: run.id, handles: [], dead: false,
      };
      streamers.current.set(run.id, controller);

      const schedule = (fn: () => void, ms: number) => {
        const handle = window.setTimeout(() => {
          if (!controller.dead) fn();
        }, ms);
        controller.handles.push(handle);
      };
      const patchRun = (patch: Partial<ConversationMessage>) => {
        setSessions(previous => {
          const current = previous[streamSessionKey];
          if (current?.running?.id !== run.id) return previous;
          return {
            ...previous,
            [streamSessionKey]: {
              ...current,
              messages: current.messages.map(message =>
                message.id === run.id ? { ...message, ...patch } : message),
            },
          };
        });
      };

      const startedAt = Date.now();
      let thoughtIndex = 0;
      let stepIndex = 0;
      const toolList: ToolCallView[] = [];
      const runStep = (index: number, done: () => void) => {
        const spec = script.steps[index];
        if (!spec) { done(); return; }
        const id = `proto-tool-${run.id}-${index}`;
        toolList.push({
          id, kind: spec.kind, title: spec.title, status: 'running', durationMs: spec.durationMs,
          resultText: spec.body,
        });
        patchRun({ tools: [...toolList] });
        schedule(() => {
          const at = toolList.findIndex(tool => tool.id === id);
          if (at >= 0) {
            toolList[at] = {
              ...toolList[at], status: 'completed', resultText: spec.body,
              lines: spec.detail ? [{ id: `${id}-out`, stream: 'stdout' as const, text: spec.detail }] : undefined,
            };
          }
          patchRun({ tools: [...toolList] });
          done();
        }, spec.durationMs);
      };
      const beforeNextThought = () => {
        if (stepIndex < script.steps.length) {
          runStep(stepIndex, () => { stepIndex += 1; revealThought(); });
        } else {
          revealThought();
        }
      };
      const revealThought = () => {
        thoughtIndex += 1;
        patchRun({ thinking: script.thoughtLines.slice(0, thoughtIndex).join('\n'), thinkingDone: false });
        if (thoughtIndex < script.thoughtLines.length) {
          schedule(beforeNextThought, script.thinkStepMs);
        } else {
          schedule(startAnswer, script.answerLeadMs);
        }
      };

      const chunks = codePointChunks(script.answer, script.answerChunkCodePoints);
      let chunkIndex = 0;
      const streamAnswer = () => {
        chunkIndex = Math.min(chunks.length, chunkIndex + 1);
        patchRun({ content: chunks.slice(0, chunkIndex).join(''), status: 'streaming' });
        if (chunkIndex < chunks.length) {
          schedule(streamAnswer, script.answerTickMs);
        } else {
          schedule(finish, 160);
        }
      };
      const startAnswer = () => {
        // Collapse the live reasoning into the disclosure as the answer starts.
        patchRun({ thinkingDone: true });
        schedule(streamAnswer, script.answerTickMs);
      };
      const finish = () => {
        if (controller.dead) return;
        controller.dead = true;
        streamers.current.delete(run.id);
        setSessions(previous => {
          const current = previous[streamSessionKey];
          if (current?.running?.id !== run.id) return previous;
          return {
            ...previous,
            [streamSessionKey]: {
              ...current,
              running: null,
              directions: current.directions?.map(direction => direction.status === 'pending'
                && direction.turnId === run.id ? { ...direction, status: 'unapplied' as const } : direction),
              messages: current.messages.map(message => message.id === run.id
                ? { ...message, status: 'completed' as const, thinkingDone: true,
                  content: script.answer, followUps: script.followUps,
                  turnDurationMs: Date.now() - startedAt }
                : message),
            },
          };
        });
      };

      schedule(revealThought, script.thinkLeadMs);
    }
  }, [sessions, prefs.locale]);

  useEffect(() => () => {
    for (const controller of streamers.current.values()) {
      controller.dead = true;
      controller.handles.forEach(handle => window.clearTimeout(handle));
    }
    streamers.current.clear();
  }, []);

  // Prototype-only continuation: show accepted-pending before the usable boundary applies it.
  useEffect(() => {
    if (!Object.values(sessions).some(item => item.running?.boundary === 'settled'
      && item.directions?.some(direction => direction.turnId === item.running?.id && direction.status === 'pending'))) return;
    const timer = window.setTimeout(() => setSessions(previous => Object.fromEntries(
      Object.entries(previous).map(([id, item]) => [id, { ...item,
        directions: item.directions?.map(direction => direction.status === 'pending'
          && direction.turnId === item.running?.id && item.running.boundary === 'settled'
          ? { ...direction, status: 'applied' as const } : direction),
      }]),
    )), 1200);
    return () => window.clearTimeout(timer);
  }, [sessions]);

  const update = (change: (current: ConversationSession) => ConversationSession) => {
    setSessions(previous => {
      if (!previous[key]) return previous;
      const next = change(previous[key]);
      return next === previous[key] ? previous : { ...previous, [key]: next };
    });
  };
  const changeDraft = (patch: Partial<ComposerDraft>) =>
    update(current => changeActiveDraft(current, patch));
  const send = () => {
    update(current => {
      if (!current.executionSpaceId) return current;
      const selection = resolveModel(catalog, activeDraft(current).modelId);
      if (selection.unavailable) return current;
      if (current.directionEdit) return submitResourceDirection(current);
      if (current.queueEdit) return finishQueueEdit({ ...current,
        queueEdit: { ...current.queueEdit, draft: { ...current.queueEdit.draft, modelId: selection.id } },
      }, true);
      if (!current.draft.text.trim()) return current;
      const draft = structuredClone({
        ...current.draft, modelId: selection.id, text: current.draft.text.trim(),
        extensionIds: current.draft.extensionIds.filter(id => extensionIds.includes(id)),
      });
      return {
        ...current, queue: [...current.queue, { id: draftId(), draft }],
        draft: { ...current.draft, text: '', attachments: [], resources: [] },
      };
    });
  };
  const stop = () => update(current => ({
    ...current, running: null, paused: true,
    directions: current.directions?.map(direction => direction.status === 'pending'
      ? { ...direction, status: 'unapplied' } : direction),
    queueEdit: current.queueEdit ? { ...current.queueEdit, wasPaused: true } : undefined,
    messages: current.messages.map(message => message.id === current.running?.id
      ? { ...message, status: 'cancelled', thinkingDone: true,
        typedError: { errorType: 'LIFECYCLE_CANCELLED',
          text: t('agent.stop.cancelled'), resolutionLabel: t('agent.stop.restart') } }
      : message),
  }));
  const answerClarification = (messageId: string, toolId: string, answer: string) =>
    update(current => ({ ...current, messages: current.messages.map(message => message.id === messageId
      ? { ...message, parts: message.parts?.map(part => part.kind === 'tool' && part.tool.id === toolId && part.tool.clarification
        ? { ...part, tool: { ...part.tool, status: 'completed',
          clarification: { ...part.tool.clarification, answer } } } : part),
        tools: message.tools?.map(tool => tool.id === toolId && tool.clarification
        ? { ...tool, status: 'completed', clarification: { ...tool.clarification, answer } }
        : tool) }
      : message) }));

  return {
    session, draft: session ? activeDraft(session) : undefined,
    topicId, storageUnavailable, composerRef, changeDraft, send, stop, answerClarification,
    topics: workspace.topics,
    sessions,
    bindSpace: (id: string) => update(current => bindExecutionSpace(current, id)),
    resourceTargets: [
      { id: 'draft', label: prefs.locale === 'zh-CN' ? '下一轮' : 'Next turn' },
      ...session?.queue.map((item, i) => ({ id: `queue:${item.id}`,
        label: `${prefs.locale === 'zh-CN' ? '待执行' : 'Queued'} ${i + 1} · ${item.draft.text.slice(0, 20)}` })) ?? [],
      ...(session?.running ? [{ id: `running:${session.running.id}`,
        label: prefs.locale === 'zh-CN' ? '当前执行 · 追加资源' : 'Running · Add direction' }] : []),
      ...session?.messages.filter(message => message.role === 'user').map(message => ({
        id: `history:${message.id}`, label: `${prefs.locale === 'zh-CN' ? '从此轮次新建分支' : 'Branch from turn'} · ${message.content?.slice(0, 20) ?? ''}`,
      })) ?? [],
    ],
    resourceTarget: session?.directionEdit ? `running:${session.directionEdit.turnId}`
      : session?.queueEdit ? `queue:${session.queueEdit.id}` : 'draft',
    selectResourceTarget: (id: string) => {
      if (id === (session?.directionEdit ? `running:${session.directionEdit.turnId}`
        : session?.queueEdit ? `queue:${session.queueEdit.id}` : 'draft')) return;
      if (id.startsWith('history:') && topicId) {
        setWorkspace(previous => {
          const next = forkTopic(previous, agentId, topicId, id.slice(8));
          if (next === previous) return previous;
          const nextKey = sessionKey(agentId, next.selectedByAgent[agentId]!);
          const original = previous.sessions[key];
          if (original) next.sessions[nextKey].draft = carryDraftResources(next.sessions[nextKey].draft, activeDraft(original));
          return next;
        });
      } else update(current => {
        if (current.queueEdit) return current;
        if (id === 'draft' && current.directionEdit) return returnDirectionToDraft(current);
        const carried = activeDraft(current);
        const clean = { ...current, directionEdit: undefined };
        if (id === 'draft') return clean;
        if (id.startsWith('queue:')) {
          const edited = beginQueueEdit(clean, id.slice(6));
          return edited.queueEdit ? { ...edited, queueEdit: { ...edited.queueEdit,
            draft: carryDraftResources(edited.queueEdit.draft, carried) } } : current;
        }
        if (id === `running:${clean.running?.id}` && clean.running) return { ...clean,
          directionEdit: { turnId: clean.running.id, draft: carryDraftResources(emptyDraft(extensionIds), carried) } };
        return current;
      });
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    cancelDirection: () => update(returnDirectionToDraft),
    withdrawDirection: (id: string) => update(current => ({ ...current,
      directions: current.directions?.map(direction => direction.id === id && direction.status === 'pending'
        ? { ...direction, status: 'withdrawn' } : direction),
    })),
    reuseDirection: (id: string) => update(current => {
      const direction = current.directions?.find(item => item.id === id);
      if (!direction) return current;
      return { ...current, draft: { ...current.draft,
        text: [current.draft.text, direction.text].filter(Boolean).join('\n'),
        resources: [...current.draft.resources, ...direction.resources.filter(resource =>
          !current.draft.resources.some(existing => existing.id === resource.id))],
        attachments: [...current.draft.attachments, ...(direction.attachments ?? []).filter(item =>
          !current.draft.attachments.some(existing => existing.id === item.id))],
      } };
    }),
    openOutputExamples: () => setWorkspace(previous => {
      const id = `topic-output-examples-${agentId}`;
      if (previous.topics.some(topic => topic.id === id)) return selectTopic(previous, agentId, id);
      return selectTopic({ ...previous, topics: [{
        id, agentId, title: OUTPUT_EXAMPLE_TITLE, updatedAt: new Date().toISOString(),
        messageCount: OUTPUT_EXAMPLES.length, draft: '',
      }, ...previous.topics], sessions: { ...previous.sessions, [sessionKey(agentId, id)]: {
        messages: structuredClone(OUTPUT_EXAMPLES), draft: emptyDraft(extensionIds), queue: [], paused: false, running: null,
      } } }, agentId, id);
    }),
    branches: relatedTopics(workspace, topicId),
    select: (id: string, ownerId = agentId) => setWorkspace(previous => selectTopic(previous, ownerId, id)),
    create: () => setWorkspace(previous =>
      createTopic(previous, agentId, t('agent.topic.untitled'), emptyDraft(extensionIds))),
    // The Agents tree shows several agents at once, so a root-row "new
    // conversation" must target that row's agent rather than the hook's
    // currently selected agent. createTopic also selects the new topic.
    createForAgent: (ownerId: string) => setWorkspace(previous =>
      createTopic(previous, ownerId, t('agent.topic.untitled'),
        emptyDraft(extensionsForAgent(ownerId).filter(item => item.enabled).map(item => item.capabilityId)))),
    fork: (beforeMessageId?: string) => {
      if (topicId) setWorkspace(previous => forkTopic(previous, agentId, topicId, beforeMessageId));
    },
    forkResult: (messageId: string) => {
      if (topicId) setWorkspace(previous => forkTopic(previous, agentId, topicId, messageId, 'after'));
    },
    retryUnavailable: (messageId: string) => resultRetry(session?.messages ?? [], messageId, catalog).unavailable,
    retryResult: (messageId: string) => update(current => {
      const retry = resultRetry(current.messages, messageId, catalog);
      if (retry.unavailable || !retry.draft) return current;
      const draft = structuredClone(retry.draft);
      return { ...current, queue: [...current.queue, { id: draftId(), draft }] };
    }),
    feedback: (messageId: string, value: 'up' | 'down' | undefined) => update(current => ({
      ...current, messages: current.messages.map(message => message.id === messageId ? { ...message, feedback: value } : message),
    })),
    // Real forward: copy the answer into another topic of the same agent and
    // select it, so the forwarded card is immediately visible. '__new__' creates
    // a destination topic first. The copy never triggers a run.
    forwardMessage: (messageId: string, targetTopicId: string) => {
      if (!topicId || targetTopicId === topicId) return;
      const source = session?.messages.find(message => message.id === messageId);
      const text = (source ? resultAnswerText(source) : '') || source?.content || '';
      if (!source || !text.trim()) return;
      const sourceTitle = workspace.topics.find(topic => topic.id === topicId)?.title ?? '';
      const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setWorkspace(previous => {
        let state = previous;
        let targetId = targetTopicId;
        if (targetTopicId === '__new__') {
          state = createTopic(previous, agentId, t('agent.result.forwardNewTopicTitle'), emptyDraft(extensionIds));
          targetId = state.topics[0]?.id ?? '';
        }
        const target = state.topics.find(topic => topic.id === targetId && topic.agentId === agentId);
        const targetSession = state.sessions[sessionKey(agentId, targetId)];
        if (!target || !targetSession) return previous;
        const forwardId = draftId();
        const forwarded: ConversationMessage = {
          id: forwardId, turnId: forwardId, role: 'assistant', status: 'completed',
          content: text, timestamp, forwardedFrom: sourceTitle,
        };
        const messages = [...targetSession.messages, forwarded];
        const nextState = {
          ...state,
          topics: state.topics.map(topic => topic.id === targetId
            ? { ...topic, messageCount: messages.length, updatedAt: new Date().toISOString() } : topic),
          sessions: { ...state.sessions, [sessionKey(agentId, targetId)]: { ...targetSession, messages } },
        };
        return selectTopic(nextState, agentId, targetId);
      });
    },
    stageSourceFeedback: (attachment: AttachmentView, comment: string) => {
      update(current => {
        const draft = activeDraft(current);
        return changeActiveDraft(current, {
          attachments: [...draft.attachments, attachment],
          text: [draft.text, comment.trim()].filter(Boolean).join('\n'),
        });
      });
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    followUp: (text: string) => {
      update(current => {
        const selection = resolveModel(catalog, activeDraft(current).modelId);
        if (selection.unavailable) return current;
        return { ...current, queue: [...current.queue, { id: draftId(),
          draft: structuredClone({ ...activeDraft(current), modelId: selection.id, text, attachments: [] }) }] };
      });
    },
    rename: (id: string, title: string) => {
      const value = title.trim();
      if (value) setWorkspace(previous => ({ ...previous,
        topics: previous.topics.map(topic => topic.id === id ? { ...topic, title: value } : topic),
      }));
    },
    pin: (id: string, pinned: boolean) => setWorkspace(previous => ({ ...previous,
      topics: previous.topics.map(topic => topic.id === id ? {
        ...topic, pinned, sortOrder: `append:${Date.now()}`,
      } : topic),
    })),
    setPaused: (paused: boolean) => update(current => current.queueEdit ? current : ({ ...current, paused })),
    editQueued: (id: string) => {
      update(current => beginQueueEdit(current, id));
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    cancelQueueEdit: () => {
      update(current => finishQueueEdit(current, false));
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    reorderQueued: (ids: readonly string[]) => update(current => reorderQueue(current, ids)),
    runQueuedNow: (id: string) => {
      update(current => {
        const entry = current.queue.find(item => item.id === id);
        const draft = current.queueEdit?.id === id ? current.queueEdit.draft : entry?.draft;
        if (!draft) return current;
        const selection = resolveModel(catalog, draft.modelId);
        if (selection.unavailable) return current;
        const next = current.queueEdit?.id === id ? { ...current,
          queueEdit: { ...current.queueEdit, draft: { ...draft, modelId: selection.id } },
        } : current;
        return admitQueued(next, id, admissionLabels(), true);
      });
      window.requestAnimationFrame(() => composerRef.current?.focus());
    },
    deleteQueued: (id: string) => update(current => current.queueEdit?.id === id ? current : ({
      ...current, queue: current.queue.filter(item => item.id !== id),
    })),
    discard: (agentIds: readonly string[], topicIds: readonly string[]) => {
      setWorkspace(previous => discardTopics(previous, agentIds, topicIds));
    },
  };
}

export type ConversationController = ReturnType<typeof useConversations>;
