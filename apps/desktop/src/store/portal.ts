import { createDesktopStore } from './createDesktopStore';
import type { ChatFileArtifact } from './chatArtifacts';
import { parseDelegationResults, useChatStore, type DelegationTaskInfo } from './chat';
import { api, type AgentMessage } from '../services/desktop_api';
import { useSessionStore } from './session';
import { resolveToolCallProjection, toolRuntime } from '../runtimes/toolRuntime';

export type PortalView =
  | { type: 'artifacts'; messageId?: string }
  | { type: 'artifactDetail'; artifact: ChatFileArtifact }
  | { type: 'toolDetail'; messageId: string; toolCallId: string }
  | { type: 'turnDetails'; messageId: string; turnId: string }
  | { type: 'delegatedExecution'; sourceConversationId: string; sessionEpoch: number; messageId: string; toolCallId: string; taskId: string }
  | { type: 'thread'; sessionKey: string; sourceMessageId: string }
  | { type: 'topicComments'; topicKey: string }
  | { type: 'workingFiles'; sessionKey: string }
  | { type: 'workingProgress' }
  | { type: 'agentOverview'; agentId: string };

interface PortalState {
  expanded: boolean;
  portalStack: PortalView[];
  activeView: PortalView | null;
  delegatedExecution: { result: DelegationTaskInfo; messages: AgentMessage[]; cursor: number; hasMore: boolean;
    loading: boolean; error: string } | null;
}

interface PortalActions {
  openArtifact: (artifact: ChatFileArtifact) => void;
  openArtifacts: (messageId?: string) => void;
  openToolDetail: (messageId: string, toolCallId: string) => void;
  openTurnDetails: (messageId: string, turnId: string) => void;
  openDelegatedExecution: (messageId: string, toolCallId: string, taskId: string) => void;
  loadDelegatedExecution: (more?: boolean) => Promise<void>;
  openThread: (sessionKey: string, sourceMessageId: string) => void;
  openTopicComments: (topicKey: string) => void;
  openWorkingFiles: (sessionKey: string) => void;
  openWorkingProgress: () => void;
  openAgentOverview: (agentId: string) => void;
  goBack: () => void;
  collapse: () => void;
  close: () => void;
  toggle: () => void;
}

