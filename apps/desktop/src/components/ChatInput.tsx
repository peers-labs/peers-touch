import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type SetStateAction,
} from 'react';
import { Alert as PtAlert, Flex, IconButton, Tag, TextArea, useCommandSuggestions, type CommandSuggestion } from '@peers-touch/ui';
import { AlertTriangle, ServerCog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useChatStore, type ChatComposerAttachment } from '../store/chat';
import { useAgentStore } from '../store/agent';
import { useTopicModel } from '../hooks/useTopicModel';
import {
  selectAgentCommandCapabilityProjectionState,
  useAgentCapabilityStore,
} from '../store/agentCapabilities';
import {
  projectAgentComposerReadiness,
  type AgentComposerReadinessState,
} from '../store/agentCapabilityReadiness';
import { useMentionStore } from '../store/mentions';
import { AttachmentStage } from './composer/AttachmentStage';
import { useNativeFileDrop } from './composer/useNativeFileDrop';
import { ComposerAddMenu } from './composer/ComposerAddMenu';
import {
  AGENT_ATTACHMENT_ACCEPT,
  useAgentAttachmentDrafts,
} from './composer/useAgentAttachmentDrafts';
import { AgentModelPicker } from './composer/ComposerModelPicker';
import { useMentionTrigger } from './chat/composer/useMentionTrigger';
import { MentionPopup } from './chat/MentionPopup';
import { MentionTagBar } from './chat/MentionTag';
import {
  isAgentAttachmentRejectedError,
  type Agent,
  type AgentTurnAdmissionIntent,
} from '../services/desktop_api';
import { selectAgentCapabilityWarning } from './composer/agentCapabilityWarning';
import { removeRejectedInlineReferences } from './composer/invalidReferenceRecovery';
import { SendControl } from './composer/SendControl';
import { SendModeToggle, type ComposerSendMode } from './composer/SendModeToggle';
import { WorkspaceSelector } from './composer/WorkspaceSelector';
import { log } from '../utils/logger';
import { CapabilityReadinessState, type AgentCapabilityBinding } from '../gen/proto/domain/agent/capability_pb';
import { AgentCommandPalette } from './agent/AgentCommandPalette';
import { localAgentCommand, projectCommandInspection, type LocalAgentCommand } from './agent/agentCommandInspection';
import { createStationAgentTopic } from '../services/openAgentChatSession';
import { CurrentTurnDirectionControl, TurnDirectionTray } from './chat/TurnDirectionControls';
import {
  getTurnDirectionAvailability,
  isTurnDirectionControlVisible,
} from './chat/turnDirectionAvailability';
import { useChatTurnDirectionsStore } from '../store/chatTurnDirections';
import { submitCurrentTurnDirection } from '../runtimes/chatRuntime';
import { readWorkspaceAttachment } from '../services/agentAttachments';
import { useSessionStore } from '../store/session';
import { useAgentRequestHistory } from './composer/useAgentRequestHistory';
import { notifyError } from '../ui/feedback';

const EMPTY_CAPABILITY_BINDINGS: AgentCapabilityBinding[] = [];
const EMPTY_ATTACHMENTS: import('../services/desktop_api').AgentAttachmentRefInput[] = [];

type ComposerReadinessDisplayState =
  | AgentComposerReadinessState
  | 'checking';

function readinessTagTone(
  state: ComposerReadinessDisplayState,
): 'success' | 'warning' | 'danger' | undefined {
  if (state === 'ready') return 'success';
  if (state === 'degraded' || state === 'checking') return 'warning';
  if (
    state === 'unavailable'
    || state === 'blocked'
    || state === 'stale'
  ) {
    return 'danger';
  }
  return undefined;
}

// #region debug-point N-Q:context-overflow-composer-owner
function reportContextOverflowComposerDebug(
  hypothesisId: string,
  stage: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  return fetch('http://127.0.0.1:7792/event', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: 'context-overflow-recovery-locale',
      runId: 'owner-pre-fix',
      hypothesisId,
      location: 'ChatInput.tsx:composer-owner',
      msg: `[DEBUG] ${stage}`,
      data,
      ts: Date.now(),
    }),
  }).then(() => undefined).catch(() => undefined);
}
// #endregion

export interface ChatInputProps {
  placeholder?: string;
  minHeight?: number;
}

