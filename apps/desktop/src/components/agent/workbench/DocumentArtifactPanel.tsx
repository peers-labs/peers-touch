import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button as PtButton, LoadingLine, Select, Tag, TextArea, Flex} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { ArtifactDocumentReader } from '../ArtifactDocumentReader';
import { exportOriginalArtifact } from '@peers-touch/client-chat-core/original-artifact';
import { useChatStore } from '../../../store/chat';
import { useTaskArtifactStore, ArtifactStaleBaseError } from '../../../store/taskArtifacts';
import { useSessionStore } from '../../../store/session';
import { artifactVersionExportName } from '../../../services/artifactDocument';
import type {
  ArtifactAcceptance,
  ArtifactCheck,
  ArtifactVersion,
  ArtifactResourceBody,
  LogicalArtifact,
} from '../../../gen/proto/domain/agent/agent_pb';

// Stable selector fallbacks: fresh [] literals make useSyncExternalStore see
// a new snapshot on every render check (React #185 update loop).
const EMPTY_ARTIFACT_LIST: readonly LogicalArtifact[] = [];
const EMPTY_VERSION_LIST: readonly ArtifactVersion[] = [];
const EMPTY_CHECK_LIST: readonly ArtifactCheck[] = [];
const EMPTY_ACCEPTANCE_LIST: readonly ArtifactAcceptance[] = [];
const EMPTY_RESOURCE_LIST: ArtifactResourceBody[] = [];