export const usePortalStore = createDesktopStore<PortalState & PortalActions>(
  'portal',
  (set, get) => {
    let childReadGeneration = 0;
    const pushPortalView = (view: PortalView) => {
      childReadGeneration++;
      set((state) => {
        const current = state.portalStack[state.portalStack.length - 1];
        const portalStack = current?.type === view.type
          ? [...state.portalStack.slice(0, -1), view]
          : [...state.portalStack, view];

        return { expanded: true, portalStack, activeView: view,
          delegatedExecution: state.delegatedExecution ? { ...state.delegatedExecution, loading: false } : null };
      });
    };

    return {
      expanded: false,
      portalStack: [],
      activeView: null,
      delegatedExecution: null,

      openArtifact: (artifact: ChatFileArtifact) => {
        pushPortalView({ type: 'artifactDetail', artifact });
      },

      openArtifacts: (messageId?: string) => {
        pushPortalView({ type: 'artifacts', messageId });
      },

      openToolDetail: (messageId: string, toolCallId: string) => {
        pushPortalView({ type: 'toolDetail', messageId, toolCallId });
      },

      openTurnDetails: (messageId: string, turnId: string) => {
        pushPortalView({ type: 'turnDetails', messageId, turnId });
      },

      openDelegatedExecution: (messageId, toolCallId, taskId) => {
        pushPortalView({ type: 'delegatedExecution', sourceConversationId: useChatStore.getState().currentSessionKey,
          sessionEpoch: useSessionStore.getState().sessionEpoch, messageId, toolCallId, taskId });
        set({ delegatedExecution: null });
        void get().loadDelegatedExecution();
      },

      loadDelegatedExecution: async (more = false) => {
        const view = get().activeView;
        if (view?.type !== 'delegatedExecution' || (more && !get().delegatedExecution?.hasMore)) return;
        const chat = useChatStore.getState();
        const epoch = useSessionStore.getState().sessionEpoch, generation = ++childReadGeneration;
        const current = () => childReadGeneration === generation && get().activeView === view
          && useSessionStore.getState().sessionEpoch === epoch && view.sessionEpoch === epoch
          && useChatStore.getState().currentSessionKey === view.sourceConversationId;
        const source = chat.messages.find((message) => message.id === view.messageId);
        const sourceTool = source?.toolCalls?.find((tool) => tool.id === view.toolCallId && tool.name === 'delegate_task');
        const tool = sourceTool && resolveToolCallProjection(sourceTool, toolRuntime.getProjection(sourceTool.id));
        const result = (tool?.result ? parseDelegationResults(tool.result) : tool?.delegationResults ?? [])
          .find((row) => row.taskId === view.taskId);
        if (!current()) return;
        if (!source?.turnId || !result?.childConversationId || result.parentTurnId !== source.turnId) {
          set({ delegatedExecution: { result: result ?? { taskId: view.taskId, taskDescription: '', childToolset: [],
            status: 'unknown', resultSummary: '', toolIterations: 0 }, messages: [], cursor: 0, hasMore: false,
            loading: false, error: 'chat.message.delegation.unavailable' } });
          return;
        }
        const previous = more ? get().delegatedExecution : null;
        set({ delegatedExecution: { result, messages: previous?.messages ?? [], cursor: previous?.cursor ?? 0,
          hasMore: previous?.hasMore ?? false, loading: true, error: '' } });
        try {
          const child = await api.getAgentConversation(result.childConversationId);
          if (!current()) return;
          if (child.conversation_id !== result.childConversationId || child.parent_id !== view.sourceConversationId
            || child.status === 'deleted') throw new Error('chat.message.delegation.identityMismatch');
          const page = await api.listAgentConversationMessages({
            conversation_id: child.conversation_id, after_seq: previous?.cursor, limit: 100,
          });
          if (!current()) return;
          if (page.messages.length > 100 || page.messages.some((message, index) =>
            message.conversation_id !== child.conversation_id || !Number.isSafeInteger(message.seq)
              || message.seq <= (index === 0 ? previous?.cursor ?? 0 : page.messages[index - 1].seq))
            || (page.has_more && (!Number.isSafeInteger(page.next_cursor)
              || page.next_cursor !== page.messages[page.messages.length - 1]?.seq))) throw new Error('chat.message.delegation.identityMismatch');
          // Keep the visible inspection bounded. Refresh returns to page one;
          // original history remains available through the same message owner.
          const messages = [...(previous?.messages ?? []).slice(-100), ...page.messages];
          set({ delegatedExecution: { result, messages, cursor: page.next_cursor,
            hasMore: page.has_more, loading: false, error: '' } });
        } catch (cause) {
          if (current()) set({ delegatedExecution: { result, messages: previous?.messages ?? [],
            cursor: previous?.cursor ?? 0, hasMore: previous?.hasMore ?? false, loading: false,
            error: cause instanceof Error ? cause.message : 'chat.message.delegation.unavailable' } });
        }
      },

      openThread: (sessionKey: string, sourceMessageId: string) => {
        pushPortalView({ type: 'thread', sessionKey, sourceMessageId });
      },

      openTopicComments: (topicKey: string) => {
        pushPortalView({ type: 'topicComments', topicKey });
      },

      openWorkingFiles: (sessionKey: string) => {
        pushPortalView({ type: 'workingFiles', sessionKey });
      },

      openWorkingProgress: () => {
        pushPortalView({ type: 'workingProgress' });
      },

      openAgentOverview: (agentId: string) => {
        pushPortalView({ type: 'agentOverview', agentId });
      },

      goBack: () => {
        childReadGeneration++;
        set((state) => {
          if (state.portalStack.length <= 1) {
            return { expanded: false, portalStack: [], activeView: null, delegatedExecution: null };
          }
          const portalStack = state.portalStack.slice(0, -1);
          return {
            portalStack,
            activeView: portalStack[portalStack.length - 1] ?? null,
            delegatedExecution: portalStack.some((view) => view.type === 'delegatedExecution')
              ? state.delegatedExecution : null,
          };
        });
      },

      collapse: () => {
        set({ expanded: false });
      },

      close: () => {
        childReadGeneration++;
        set({ expanded: false, portalStack: [], activeView: null, delegatedExecution: null });
      },

      toggle: () => {
        set((state) => {
          if (state.expanded) return { expanded: false };
          if (state.portalStack.length > 0) return { expanded: true };
          const view: PortalView = { type: 'artifacts' };
          return { expanded: true, portalStack: [view], activeView: view };
        });
      },
    };
  },
);

/** Diagnostics are read-only unless their original message belongs to the
 * selected parent Topic. Child inspection cannot acquire receipt actions. */
export function resolveTurnReceiptRecovery(
  view: Extract<PortalView, { type: 'turnDetails' }>,
): (() => Promise<void>) | undefined {
  const chat = useChatStore.getState();
  if (chat.messages.find((message) => message.id === view.messageId)?.turnId !== view.turnId) return undefined;
  const topic = chat.currentSessionKey, epoch = useSessionStore.getState().sessionEpoch;
  return async () => {
    const current = useChatStore.getState();
    if (usePortalStore.getState().activeView !== view || current.currentSessionKey !== topic
      || useSessionStore.getState().sessionEpoch !== epoch
      || current.messages.find((message) => message.id === view.messageId)?.turnId !== view.turnId) {
      throw new Error('agent.error.turnDiagnosticsIdentityMismatch');
    }
    await toolRuntime.abandonUnknownReceipts(view.turnId);
  };
}