export function ChatInput({ placeholder: customPlaceholder, minHeight = 96 }: ChatInputProps) {
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [localView, setLocalView] = useState<LocalAgentCommand | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropTargetRef = useRef<HTMLDivElement>(null);
  const isComposingRef = useRef(false);
  const { t } = useTranslation('chat');

  const sendMessage = useChatStore(s => s.sendMessage);
  const isStreaming = useChatStore(s => s.isStreaming);
  const stopStreaming = useChatStore(s => s.stopStreaming);
  const currentSessionKey = useChatStore(s => s.currentSessionKey);
  const stagedAttachments = useChatStore((state) => state.composerAttachments[state.currentSessionKey] ?? EMPTY_ATTACHMENTS);
  const input = useChatStore(
    (state) => state.composerDrafts[state.currentSessionKey] ?? '',
  );
  const readinessErrorKey = useChatStore(s => s.readinessErrorKey);
  const composerFill = useChatStore(s => s.composerFill);
  const composerReferenceRemoval = useChatStore(s => s.composerReferenceRemoval);
  const consumeComposerModelSelection = useChatStore(s => s.consumeComposerModelSelection);
  const composerFocusNonce = useChatStore(s => s.composerFocusNonce);
  const consumeComposerFill = useChatStore(s => s.consumeComposerFill);
  const consumeComposerReferenceRemoval = useChatStore(
    s => s.consumeComposerReferenceRemoval,
  );
  const consumeComposerResourceSelection = useChatStore(
    s => s.consumeComposerResourceSelection,
  );
  const consumeComposerFocus = useChatStore(s => s.consumeComposerFocus);
  const setInput = useCallback((next: SetStateAction<string>) => {
    const state = useChatStore.getState();
    const current = state.composerDrafts[state.currentSessionKey] ?? '';
    state.setComposerDraft(
      state.currentSessionKey,
      typeof next === 'function' ? next(current) : next,
    );
  }, []);
  const {
    selectedModel,
    selectedProviderId,
    setSelectedModel,
    inherited,
    modelsPending,
    unavailableReason,
  } = useTopicModel();
  const selectedAgentName = useAgentStore(s => s.selectedAgent);
  const agents = useAgentStore(s => s.agents);
  const availableModels = useAgentStore(s => s.availableModels);
  const selectedAgentData = useMemo(
    () => agents.find((agent) => agent.name === selectedAgentName),
    [agents, selectedAgentName],
  );
  const selectedAgentSaveState = useAgentStore((state) => (
    selectedAgentData
      ? state.saveStateByAgentId[selectedAgentData.id] ?? 'idle'
      : 'idle'
  ));
  const capabilityBindings = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? state.bindingsByAgentId[selectedAgentData.id] ?? EMPTY_CAPABILITY_BINDINGS
      : EMPTY_CAPABILITY_BINDINGS
  ));
  const capabilityReadinessSnapshot = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? state.readinessByAgentId[selectedAgentData.id]
      : undefined
  ));
  const capabilityReadinessLoading = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? Boolean(state.loadingAgentIds[selectedAgentData.id])
      : false
  ));
  const capabilityLoadSettled = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? Boolean(state.loadedAgentIds[selectedAgentData.id])
      : false
  ));
  const refreshCapabilityReadiness = useAgentCapabilityStore(
    (state) => state.loadAgent,
  );
  const commandSnapshot = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? state.commandSnapshotsByAgentId[selectedAgentData.id]
      : undefined
  ));
  const commandProjectionState = useAgentCapabilityStore((state) => (
    selectedAgentData
      ? selectAgentCommandCapabilityProjectionState(
          state,
          selectedAgentData.id,
        )
      : 'unavailable'
  ));
  useEffect(() => { setLocalView(null); }, [currentSessionKey, selectedAgentName]);
  const commandInspection = localView
    ? projectCommandInspection(localView, commandSnapshot, commandProjectionState, t)
    : undefined;

  // Mention (@) system — wires the standalone mention store/popup/trigger into
  // the live agent composer. Aligns Peers @mention with LobeHub composer-level
  // mention draft behavior.
  const { handleInputChange: mentionScan, handleKeyDown: mentionKeyDown } = useMentionTrigger();
  const clearMentions = useMentionStore(s => s.clearMentions);
  const showMentionPopup = useMentionStore(s => s.showMentionPopup);

  const {
    drafts,
    readyAttachments,
    uploading: attachmentUploading,
    failed,
    addFiles,
    getInputScope,
    handlePaste,
    clearDrafts,
    acceptDrafts,
    rejectDraft,
    removeDraft,
    retryDraft,
  } = useAgentAttachmentDrafts({
    conversationId: currentSessionKey,
    stagedAttachments,
    disabled: false,
    fallbackName: t('chat.input.attachmentFallbackName'),
    onPasteError: (key) => notifyError(t(key)),
    // TW-D2: rehydrate Station-owned staged attachments from the durable
    // task draft and mirror ready refs back whenever staging changes.
    hydrateReadyAttachments: () => (
      useChatStore.getState().composerAttachments[currentSessionKey] ?? []
    ),
    onReadyAttachmentsChange: (refs) => {
      useChatStore.getState().setComposerAttachments(currentSessionKey, refs);
    },
  });
  const [sendMode, setSendMode] = useState<ComposerSendMode>('queue');
  // Reset the running-turn delivery mode when switching conversations using
  // the render-phase adjustment pattern (no cascading effect setState).
  const [sendModeSessionKey, setSendModeSessionKey] = useState(currentSessionKey);
  if (sendModeSessionKey !== currentSessionKey) {
    setSendModeSessionKey(currentSessionKey);
    setSendMode('queue');
  }
  const directionRecord = useChatTurnDirectionsStore((state) =>
    state.targetKey ? state.records[state.targetKey] : undefined,
  );
  const directionHydrated = useChatTurnDirectionsStore((state) => state.hydrated);
  const directionVisible = isTurnDirectionControlVisible(directionRecord);
  const directionReasonKey = getTurnDirectionAvailability({
    record: directionRecord,
    hydrated: directionHydrated,
    hasLocalAttachments: drafts.length > 0,
    hasReferences: stagedAttachments.length > 0,
    text: input,
  });
  const steerBlocked = !directionVisible || Boolean(directionReasonKey);
  const steerReason = directionReasonKey
    ? t(directionReasonKey)
    : directionVisible ? undefined : t('chat.direction.boundaryClosed');

  // Shared submit path for the Adjust button, Alt+Enter, and steer-mode Enter.
  // It re-reads the live store so keyboard and pointer activation cannot
  // diverge from the Station-owned boundary eligibility rules.
  const submitDirection = useCallback(() => {
    const directionState = useChatTurnDirectionsStore.getState();
    const record = directionState.targetKey
      ? directionState.records[directionState.targetKey]
      : undefined;
    if (!isTurnDirectionControlVisible(record)) return;
    const chatState = useChatStore.getState();
    const text = chatState.composerDrafts[chatState.currentSessionKey] ?? '';
    const hasReferences = Boolean(
      chatState.composerAttachments[chatState.currentSessionKey]?.length,
    );
    const reason = getTurnDirectionAvailability({
      record,
      hydrated: directionState.hydrated,
      hasLocalAttachments: drafts.length > 0,
      hasReferences,
      text,
    });
    if (!reason) void submitCurrentTurnDirection();
  }, [drafts.length]);

  const nativeDropReading = useNativeFileDrop({
    targetRef: dropTargetRef,
    getInputScope,
    onFiles: addFiles,
    onError: () => notifyError(t('chat.input.fileDropReadFailed')),
  });
  const uploading = attachmentUploading || nativeDropReading;
  const requestHistory = useAgentRequestHistory(uploading || failed);
  const currentModelId = selectedModel;
  const currentProviderId = selectedProviderId;
  const modelInfo = availableModels.find(
    (model) =>
      model.id === currentModelId
      && model.provider_id === currentProviderId,
  );
  const composerReadiness = useMemo(
    () => projectAgentComposerReadiness(
      selectedAgentData?.id ?? '',
      selectedAgentData?.version ?? 0,
      capabilityBindings,
      capabilityReadinessSnapshot,
    ),
    [
      capabilityBindings,
      capabilityReadinessSnapshot,
      selectedAgentData?.id,
      selectedAgentData?.version,
    ],
  );
  // Before the first capability load settles the absence of a snapshot is a
  // cold-start gap, not a Station verdict: show "checking" and never flash the
  // red unknown block.
  const readinessPending = Boolean(selectedAgentData) && !capabilityLoadSettled;
  const composerPending = modelsPending || readinessPending;
  const readinessDisplayState: ComposerReadinessDisplayState =
    selectedAgentSaveState === 'saving'
    || composerPending
    || (
      !composerReadiness.canSend
      && !capabilityReadinessSnapshot
      && capabilityReadinessLoading
    )
      ? 'checking'
      : composerReadiness.state;
  const readinessCanSend =
    selectedAgentSaveState !== 'saving'
    && !readinessPending
    && composerReadiness.canSend;
  const capabilityWarning = selectAgentCapabilityWarning(
    capabilityReadinessSnapshot,
    readyAttachments,
  );

  // I2 follow-up: consume a pending composer-fill request (fill-not-send), aligning
  // with LobeHub `fillInputMessage`. Populate the draft, focus, then clear the request.
  useEffect(() => {
    if (!composerFill) return;
    // #region debug-point N-Q:context-overflow-composer-fill
    void reportContextOverflowComposerDebug('N-Q', 'composer-fill-observed', {
      currentSessionPresent: currentSessionKey.length > 0,
      requestedEmpty: composerFill.text.length === 0,
      requestedLength: composerFill.text.length,
    });
    // #endregion
    if (composerFill.sessionKey !== currentSessionKey) {
      consumeComposerFill();
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (useChatStore.getState().currentSessionKey !== composerFill.sessionKey) return;
      setLocalView(null);
      setInput((current) => composerFill.append
        ? `${current}${current && !/\s$/.test(current) ? '\n' : ''}${composerFill.text}`
        : composerFill.text);
      consumeComposerFill();
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const end = composerFill.append
          ? el.value.length + composerFill.text.length + 1
          : composerFill.text.length;
        el.setSelectionRange(end, end);
        // #region debug-point N-P:context-overflow-composer-fill-frame
        void reportContextOverflowComposerDebug(
          'N-P',
          'composer-fill-animation-frame',
          {
            currentNodePresent: true,
            currentNodeConnected: el.isConnected,
            domEmpty: el.value.length === 0,
            domLength: el.value.length,
            requestStillPending:
              useChatStore.getState().composerFill !== null,
          },
        );
        // #endregion
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [composerFill, consumeComposerFill, currentSessionKey]);

  // Invalid references remain composer-owned: remove only the Station-selected
  // inline token after the user invokes recovery, without touching attachments.
  useEffect(() => {
    if (
      !composerReferenceRemoval
      || composerReferenceRemoval.sessionKey !== currentSessionKey
    ) {
      return;
    }
    let active = true;
    const request = composerReferenceRemoval;
    const sourceDraft = input;

    void removeRejectedInlineReferences(
      sourceDraft,
      request.referenceKind,
      request.referenceHash,
    ).then(({ draft }) => {
      if (!active) return;
      consumeComposerReferenceRemoval(request.nonce);
      setInput((current) => current === sourceDraft ? draft : current);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }).catch((error: unknown) => {
      if (!active) return;
      consumeComposerReferenceRemoval(request.nonce);
      log.error('chat', 'Failed to remove invalid inline reference', {
        error: error instanceof Error ? error.message : String(error),
      });
      requestAnimationFrame(() => textareaRef.current?.focus());
    });

    return () => {
      active = false;
    };
  }, [
    composerReferenceRemoval,
    consumeComposerReferenceRemoval,
    currentSessionKey,
    input,
  ]);

  useEffect(() => {
    // Keep the native picker composer-owned. The direct store subscription
    // opens it in the originating user-action stack, then restores the draft
    // focus without retrying or resending the failed Turn.
    const unsubscribeResourceSelection = useChatStore.subscribe((state) => {
      const request = state.composerResourceSelection;
      if (!request || request.sessionKey !== state.currentSessionKey) return;
      consumeComposerResourceSelection(request.nonce);
      fileInputRef.current?.click();
      requestAnimationFrame(() => textareaRef.current?.focus());
    });
    if (composerFocusNonce !== 0) {
      consumeComposerFocus();
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
    return unsubscribeResourceSelection;
  }, [
    composerFocusNonce,
    consumeComposerFocus,
    consumeComposerResourceSelection,
  ]);

  useEffect(() => useChatStore.subscribe((state) => {
    const request = state.composerModelSelection;
    if (!request || request.sessionKey !== state.currentSessionKey) return;
    consumeComposerModelSelection(request.nonce);
    setModelDropdownOpen(true);
  }), [consumeComposerModelSelection]);

  const toComposerAttachments = useCallback((): ChatComposerAttachment[] =>
    readyAttachments.map((attachment) => ({
      cid: attachment.object_ref,
      filename: attachment.filename,
      mime_type: attachment.mime_type,
      size: attachment.size_bytes,
      attachment,
    })),
  [readyAttachments]);

  const handleSend = useCallback((admissionIntent?: AgentTurnAdmissionIntent) => {
    const text = input.trim();
    const command = localAgentCommand(input);
    if (command) { setLocalView(command); return; }
    if (localView) return;
    const latestAgentState = useAgentStore.getState();
    const latestAgent = latestAgentState.agents.find(
      (agent) => agent.name === latestAgentState.selectedAgent,
    );
    if (!latestAgent) return;
    const latestCapabilityState = useAgentCapabilityStore.getState();
    const latestCapabilityLoadSettled = Boolean(
      latestCapabilityState.loadedAgentIds[latestAgent.id],
    );
    const latestReadiness = projectAgentComposerReadiness(
      latestAgent.id,
      latestAgent.version,
      latestCapabilityState.bindingsByAgentId[latestAgent.id]
        ?? EMPTY_CAPABILITY_BINDINGS,
      latestCapabilityState.readinessByAgentId[latestAgent.id],
    );
    const latestCapabilityWarning = selectAgentCapabilityWarning(
      latestCapabilityState.readinessByAgentId[latestAgent.id],
      readyAttachments,
    );
    if (
      (!text && readyAttachments.length === 0)
      || uploading
      || failed
      || !latestAgentState.modelsLoaded
      || latestAgentState.saveStateByAgentId[latestAgent.id] === 'saving'
      || !latestCapabilityLoadSettled
      || !latestReadiness.canSend
      || latestCapabilityWarning?.blocking
    ) return;
    sendMessage(text, toComposerAttachments(), {
      admissionIntent,
      onAccepted: ({ sessionKey, draftCleared }) => {
        acceptDrafts(sessionKey, readyAttachments);
        if (useChatStore.getState().currentSessionKey !== sessionKey || !draftCleared) return;
        clearMentions();
      },
      onRejected: (error) => {
        if (!isAgentAttachmentRejectedError(error)) return;
        rejectDraft(
          error.details.attachment_id,
          error.locale_key || 'agent.errors.attachmentRejected',
        );
      },
    });
  }, [input, localView, readyAttachments, uploading, failed, sendMessage, toComposerAttachments, acceptDrafts, clearMentions, rejectDraft]);

  // Scan the draft for "@" triggers whenever it changes, driving the popup.
  const handleInputChange = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setLocalView(null);
    requestHistory.reset();
    const value = event.target.value;
    // #region debug-point Q:context-overflow-native-input
    void reportContextOverflowComposerDebug('Q', 'native-input-observed', {
      nextEmpty: value.length === 0,
      nextLength: value.length,
    });
    // #endregion
    setInput(value);
    mentionScan(value, event.target.selectionStart ?? value.length);
  }, [mentionScan]);

  // Insert the selected agent's mention token into the draft at the "@" position.
  const handleMentionSelect = useCallback((_agent: Agent, insertText: string) => {
    const el = textareaRef.current;
    setInput((prev) => {
      const cursor = el?.selectionStart ?? prev.length;
      const before = prev.slice(0, cursor);
      const after = prev.slice(cursor);
      const atIndex = before.lastIndexOf('@');
      if (atIndex === -1) return prev;
      const next = before.slice(0, atIndex) + insertText + after;
      return next;
    });
    // Return focus to the textarea after selection.
    requestAnimationFrame(() => el?.focus());
  }, []);

  const commandCandidates = useMemo<CommandSuggestion[]>(() => [
    ...['help', 'tools', 'skills', 'clear'].map(id => ({
      id, token: id, description: t(`chat.input.commands.command.${id}.description`),
    })),
    ...(commandProjectionState === 'ready' ? commandSnapshot?.items ?? [] : [])
      .filter(item => item.readiness === CapabilityReadinessState.READY)
      .map(item => ({
        id: item.capabilityId,
        token: (item.displayMetadata?.name || item.sourceInstanceId || item.capabilityId)
          .trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        description: item.displayMetadata?.description,
      })).filter(item => item.token),
  ], [commandProjectionState, commandSnapshot, t]);
  const commandSuggestions = useCommandSuggestions(input, commandCandidates, command => {
    if (command.id === 'clear') void clearToStationTopic();
    else if (command.id === 'help' || command.id === 'tools' || command.id === 'skills') setLocalView(command.id);
    else setInput(`/${command.token} `);
    requestAnimationFrame(() => textareaRef.current?.focus());
  });
  const selectCommand = (command: CommandSuggestion) => {
    if (!localView) { commandSuggestions.select(command); return; }
    if (localView === 'help' || !selectedAgentData || command.disabled) return;
    const state = useAgentCapabilityStore.getState();
    if (selectAgentCommandCapabilityProjectionState(state, selectedAgentData.id) !== 'ready') return;
    const item = state.commandSnapshotsByAgentId[selectedAgentData.id]?.items.find(
      item => item.capabilityId === command.id && item.capabilityVersion === command.version,
    );
    if (!item || item.readiness !== CapabilityReadinessState.READY) return;
    const token = command.token.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!token) return;
    setLocalView(null);
    setInput(`/${token} `);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const dismissCommandInspection = useCallback(() => {
    setLocalView(null);
    commandSuggestions.dismiss();
    textareaRef.current?.focus();
  }, [commandSuggestions.dismiss]);
  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number };
    if (event.key === 'Enter' && (isComposingRef.current || native.isComposing || native.keyCode === 229)) return;
    if (localView) {
      if (event.key === 'Escape') { event.preventDefault(); dismissCommandInspection(); return; }
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault(); return;
      }
    }
    if (!localView && commandSuggestions.onKeyDown(event)) return;
    // Let the mention popup consume navigation keys while it is open.
    if (mentionKeyDown(event)) return;
    if (requestHistory.handleKeyDown(event)) return;
    if (event.key !== 'Enter') return;
    if (event.shiftKey) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const textarea = event.currentTarget;
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      setInput((previous) => `${previous.slice(0, start)}\n${previous.slice(end)}`);
      requestAnimationFrame(() => {
        textarea.setSelectionRange(start + 1, start + 1);
      });
      return;
    }
    // Alt+Enter is the keyboard equivalent of "Adjust current task": submit a
    // turn direction at the Station-owned tool boundary. It never bypasses the
    // same eligibility rules as the visible button.
    if (event.key === 'Enter' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      submitDirection();
      return;
    }
    event.preventDefault();
    // In steer mode while a turn is running, Enter joins the current task at
    // the next boundary; otherwise Enter keeps the Station-owned FIFO path.
    if (isStreaming && sendMode === 'steer') {
      submitDirection();
      return;
    }
    // While a turn is running, Enter admits the draft behind the active turn
    // (FIFO) instead of trying to start a concurrent request.
    handleSend(isStreaming ? 'TURN_ADMISSION_INTENT_QUEUE_ONLY' : undefined);
  }, [localView, dismissCommandInspection, commandSuggestions.onKeyDown, handleSend, isStreaming, sendMode, submitDirection, mentionKeyDown, requestHistory.handleKeyDown]);

  const clearToStationTopic = useCallback(async () => {
    if (!selectedAgentData || creatingTopic) return;
    setCreatingTopic(true);
    try {
      await createStationAgentTopic(
        selectedAgentData,
        t('chat.input.commands.newTopicTitle'),
      );
      setInput('');
      clearDrafts(false);
      clearMentions();
      requestAnimationFrame(() => textareaRef.current?.focus());
    } catch (error) {
      log.error('chat', 'Failed to create Station topic from /clear', {
        error: error instanceof Error ? error.message : String(error),
      });
      notifyError(t('chat.input.commands.clearFailed'));
      requestAnimationFrame(() => textareaRef.current?.focus());
    } finally {
      setCreatingTopic(false);
    }
  }, [
    clearDrafts,
    clearMentions,
    creatingTopic,
    selectedAgentData,
    t,
  ]);

  const handlePickImages = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFilesSelected = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    if (files.length > 0) addFiles(files);
    event.target.value = '';
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [addFiles]);

  const handlePickWorkspaceFile = useCallback(async (path: string, root: string) => {
    const key = useChatStore.getState().currentSessionKey;
    const epoch = useSessionStore.getState().sessionEpoch;
    const inputScope = getInputScope();
    const { file, source } = await readWorkspaceAttachment(path, root);
    if (inputScope !== getInputScope()
      || key !== useChatStore.getState().currentSessionKey || epoch !== useSessionStore.getState().sessionEpoch) {
      throw new Error('chat.input.workspaceChanged');
    }
    addFiles([file], source);
    requestAnimationFrame(() => {
      if (inputScope === getInputScope()) textareaRef.current?.focus();
    });
  }, [addFiles, getInputScope]);

  const handleDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    const files = Array.from(event.dataTransfer.files);
    if (!files.length) return;
    event.preventDefault();
    addFiles(files);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [addFiles]);

  const sendDisabled =
    (!input.trim() && readyAttachments.length === 0)
    || uploading
    || failed
    || modelsPending
    || Boolean(unavailableReason)
    || !readinessCanSend
    || Boolean(capabilityWarning?.blocking);

  const modelDisplayName = modelInfo?.display_name || modelInfo?.id || currentModelId;
  const modelLabel = modelInfo
    ? modelDisplayName
    : currentModelId || t('chat.model.select');
  const providerLabel =
    modelInfo?.provider_name
    || modelInfo?.provider_id
    || selectedProviderId
    || t('chat.input.runtimeSnapshot.unknown');
  const readinessReasonKey = selectedAgentSaveState === 'saving'
    ? 'checking'
    : composerReadiness.state;
  const snapshotSelectionLabel = modelsPending
    ? t('chat.input.runtimeSnapshot.loadingModels')
    : t('chat.input.runtimeSnapshot.selection', {
      model: modelLabel,
      provider: providerLabel,
    });

  return (
    <section
      data-pt-agent-composer
      style={{
        width: '100%',
        minHeight,
        border: '1px solid var(--pt-border)',
        // Grounded dock inside the composer bar: a surface tile, not a floating
        // card. Geometry owner is pages/conversationLayout.ts.
        borderRadius: 12,
        background: 'var(--pt-subtle)',
        boxSizing: 'border-box',
        padding: '8px 12px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 8,
      }}
    >
      <TurnDirectionTray />
      <AttachmentStage drafts={drafts} onRemove={removeDraft} onRetry={retryDraft} />

      {/* Ready is the expected steady state — Trae-style composers stay
          quiet instead of showing a permanent provider banner. The row only
          exists for checking/degraded/unavailable states; hard blockers have
          their own error strip below. */
          readinessDisplayState !== 'ready' && (
      <Flex
        direction="row"
        align="center"
        gap={7}
        data-pt-agent-runtime-snapshot={
          composerReadiness.runtimeSnapshotId || 'unknown'
        }
        data-pt-agent-readiness-snapshot={
          composerReadiness.snapshotId || 'unknown'
        }
        data-pt-agent-readiness-state={readinessDisplayState}
        data-pt-agent-model-compatibility={composerReadiness.compatibility}
        data-pt-agent-selected-provider={currentProviderId || 'unknown'}
        data-pt-agent-selected-model={currentModelId || 'unknown'}
        data-pt-agent-readiness-authority={composerReadiness.authority}
        data-pt-agent-readiness-reason={composerReadiness.reasonCode}
        aria-live="polite"
        style={{
          width: '100%',
          minWidth: 0,
          borderRadius: 'var(--pt-radius-sm)',
          background: 'var(--pt-subtle)',
          color: 'var(--pt-secondary)',
          fontSize: 11,
          padding: '5px 8px',
        }}
      >
        <ServerCog size={14} style={{ flexShrink: 0 }} />
        <span
          // The Station readiness snapshot id is an internal engineering
          // fingerprint: keep it out of the visible composer (it adds no
          // decision value for the user) but preserve it in the tooltip for
          // support/diagnostics.
          title={
            modelsPending
              ? snapshotSelectionLabel
              : composerReadiness.runtimeSnapshotId
                ? `${providerLabel} / ${modelLabel} · ${composerReadiness.runtimeSnapshotId}`
                : `${providerLabel} / ${modelLabel}`
          }
          style={{
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {snapshotSelectionLabel}
        </span>
        <Tag
          tone={readinessTagTone(readinessDisplayState)}
          style={{ margin: 0 }}
          data-runtime-snapshot-id={composerReadiness.runtimeSnapshotId || undefined}
        >
          {t(`chat.input.runtimeSnapshot.state.${readinessDisplayState}`)}
        </Tag>
      </Flex>
      )}

      {unavailableReason && (
        <PtAlert
          tone="danger"
          variant="inline"
          role="status"
          data-pt-agent-model-unavailable={unavailableReason}
          title={(
            <span data-pt-agent-model-recovery-text>
              {t(`chat.model.unavailable.${unavailableReason}`)}
            </span>
          )}
        />
      )}

      {/* One blocking strip at a time: a model-unavailable problem already
          owns the recovery guidance, so the readiness strip stays silent.
          During cold-start loading the state is "checking" and only the quiet
          row above is shown. */}
      {!readinessCanSend && !readinessPending && !unavailableReason && (
        <Flex
          direction="row"
          align="center"
          gap={6}
          data-pt-agent-readiness-blocking={readinessDisplayState}
          style={{
            color: 'var(--pt-danger)',
            background: 'var(--pt-dangerSubtle)',
            border: '1px solid var(--pt-danger)',
            borderRadius: 'var(--pt-radius-sm)',
            fontSize: 12,
            padding: '6px 8px',
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0 }}>
            {t(`chat.input.runtimeSnapshot.blocked.${readinessReasonKey}`)}
          </span>
          {selectedAgentData ? (
            <IconButton
              actionId="readiness.refresh"
              data-pt-agent-readiness-refresh
              iconId="rotate-cw"
              label={t('chat.input.runtimeSnapshot.refresh')}
              title={t('chat.input.runtimeSnapshot.refresh')}
              execution={capabilityReadinessLoading ? 'pending' : 'idle'}
              density="compact"
              onActivate={() => {
                void refreshCapabilityReadiness(selectedAgentData.id)
                  .catch(() => undefined);
              }}
            />
          ) : null}
        </Flex>
      )}

      {/* The live model-resolution alert above already owns the
          `chat.model.unavailable.*` cause; the send-time echo must not render
          the same message a second time after a rejected send. */}
      {readinessErrorKey
        && !(unavailableReason && readinessErrorKey.startsWith('chat.model.unavailable.')) && (
        <div style={{ color: 'var(--pt-danger)', fontSize: 12 }}>
          {t(readinessErrorKey)}
        </div>
      )}

      {capabilityWarning && (
        <Flex
          direction="row"
          align="center"
          gap={6}
          data-agent-capability-warning={capabilityWarning.kind}
          style={{
            color: 'var(--pt-warning)',
            background: 'var(--pt-warningSubtle)',
            border: '1px solid var(--pt-warning)',
            borderRadius: 'var(--pt-radius-sm)',
            fontSize: 12,
            padding: '6px 8px',
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} />
          <span>{t(capabilityWarning.messageKey)}</span>
        </Flex>
      )}

      <MentionTagBar />

      <div ref={dropTargetRef} style={{ position: 'relative', width: '100%' }} onDrop={handleDrop}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}>
        {showMentionPopup && <MentionPopup onSelect={handleMentionSelect} />}
        <AgentCommandPalette items={commandSuggestions.items} activeIndex={commandSuggestions.activeIndex}
          label={t('chat.input.commands.title')} inspection={commandInspection} onSelect={selectCommand}
          onDismissInspection={dismissCommandInspection} />
        <TextArea
          data-pt-agent-composer-input
          ref={textareaRef}
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          placeholder={customPlaceholder || t('chat.input.placeholder')}
          framing="embedded"
          autoGrow
          minimumRows={2}
          maximumRows={8}
        />
      </div>

      <div className="sc-agent-composer__footer">
        <div className="sc-agent-composer__footer-left">
          <ComposerAddMenu onPickAttachment={handlePickImages} onPickWorkspaceFile={handlePickWorkspaceFile} />
          <WorkspaceSelector
            agentId={selectedAgentData?.id}
            agentVersion={selectedAgentData?.version}
          />
        </div>

        <div className="sc-agent-composer__footer-model">
          <AgentModelPicker models={availableModels} modelId={currentModelId} providerId={currentProviderId}
            inherited={inherited} unavailableReason={unavailableReason ?? null}
            open={modelDropdownOpen} onOpenChange={setModelDropdownOpen} onSelect={setSelectedModel} />
        </div>

        <div className="sc-agent-composer__footer-actions">
          <CurrentTurnDirectionControl hasLocalAttachments={drafts.length > 0} />
          {isStreaming && (Boolean(input.trim()) || readyAttachments.length > 0) && (
            <SendModeToggle mode={sendMode} onModeChange={setSendMode} />
          )}
          <SendControl
            isStreaming={isStreaming}
            disabled={sendDisabled}
            hasDraft={Boolean(input.trim() || readyAttachments.length > 0)}
            mode={sendMode}
            onSend={() => handleSend()}
            onQueue={() => handleSend('TURN_ADMISSION_INTENT_QUEUE_ONLY')}
            onSteer={submitDirection}
            steerDisabled={steerBlocked}
            steerReason={steerReason}
            onStop={stopStreaming}
          />
        </div>
      </div>

      <input
        data-pt-agent-attachment-input
        data-pt-agent-resource-picker
        ref={fileInputRef}
        type="file"
        accept={AGENT_ATTACHMENT_ACCEPT}
        multiple
        style={{ display: 'none' }}
        onChange={handleFilesSelected}
      />
    </section>
  );
}