type CommandEvidence = {
  toolCallId: string;
  command: string;
  exitCode: number;
  outputRaw: string;
};

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function parseToolEnvelope(raw: string | undefined): { command?: string; exitCode?: number } {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as {
      output?: { command?: string; exit_code?: number };
    };
    return {
      command: parsed.output?.command,
      exitCode: typeof parsed.output?.exit_code === 'number'
        ? parsed.output.exit_code
        : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * TW-D3 document artifact work surface: immutable version reader,
 * selection feedback into the task composer, manual revision with
 * optimistic concurrency, structural/human checks and version-scoped
 * acceptance. Every action binds a concrete artifact/version id.
 */
export function DocumentArtifactPanel() {
  const { t } = useTranslation('chat');
  const currentConversation = useChatStore((s) => s.currentSessionKey);
  const setComposerDraft = useChatStore((s) => s.setComposerDraft);

  const openArtifactId = useTaskArtifactStore((s) => s.openArtifactId);
  const closePanel = useTaskArtifactStore((s) => s.closePanel);
  const selectedVersionId = useTaskArtifactStore((s) => s.selectedVersionId);
  const selectVersion = useTaskArtifactStore((s) => s.selectVersion);
  const loadDetail = useTaskArtifactStore((s) => s.loadDetail);
  const saveHumanEdit = useTaskArtifactStore((s) => s.saveHumanEdit);
  const quoteSelectionToComposer = useTaskArtifactStore((s) => s.quoteSelectionToComposer);
  const recordStructuralCheck = useTaskArtifactStore((s) => s.recordStructuralCheck);
  const recordHumanReview = useTaskArtifactStore((s) => s.recordHumanReview);
  const recordCommandCheck = useTaskArtifactStore((s) => s.recordCommandCheck);
  const acceptCurrent = useTaskArtifactStore((s) => s.acceptCurrent);
  const openConversationId = useTaskArtifactStore((s) => s.openConversationId);
  const conversationKey = openConversationId ?? currentConversation;
  const sessions = useChatStore((s) => s.sessions);
  const attachVersionToTopic = useTaskArtifactStore((s) => s.attachVersionToTopic);
  const epoch = useSessionStore((s) => s.sessionEpoch);
  // Prefer the per-session buffer (covers backgrounded conversations);
  // fall back to the live flat message list for the current session.
  const sessionBuffers = useChatStore((s) => s.sessionBuffers);
  const liveMessages = useChatStore((s) => s.messages);
  const currentConversationKey = useChatStore((s) => s.currentSessionKey);
  const conversationMessages = openConversationId
    ? (sessionBuffers[openConversationId]
      ?? (openConversationId === currentConversationKey ? liveMessages : []))
    : [];

  const artifact = useTaskArtifactStore((s) =>
    openArtifactId
      ? (s.artifactsByConversation[s.openConversationId ?? ''] ?? EMPTY_ARTIFACT_LIST).find(
          (item) => item.artifactId === openArtifactId,
        )
      : undefined,
  );
  const versions = useTaskArtifactStore((s) =>
    openArtifactId ? (s.versionsByArtifact[openArtifactId] ?? EMPTY_VERSION_LIST) : EMPTY_VERSION_LIST,
  );
  const body = useTaskArtifactStore((s) =>
    selectedVersionId ? (s.bodyByVersion[selectedVersionId] ?? '') : '',
  );
  const selectedBodyLoaded = useTaskArtifactStore((s) =>
    selectedVersionId
      ? Object.prototype.hasOwnProperty.call(s.bodyByVersion, selectedVersionId)
      : true,
  );
  const resources = useTaskArtifactStore((s) =>
    selectedVersionId ? s.resourcesByVersion[selectedVersionId] ?? EMPTY_RESOURCE_LIST : EMPTY_RESOURCE_LIST,
  );
  const checks = useTaskArtifactStore((s) =>
    openArtifactId ? (s.checksByArtifact[openArtifactId] ?? EMPTY_CHECK_LIST) : EMPTY_CHECK_LIST,
  );
  const acceptances = useTaskArtifactStore((s) =>
    openArtifactId ? (s.acceptancesByArtifact[openArtifactId] ?? EMPTY_ACCEPTANCE_LIST) : EMPTY_ACCEPTANCE_LIST,
  );
  const pendingFeedback = useTaskArtifactStore((s) =>
    openArtifactId ? s.pendingFeedbackByArtifact[openArtifactId] : undefined,
  );

  const previewRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleCurrentVersionId, setStaleCurrentVersionId] = useState<string | null>(null);
  const [selection, setSelection] = useState('');
  const [targetTopic, setTargetTopic] = useState<string | undefined>();
  const [attachedTopic, setAttachedTopic] = useState<string | null>(null);
  const viewKey = `${epoch}:${openConversationId}:${openArtifactId}:${selectedVersionId}`;
  const viewRef = useRef({ key: viewKey, generation: 0 });
  if (viewRef.current.key !== viewKey) {
    viewRef.current = { key: viewKey, generation: viewRef.current.generation + 1 };
  }

  useEffect(() => {
    setEditing(false);
    setDraft('');
    setBusy(false);
    setSelection('');
    setTargetTopic(undefined);
    setAttachedTopic(null);
    setError(null);
    setStaleCurrentVersionId(null);
    return () => { viewRef.current.generation += 1; };
  }, [viewKey]);

  const runAction = useCallback(async (
    action: (current: () => boolean) => Promise<void>,
    onError?: (cause: unknown) => void,
  ) => {
    const generation = viewRef.current.generation;
    const current = () => generation === viewRef.current.generation
      && epoch === useSessionStore.getState().sessionEpoch;
    setBusy(true);
    setError(null);
    try {
      await action(current);
    } catch (cause) {
      if (!current()) return;
      if (onError) onError(cause);
      else setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current()) setBusy(false);
    }
  }, [epoch]);

  // Render-layer convergence independent of any single openPanel async chain:
  // after a renderer reload the panel can mount with detail/body state still
  // missing, so guarantee detail → head selection → body from render state.
  useEffect(() => {
    if (!openArtifactId || versions.length > 0) return;
    void loadDetail(openArtifactId).catch(() => undefined);
  }, [openArtifactId, versions.length, loadDetail]);

  useEffect(() => {
    if (!openArtifactId || selectedVersionId || versions.length === 0) return;
    const head = versions[versions.length - 1];
    if (head) void selectVersion(head.versionId).catch(() => undefined);
  }, [openArtifactId, selectedVersionId, versions, selectVersion]);

  useEffect(() => {
    if (!selectedVersionId || selectedBodyLoaded) return;
    let current = true;
    void selectVersion(selectedVersionId).catch(cause => {
      if (current && epoch === useSessionStore.getState().sessionEpoch) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
    return () => { current = false; };
  }, [selectedVersionId, selectedBodyLoaded, selectVersion, epoch]);

  const commandEvidence = useMemo<CommandEvidence[]>(() => {
    const seen = new Set<string>();
    const evidence: CommandEvidence[] = [];
    for (const message of conversationMessages) {
      for (const toolCall of message.toolCalls ?? []) {
        if (toolCall.name !== 'local_shell_exec' || toolCall.status !== 'success') continue;
        const parsed = parseToolEnvelope(toolCall.result);
        if (!toolCall.id || typeof parsed.exitCode !== 'number' || !parsed.command) continue;
        if (seen.has(toolCall.id)) continue;
        seen.add(toolCall.id);
        evidence.push({
          toolCallId: toolCall.id,
          command: parsed.command,
          exitCode: parsed.exitCode,
          outputRaw: toolCall.result ?? '',
        });
      }
    }
    return evidence;
  }, [conversationMessages]);

  const selectedVersion = useMemo(
    () => versions.find((version) => version.versionId === selectedVersionId),
    [versions, selectedVersionId],
  );
  const isCurrent = Boolean(
    artifact && selectedVersion && artifact.currentVersionId === selectedVersion.versionId,
  );
  const versionChecks = useMemo(
    () => checks.filter((check) => check.versionId === selectedVersionId),
    [checks, selectedVersionId],
  );
  const currentAcceptance = acceptances.find(
    (item) => item.versionId === selectedVersionId && item.current,
  );

  const captureSelection = useCallback(() => {
    const selectedText = window.getSelection?.()?.toString().trim() ?? '';
    setSelection(selectedText);
  }, []);

  const handleQuoteSelection = useCallback(async () => {
    if (!openArtifactId || !selectedVersionId) return;
    // Prefer the user's live selection; fall back to the full rendered
    // body so revision feedback is still startable without a selection
    // (the quoted anchor is inserted into the composer and editable).
    const anchor = selection.trim() || body.trim().slice(0, 2_000);
    if (!anchor) return;
    await runAction(async () => {
      await quoteSelectionToComposer({
        conversationId: conversationKey,
        artifactId: openArtifactId,
        baseVersionId: selectedVersionId,
        anchorText: anchor,
        kind: 'selection',
        composerSeed: (text) => setComposerDraft(conversationKey, text),
      });
    });
  }, [
    openArtifactId,
    selectedVersionId,
    selection,
    body,
    quoteSelectionToComposer,
    conversationKey,
    setComposerDraft,
    runAction,
  ]);

  const handleViewLatest = useCallback(async () => {
    if (!staleCurrentVersionId) return;
    await selectVersion(staleCurrentVersionId);
    setStaleCurrentVersionId(null);
    setError(null);
  }, [staleCurrentVersionId, selectVersion]);

  const handleSaveEdit = useCallback(async () => {
    if (!openArtifactId || !selectedVersionId || !draft.trim()) return;
    setStaleCurrentVersionId(null);
    await runAction(async (current) => {
      const response = await saveHumanEdit({
        conversationId: conversationKey,
        artifactId: openArtifactId,
        expectedBaseVersionId: selectedVersionId,
        body: draft,
      });
      if (!current()) return;
      setEditing(false);
      await selectVersion(response.version!.versionId);
    }, (cause) => {
      if (cause instanceof ArtifactStaleBaseError) {
        // Keep the editor and the user's draft open; the store has re-read
        // the winning current version. Surface it and offer to view latest.
        setStaleCurrentVersionId(cause.currentVersionId);
        setError(
          t('chat.artifact.edit.conflictStale', {
            version: cause.currentVersionId.slice(0, 8),
          }),
        );
      } else {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    });
  }, [openArtifactId, selectedVersionId, draft, conversationKey, saveHumanEdit, selectVersion, t, runAction]);

  const handleStructuralCheck = useCallback(async () => {
    if (!openArtifactId || !selectedVersionId) return;
    await runAction(async () => {
      await recordStructuralCheck(openArtifactId, selectedVersionId, body);
    });
  }, [openArtifactId, selectedVersionId, body, recordStructuralCheck, runAction]);

  const handleHumanReview = useCallback(
    async (passed: boolean) => {
      if (!openArtifactId || !selectedVersionId) return;
      await runAction(async () => {
        await recordHumanReview(openArtifactId, selectedVersionId, passed);
      });
    },
    [openArtifactId, selectedVersionId, recordHumanReview, runAction],
  );

  const handleCommandCheck = useCallback(
    async (evidence: CommandEvidence, passed: boolean) => {
      if (!openArtifactId || !selectedVersionId) return;
      await runAction(async (current) => {
        const outputSha256 = await sha256Hex(evidence.outputRaw);
        if (!current()) return;
        await recordCommandCheck(openArtifactId, selectedVersionId, {
          sourceToolCallId: evidence.toolCallId,
          passed,
          exitCode: evidence.exitCode,
          outputSha256,
          command: evidence.command,
        });
      });
    },
    [openArtifactId, selectedVersionId, recordCommandCheck, runAction],
  );

  const handleAccept = useCallback(async () => {
    if (!openArtifactId || !selectedVersionId) return;
    await runAction(async () => {
      await acceptCurrent(openArtifactId, selectedVersionId);
    });
  }, [openArtifactId, selectedVersionId, acceptCurrent, runAction]);

  const handleExport = useCallback(async () => {
    if (!selectedVersion || !selectedBodyLoaded) return;
    await runAction(async current => {
      const blob = await exportOriginalArtifact(new TextEncoder().encode(body), selectedVersion.size,
        selectedVersion.sha256, selectedVersion.contentType, selectedVersion.resourceBundle, resources);
      if (!current()) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = artifactVersionExportName(
        artifact?.name ?? 'artifact', selectedVersion.seq, selectedVersion.contentType,
      ) + (selectedVersion.resourceBundle ? '.zip' : '');
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    });
  }, [artifact, selectedVersion, selectedBodyLoaded, body, resources, runAction]);

  const handleAttachVersion = async () => {
    if (!selectedVersionId || !targetTopic) return;
    const originalVersion = selectedVersionId;
    await runAction(async (current) => {
      await attachVersionToTopic(originalVersion, targetTopic);
      if (current()) {
        setAttachedTopic(sessions.find((session) => session.key === targetTopic)?.title ?? targetTopic);
      }
    });
  };

  if (!openArtifactId || !artifact) return null;

  return (
    <Flex
      data-pt-artifact-panel
      data-pt-artifact-id={artifact.artifactId}
      data-pt-artifact-version={selectedVersionId ?? undefined}
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        zIndex: 1200,
        boxShadow: 'var(--pt-shadow-float)',
        borderLeft: '1px solid var(--pt-border)',
        background: 'var(--pt-surface)',
        width: 460,
        minWidth: 360,
        maxWidth: '60vw',
        padding: 16,
        overflowY: 'auto',
        gap: 12,
      }}
    >
      <Flex direction="row" align="center" gap={8}>
        <strong data-pt-artifact-name style={{ flex: 1, fontSize: 14 }}>
          {artifact.name}
        </strong>
        <Select
          data-pt-artifact-version-select
          density="compact"
          style={{ width: 120 }}
          value={selectedVersionId ?? undefined}
          onValueChange={(value) => {
            if (typeof value === 'string') void selectVersion(value).catch(() => undefined);
          }}
          options={versions.map((version) => ({
            value: version.versionId,
            label: <span data-pt-artifact-version-option={version.versionId}>v{version.seq}</span>,
          }))}
        />
        <PtButton
          actionId="artifact.export"
          density="compact"
          execution={busy ? 'pending' : 'idle'}
          availability={!selectedBodyLoaded || !selectedVersion
            ? { kind: 'disabled', reason: t('chat.notebook.loading') }
            : undefined}
          data-pt-artifact-export
          onActivate={() => void handleExport()}
        >
          {t('chat.artifact.export')}
        </PtButton>
        <PtButton
          actionId="artifact.close"
          density="compact"
          data-pt-artifact-close
          onActivate={closePanel}
        >
          {t('chat.artifact.close')}
        </PtButton>
      </Flex>

      {selectedVersion && !isCurrent && (
        <Tag tone="neutral" data-pt-artifact-historical>
          {t('chat.artifact.historicalVersion')}
        </Tag>
      )}
      {currentAcceptance && (
        <Tag tone="success" data-pt-artifact-accepted>
          {t('chat.artifact.acceptedVersion')}
        </Tag>
      )}
      {pendingFeedback && (
        <Tag tone="warning" data-pt-artifact-feedback-pending>
          {t('chat.artifact.feedbackPending')}
        </Tag>
      )}

      {editing ? (
        <Flex gap={8}>
          {staleCurrentVersionId ? (
            <Flex
              direction="row"
              gap={8}
              align="center"
              justify="space-between"
              data-pt-artifact-stale-banner
              style={{
                border: '1px solid var(--pt-warning)',
                background: 'var(--pt-warningSubtle)',
                borderRadius: 'var(--pt-radius-sm)',
                padding: 8,
              }}
            >
              <span style={{ fontSize: 12 }}>{error}</span>
              <PtButton
                actionId="artifact.view-latest"
                density="compact"
                data-pt-artifact-view-latest
                onActivate={handleViewLatest}
              >
                {t('chat.artifact.edit.viewLatest')}
              </PtButton>
            </Flex>
          ) : null}
          <TextArea
            data-pt-artifact-editor
            aria-label={t('chat.artifact.edit.save')}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={12}
          />
          <Flex direction="row" gap={8} justify="flex-end">
            <PtButton actionId="artifact.edit.cancel" density="compact" emphasis="secondary"
              onActivate={() => setEditing(false)}>
              {t('chat.artifact.edit.cancel')}
            </PtButton>
            <PtButton actionId="artifact.edit.save" density="compact" emphasis="primary"
              execution={busy ? 'pending' : 'idle'}
              onActivate={handleSaveEdit}
              data-pt-artifact-edit-save
            >
              {t('chat.artifact.edit.save')}
            </PtButton>
          </Flex>
        </Flex>
      ) : (
        <div
          ref={previewRef}
          data-pt-artifact-body
          onMouseUp={captureSelection}
          style={{
            border: '1px solid var(--pt-border)',
            borderRadius: 'var(--pt-radius-sm)',
            padding: 12,
            minHeight: 160,
            fontSize: 14,
          }}
        >
          {selectedBodyLoaded && selectedVersion ? <ArtifactDocumentReader
            key={viewKey} body={body} name={artifact.name} contentType={selectedVersion?.contentType}
            bundle={selectedVersion?.resourceBundle} resources={resources}
          /> : error && selectedVersionId ? <PtButton
            actionId="artifact.retry"
            density="compact"
            execution={busy ? 'pending' : 'idle'}
            onActivate={() => void runAction(async () => { await selectVersion(selectedVersionId); })}
          >
            {t('chat.message.action.retry')}</PtButton> : <LoadingLine label={t('chat.notebook.loading')} />}
        </div>
      )}

      <Flex direction="row" gap={8} wrap="wrap">
        {!editing && (
          <>
            <PtButton
              actionId="artifact.quote-selection"
              density="compact"
              execution={busy ? 'pending' : 'idle'}
              data-pt-artifact-quote-selection
              onActivate={() => void handleQuoteSelection()}
            >
              {t('chat.artifact.quoteSelection')}
            </PtButton>
            <PtButton
              actionId="artifact.edit-start"
              density="compact"
              execution={busy ? 'pending' : 'idle'}
              availability={!isCurrent
                ? { kind: 'disabled', reason: t('chat.artifact.historicalVersion') }
                : undefined}
              data-pt-artifact-edit-start
              onActivate={() => {
                setDraft(body);
                setEditing(true);
              }}
            >
              {t('chat.artifact.edit')}
            </PtButton>
          </>
        )}
      </Flex>

      {error && (
        <div data-pt-artifact-error style={{ color: 'var(--pt-danger)', fontSize: 12 }}>
          {error}
        </div>
      )}

      <Flex gap={8}>
        <Select
          aria-label={t('chat.artifact.attachTopic')}
          data-pt-artifact-target-topic
          placeholder={t('chat.artifact.attachTopic')}
          density="compact"
          value={targetTopic}
          onValueChange={(value) => {
            if (typeof value === 'string' || value === undefined) {
              setTargetTopic(value);
              setAttachedTopic(null);
            }
          }}
          options={sessions.filter((session) => session.key !== conversationKey && !session.key.startsWith('draft:')).map((session) => ({
            value: session.key, label: <span data-pt-artifact-topic-option={session.key}>{session.title}</span>,
          }))}
        />
        <PtButton
          actionId="artifact.attach-version"
          density="compact"
          execution={busy ? 'pending' : 'idle'}
          availability={!targetTopic || !selectedBodyLoaded
            ? {
                kind: 'disabled',
                reason: !targetTopic
                  ? t('chat.artifact.attachTopic')
                  : t('chat.notebook.loading'),
              }
            : undefined}
          data-pt-artifact-attach-version
          onActivate={() => void handleAttachVersion()}
        >
          {t('chat.artifact.attachVersion')}
        </PtButton>
        {attachedTopic && <span data-pt-artifact-attached-topic>{t('chat.artifact.attachedTopic', { topic: attachedTopic })}</span>}
      </Flex>

      {/* Review area: checks are distinct facts; acceptance binds a version. */}
      <Flex
        gap={8}
        style={{
          borderTop: '1px solid var(--pt-border)',
          paddingTop: 12,
        }}
        data-pt-artifact-review
      >
        <strong style={{ fontSize: 13 }}>{t('chat.artifact.review')}</strong>
        <Flex direction="row" gap={8} wrap="wrap">
          <PtButton
            actionId="artifact.check.structural"
            density="compact"
            execution={busy ? 'pending' : 'idle'}
            data-pt-artifact-check-structural
            onActivate={() => void handleStructuralCheck()}
          >
            {t('chat.artifact.check.structural')}
          </PtButton>
          <PtButton
            actionId="artifact.check.human-pass"
            density="compact"
            execution={busy ? 'pending' : 'idle'}
            data-pt-artifact-check-human-pass
            onActivate={() => void handleHumanReview(true)}
          >
            {t('chat.artifact.check.humanPass')}
          </PtButton>
          <PtButton
            actionId="artifact.check.human-fail"
            density="compact"
            tone="danger"
            execution={busy ? 'pending' : 'idle'}
            data-pt-artifact-check-human-fail
            onActivate={() => void handleHumanReview(false)}
          >
            {t('chat.artifact.check.humanFail')}
          </PtButton>
          <PtButton
            actionId="artifact.accept"
            density="compact"
            emphasis="primary"
            execution={busy ? 'pending' : 'idle'}
            availability={!isCurrent || Boolean(currentAcceptance)
              ? {
                  kind: 'disabled',
                  reason: currentAcceptance
                    ? t('chat.artifact.acceptedVersion')
                    : t('chat.artifact.historicalVersion'),
                }
              : undefined}
            data-pt-artifact-accept
            onActivate={() => void handleAccept()}
          >
            {t('chat.artifact.accept')}
          </PtButton>
        </Flex>
        {commandEvidence.length > 0 && (
          <Flex gap={4} data-pt-command-check-candidates>
            <span style={{ fontSize: 12, color: 'var(--pt-secondary)' }}>
              {t('chat.artifact.check.commandEvidence')}
            </span>
            {commandEvidence.map((evidence) => (
              <Flex
                key={evidence.toolCallId}
                direction="row"
                align="center"
                gap={8}
                wrap="wrap"
                data-pt-command-check-item={evidence.toolCallId}
              >
                <code style={{ fontSize: 11 }}>{evidence.command}</code>
                <Tag
                  tone={evidence.exitCode === 0 ? 'success' : 'danger'}
                  style={{ margin: 0, fontSize: 11 }}
                  data-pt-command-exit={evidence.exitCode}
                >
                  {t('chat.message.toolCall.workspace.exit', { code: evidence.exitCode })}
                </Tag>
                <PtButton
                  actionId={`artifact.command.pass.${evidence.toolCallId}`}
                  density="compact"
                  execution={busy ? 'pending' : 'idle'}
                  availability={evidence.exitCode !== 0
                    ? { kind: 'disabled', reason: t('chat.message.toolCall.workspace.exit', { code: evidence.exitCode }) }
                    : undefined}
                  data-pt-command-check-pass={evidence.toolCallId}
                  onActivate={() => void handleCommandCheck(evidence, true)}
                >
                  {t('chat.artifact.check.commandPass')}
                </PtButton>
                <PtButton
                  actionId={`artifact.command.fail.${evidence.toolCallId}`}
                  density="compact"
                  tone="danger"
                  execution={busy ? 'pending' : 'idle'}
                  availability={evidence.exitCode === 0
                    ? { kind: 'disabled', reason: t('chat.message.toolCall.workspace.exit', { code: evidence.exitCode }) }
                    : undefined}
                  data-pt-command-check-fail={evidence.toolCallId}
                  onActivate={() => void handleCommandCheck(evidence, false)}
                >
                  {t('chat.artifact.check.commandFail')}
                </PtButton>
              </Flex>
            ))}
          </Flex>
        )}
        <Flex gap={4} data-pt-artifact-check-list>
          {versionChecks.map((check) => {
            const typeLabel = check.checkType === 1
              ? t('chat.artifact.check.structural')
              : check.checkType === 2
                ? t('chat.artifact.check.humanReview')
                : t('chat.artifact.check.command');
            return (
              <Tag
                key={check.checkId}
                data-pt-artifact-check={check.checkId}
                data-pt-artifact-check-type={check.checkType}
                data-pt-artifact-check-result={
                  check.result === 1 ? 'passed' : check.result === 2 ? 'failed' : 'unknown'
                }
                tone={check.result === 1 ? 'success' : 'danger'}
                style={{ margin: 0 }}
              >
                {typeLabel}
                {check.checkType === 3 && check.command ? ` · ${check.command} (${check.commandExitCode})` : ''}
                : {check.result === 1 ? t('chat.artifact.check.passed') : t('chat.artifact.check.failed')}
              </Tag>
            );
          })}
        </Flex>
      </Flex>
    </Flex>
  );
}
