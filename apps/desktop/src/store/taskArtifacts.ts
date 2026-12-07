import { create } from '@bufbuild/protobuf';
import { verifyOriginalArtifact } from '@peers-touch/client-chat-core';
import {
  ArtifactFeedbackKind,
  ClaimArtifactVersionResponseSchema,
  type AcceptArtifactVersionResponse,
  type ArtifactAcceptance,
  type ArtifactCheck,
  type ArtifactFeedback,
  type ArtifactVersion,
  type ArtifactResourceBody,
  type ClaimArtifactVersionResponse,
  type GetArtifactVersionBodyResponse,
  type ListArtifactAcceptancesResponse,
  type ListArtifactChecksResponse,
  type ListArtifactFeedbackResponse,
  type ListArtifactVersionsResponse,
  type ListTaskArtifactsResponse,
  type LogicalArtifact,
  type RecordArtifactCheckResponse,
  type SubmitArtifactFeedbackResponse,
} from '../gen/proto/domain/agent/agent_pb';
import { api } from '../services/desktop_api';
import { uploadAgentAttachmentFile } from '../services/agentAttachments';
import { isArtifactDocument } from '../services/artifactDocument';
import { log } from '../utils/logger';
import { createDesktopStore } from './createDesktopStore';
import { useSessionStore } from './session';
import { useChatStore } from './chat';
import { artifactScope, type ChatFileArtifact } from './chatArtifacts';

export interface PendingFeedbackRef {
  feedbackId: string;
  baseVersionId: string;
  anchorText: string;
  kind: 'selection' | 'comment';
}

// Raised when a human edit loses optimistic concurrency: another revision
// advanced the artifact after the editor loaded its base. The store has
// already re-read the current version; the UI must keep the user's draft and
// surface the newer version rather than showing a generic save failure.
export class ArtifactStaleBaseError extends Error {
  readonly artifactId: string;
  readonly currentVersionId: string;

  constructor(artifactId: string, currentVersionId: string) {
    super(`artifact base version is stale; current_version_id=${currentVersionId}`);
    this.name = 'ArtifactStaleBaseError';
    this.artifactId = artifactId;
    this.currentVersionId = currentVersionId;
  }
}

// Station reports this with HTTP 409 / code CONFLICT and embeds the winning
// current version id in the message. Matching both keeps detection robust to
// transport layers that only propagate the message string.
const STALE_BASE_PATTERN = /current_version_id=([A-Za-z0-9_-]+)/;

export function isArtifactStaleBaseError(
  error: unknown,
): error is { code?: string; message: string } {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: string }).code;
  return code === 'CONFLICT' || STALE_BASE_PATTERN.test(error.message);
}

export function currentVersionIdFromError(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const match = error.message.match(STALE_BASE_PATTERN);
  return match?.[1] ?? null;
}

interface TaskArtifactsState {
  artifactsByConversation: Record<string, LogicalArtifact[]>;
  claimedMessageIdsByConversation: Record<string, string[]>;
  versionsByArtifact: Record<string, ArtifactVersion[]>;
  bodyByVersion: Record<string, string>;
  resourcesByVersion: Record<string, ArtifactResourceBody[]>;
  feedbackByArtifact: Record<string, ArtifactFeedback[]>;
  checksByArtifact: Record<string, ArtifactCheck[]>;
  acceptancesByArtifact: Record<string, ArtifactAcceptance[]>;
  openArtifactId: string | null;
  openConversationId: string | null;
  selectedVersionId: string | null;
  pendingFeedbackByArtifact: Record<string, PendingFeedbackRef>;
  loading: boolean;
  error: string | null;

  openPanel: (conversationId: string, artifactId: string, versionId?: string) => Promise<void>;
  closePanel: () => void;
  selectVersion: (versionId: string) => Promise<void>;
  loadArtifacts: (conversationId: string) => Promise<LogicalArtifact[]>;
  claimedMessageIds: (conversationId: string) => Promise<Set<string>>;
  loadDetail: (artifactId: string) => Promise<void>;
  claimFromMessage: (input: {
    conversationId: string;
    turnId: string;
    messageId: string;
    name?: string;
    artifactId?: string;
    expectedBaseVersionId?: string;
    // Object refs of the material admitted into the producing turn. The
    // version records which materials it actually adopted; a name alone is
    // not adoption.
    adoptedAttachmentRefs?: string[];
  }) => Promise<ClaimArtifactVersionResponse>;
  claimFromFile: (input: {
    source: ChatFileArtifact;
    artifactId?: string;
    expectedBaseVersionId?: string;
  }) => Promise<ClaimArtifactVersionResponse>;
  attachVersionToTopic: (versionId: string, conversationId: string) => Promise<void>;
  saveHumanEdit: (input: {
    conversationId: string;
    artifactId: string;
    expectedBaseVersionId: string;
    body: string;
  }) => Promise<ClaimArtifactVersionResponse>;
  quoteSelectionToComposer: (input: {
    conversationId: string;
    artifactId: string;
    baseVersionId: string;
    anchorText: string;
    kind: 'selection' | 'comment';
    composerSeed: (text: string) => void;
  }) => Promise<void>;
  recordStructuralCheck: (artifactId: string, versionId: string, body: string) => Promise<ArtifactCheck>;
  recordHumanReview: (artifactId: string, versionId: string, passed: boolean) => Promise<ArtifactCheck>;
  recordCommandCheck: (
    artifactId: string,
    versionId: string,
    evidence: {
      sourceToolCallId: string;
      passed: boolean;
      exitCode: number;
      outputSha256: string;
      command: string;
      detail?: string;
    },
  ) => Promise<ArtifactCheck>;
  acceptCurrent: (artifactId: string, versionId: string) => Promise<AcceptArtifactVersionResponse>;
  reset: () => void;
}

function tempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Coalesces concurrent detail/body fetches (openPanel sequencing and the
// panel's render guarantee can otherwise issue duplicate RPCs).
const detailRequests = new Map<string, Promise<void>>();
const bodyRequests = new Map<string, Promise<void>>();
const detailRevisions = new Map<string, number>();
const listRevisions = new Map<string, number>();
let requestGeneration = 0;
let panelGeneration = 0;

function invalidateArtifactDetail(artifactId: string) {
  detailRevisions.set(artifactId, (detailRevisions.get(artifactId) ?? 0) + 1);
  detailRequests.delete(artifactId);
}

function captureArtifactSession() {
  const generation = requestGeneration;
  const epoch = useSessionStore.getState().sessionEpoch;
  const current = () => generation === requestGeneration
    && epoch === useSessionStore.getState().sessionEpoch;
  return {
    current,
    assert: () => {
      if (!current()) throw new Error('artifact request belongs to a retired session');
    },
  };
}

async function fileClaimKey(source: ChatFileArtifact, artifactId?: string, base?: string, feedbackId?: string) {
  const identity = JSON.stringify([source.conversationId, source.id, source.sha256, artifactId ?? '', base ?? '', feedbackId ?? '']);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return `file-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function fetchVersionBody(versionId: string): Promise<void> {
  const existing = bodyRequests.get(versionId);
  if (existing) return existing;
  const scope = captureArtifactSession();
  const request = api
    .getTaskArtifactVersionBody(versionId)
    .then(async (response: GetArtifactVersionBodyResponse) => {
      scope.assert();
      if (!response.version || response.version.versionId !== versionId) {
        throw new Error('the selected original version is unavailable');
      }
      await verifyOriginalArtifact(new TextEncoder().encode(response.body), response.version.size,
        response.version.sha256, response.version.resourceBundle, response.resources);
      scope.assert();
      useTaskArtifactStore.setState((state) => ({
        bodyByVersion: { ...state.bodyByVersion, [versionId]: response.body },
        resourcesByVersion: { ...state.resourcesByVersion, [versionId]: response.resources },
      }));
    })
    .finally(() => {
      if (bodyRequests.get(versionId) === request) bodyRequests.delete(versionId);
    });
  bodyRequests.set(versionId, request);
  return request;
}

// Structural validation for D3 document versions: non-empty markdown with at
// least one non-whitespace line. Command/E2E checks join in TW-D4.
function structuralCheckResult(body: string): { passed: boolean; detail: string } {
  const trimmed = body.trim();
  if (!trimmed) return { passed: false, detail: 'empty document' };
  const lines = trimmed.split('\n').filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { passed: false, detail: 'no content lines' };
  return { passed: true, detail: `structure ok: ${lines.length} content line(s)` };
}

export const useTaskArtifactStore = createDesktopStore<TaskArtifactsState>(
  'taskArtifacts',
  (set, get) => ({
    artifactsByConversation: {},
    claimedMessageIdsByConversation: {},
    versionsByArtifact: {},
    bodyByVersion: {},
    resourcesByVersion: {},
    feedbackByArtifact: {},
    checksByArtifact: {},
    acceptancesByArtifact: {},
    openArtifactId: null,
    openConversationId: null,
    selectedVersionId: null,
    pendingFeedbackByArtifact: {},
    loading: false,
    error: null,

    openPanel: async (conversationId, artifactId, versionId) => {
      const scope = captureArtifactSession();
      const generation = ++panelGeneration;
      set({
        openConversationId: conversationId,
        openArtifactId: artifactId,
        selectedVersionId: versionId ?? null,
        error: null,
      });
      await get().loadDetail(artifactId);
      scope.assert();
      if (generation !== panelGeneration) return;
      if (!versionId) {
        const versions = get().versionsByArtifact[artifactId] ?? [];
        const head = versions[versions.length - 1];
        if (head) await get().selectVersion(head.versionId);
      } else {
        await get().selectVersion(versionId);
      }
    },

    closePanel: () => {
      panelGeneration += 1;
      set({
        openArtifactId: null,
        openConversationId: null,
        selectedVersionId: null,
      });
    },

    selectVersion: async (versionId) => {
      set({ selectedVersionId: versionId });
      if (get().bodyByVersion[versionId] !== undefined) return;
      await fetchVersionBody(versionId);
    },

    loadArtifacts: async (conversationId) => {
      const scope = captureArtifactSession();
      const revision = (listRevisions.get(conversationId) ?? 0) + 1;
      listRevisions.set(conversationId, revision);
      const response: ListTaskArtifactsResponse = await api.listTaskArtifacts(conversationId);
      scope.assert();
      if (revision !== listRevisions.get(conversationId)) return response.artifacts;
      set((state) => ({
        artifactsByConversation: {
          ...state.artifactsByConversation,
          [conversationId]: response.artifacts,
        },
      }));
      return response.artifacts;
    },

    claimedMessageIds: async (conversationId) => {
      const scope = captureArtifactSession();
      const artifacts = await get().loadArtifacts(conversationId);
      scope.assert();
      const perArtifact = await Promise.all(
        artifacts.map(async (artifact) => {
          const response: ListArtifactVersionsResponse =
            await api.listTaskArtifactVersions(artifact.artifactId);
          scope.assert();
          set((state) => ({
            versionsByArtifact: {
              ...state.versionsByArtifact,
              [artifact.artifactId]: response.versions,
            },
          }));
          return response.versions
            .map((version) => version.sourceMessageId)
            .filter((id) => Boolean(id));
        }),
      );
      scope.assert();
      const ids = new Set(perArtifact.flat());
      set((state) => ({
        claimedMessageIdsByConversation: {
          ...state.claimedMessageIdsByConversation,
          [conversationId]: Array.from(ids),
        },
      }));
      return ids;
    },

    loadDetail: async (artifactId) => {
      const inFlight = detailRequests.get(artifactId);
      if (inFlight) return inFlight;
      const scope = captureArtifactSession();
      const revision = detailRevisions.get(artifactId) ?? 0;
      const request = (async () => {
      set({ loading: true, error: null });
      try {
        const [versions, feedback, checks, acceptances] = await Promise.all([
          api.listTaskArtifactVersions(artifactId) as Promise<ListArtifactVersionsResponse>,
          api.listTaskArtifactFeedback(artifactId) as Promise<ListArtifactFeedbackResponse>,
          api.listTaskArtifactChecks(artifactId) as Promise<ListArtifactChecksResponse>,
          api.listTaskArtifactAcceptances(artifactId) as Promise<ListArtifactAcceptancesResponse>,
        ]);
        scope.assert();
        if (revision !== (detailRevisions.get(artifactId) ?? 0)) return;
        set((state) => {
          // Station lists feedback in creation order. Recover the latest
          // unresolved intent with its original base, even if that base is
          // now stale; silently rebasing would lose the user's feedback.
          const unresolved = feedback.feedback.filter((item) => !item.resultingVersionId);
          const pending = unresolved[unresolved.length - 1];
          const pendingFeedback = { ...state.pendingFeedbackByArtifact };
          if (pending) {
            pendingFeedback[artifactId] = {
              feedbackId: pending.feedbackId,
              baseVersionId: pending.baseVersionId,
              anchorText: pending.anchorText,
              kind: pending.kind === ArtifactFeedbackKind.SELECTION ? 'selection' : 'comment',
            };
          } else {
            delete pendingFeedback[artifactId];
          }
          return {
          loading: false,
          pendingFeedbackByArtifact: pendingFeedback,
          versionsByArtifact: { ...state.versionsByArtifact, [artifactId]: versions.versions },
          feedbackByArtifact: { ...state.feedbackByArtifact, [artifactId]: feedback.feedback },
          checksByArtifact: { ...state.checksByArtifact, [artifactId]: checks.checks },
          acceptancesByArtifact: {
            ...state.acceptancesByArtifact,
            [artifactId]: acceptances.acceptances,
          },
          };
        });
        // Guarantee a body for the selected version or the head. Doing the
        // fetch here (instead of relying on openPanel sequencing) means the
        // panel can never render open without its bytes during bootstrap.
        const wantedId = (get().openArtifactId === artifactId ? get().selectedVersionId : null)
          ?? versions.versions[versions.versions.length - 1]?.versionId;
        if (wantedId && get().bodyByVersion[wantedId] === undefined) {
          await fetchVersionBody(wantedId);
        }
      } catch (error) {
        if (!scope.current()) throw error;
        if (revision !== (detailRevisions.get(artifactId) ?? 0)) return;
        const message = error instanceof Error ? error.message : String(error);
        log.warn('taskArtifacts', 'loadDetail failed', { artifactId, error: message });
        set({ loading: false, error: message });
        throw error;
      }
      })();
      const guarded = request.finally(() => {
        if (detailRequests.get(artifactId) === guarded) detailRequests.delete(artifactId);
      });
      detailRequests.set(artifactId, guarded);
      return guarded;
    },

    claimFromMessage: async ({
      conversationId,
      turnId,
      messageId,
      name,
      artifactId,
      expectedBaseVersionId,
      adoptedAttachmentRefs,
    }) => {
      const scope = captureArtifactSession();
      const pending = artifactId
        ? get().pendingFeedbackByArtifact[artifactId]
        : undefined;
      const response: ClaimArtifactVersionResponse = await api.claimTaskArtifactVersion({
        conversationId,
        artifactId,
        name,
        expectedBaseVersionId: pending?.baseVersionId ?? expectedBaseVersionId,
        origin: pending
          ? 'ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION'
          : 'ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT',
        sourceTurnId: turnId,
        sourceMessageId: messageId,
        feedbackId: pending?.feedbackId,
        adoptedAttachmentRefs,
        clientIdempotencyKey: tempId(),
      });
      scope.assert();
      invalidateArtifactDetail(response.artifact!.artifactId);
      if (pending && artifactId && response.version?.feedbackId === pending.feedbackId) {
        set((state) => {
          const next = { ...state.pendingFeedbackByArtifact };
          if (next[artifactId]?.feedbackId === pending.feedbackId) delete next[artifactId];
          return { pendingFeedbackByArtifact: next };
        });
      }
      await Promise.all([
        get().loadArtifacts(conversationId),
        get().loadDetail(response.artifact!.artifactId),
      ]);
      return response;
    },

    claimFromFile: async ({ source, artifactId, expectedBaseVersionId }) => {
      const scope = captureArtifactSession();
      if (!source.conversationId || !isArtifactDocument(source.name) || !source.id || source.kind === 'image') {
        throw new Error('the original supported document source Topic is unavailable');
      }
      // Reopening the same original file opens its actual version. Do not
      // infer ownership from its display name or manufacture a fresh command.
      const artifacts = await get().loadArtifacts(source.conversationId);
      scope.assert();
      for (const artifact of artifacts) {
        const versions = await api.listTaskArtifactVersions(artifact.artifactId);
        scope.assert();
        const original = versions.versions.find((version) => version.sourceTurnArtifactId === source.id);
        if (original) {
          if (artifactId && artifactId !== artifact.artifactId) {
            throw new Error('the original file already supplies another artifact version');
          }
          await get().loadDetail(artifact.artifactId);
          scope.assert();
          return create(ClaimArtifactVersionResponseSchema, { artifact, version: original });
        }
      }
      if (artifactId) {
        await get().loadDetail(artifactId);
        scope.assert();
      }
      const pending = artifactId ? get().pendingFeedbackByArtifact[artifactId] : undefined;
      const base = pending?.baseVersionId ?? expectedBaseVersionId;
      const key = await fileClaimKey(source, artifactId, base, pending?.feedbackId);
      scope.assert();
      if (!source.stationObjectRef) {
        await api.uploadAgentTurnArtifact(source.id, artifactScope(source, source.conversationId));
        scope.assert();
      }
      const response = await api.claimTaskArtifactVersion({
        conversationId: source.conversationId,
        artifactId, expectedBaseVersionId: base,
        origin: pending ? 'ARTIFACT_VERSION_ORIGIN_FEEDBACK_REVISION' : 'ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT',
        sourceTurnArtifactId: source.id,
        feedbackId: pending?.feedbackId,
        clientIdempotencyKey: key,
      });
      scope.assert();
      invalidateArtifactDetail(response.artifact!.artifactId);
      if (pending && artifactId && response.version?.feedbackId === pending.feedbackId) {
        set((state) => {
          const next = { ...state.pendingFeedbackByArtifact };
          if (next[artifactId]?.feedbackId === pending.feedbackId) delete next[artifactId];
          return { pendingFeedbackByArtifact: next };
        });
      }
      await Promise.all([get().loadArtifacts(source.conversationId), get().loadDetail(response.artifact!.artifactId)]);
      scope.assert();
      return response;
    },

    attachVersionToTopic: async (versionId, conversationId) => {
      const scope = captureArtifactSession();
      const { version, body } = await api.getTaskArtifactVersionBody(versionId);
      scope.assert();
      if (!version || version.versionId !== versionId) throw new Error('the selected original version is unavailable');
      const bytes = new TextEncoder().encode(body);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      scope.assert();
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (hash !== version.sha256 || BigInt(bytes.byteLength) !== version.size) {
        throw new Error('the selected version bytes do not match their original hash');
      }
      const sourceArtifact = Object.values(get().artifactsByConversation)
        .flat().find((artifact) => artifact.artifactId === version.artifactId);
      const sourceName = sourceArtifact?.name ?? version.artifactId;
      const attachment = await uploadAgentAttachmentFile(
        { conversationId, assertCurrent: scope.assert },
        // The existing attachment contract consumes plain UTF-8 text. OSS
        // derives its stored MIME from the extension, so the exported name
        // must agree with that contract while the original bytes stay exact.
        new File([bytes], `${sourceName}-v${version.seq}-${version.versionId}.txt`, { type: 'text/plain' }),
        {
          workspace_relative_path: '', source_sha256: version.sha256,
          side: 'AGENT_ATTACHMENT_SOURCE_SIDE_UNSPECIFIED', source_revision: '',
          start_line: 0, end_line: 0, logical_artifact_version_id: version.versionId,
        },
      );
      scope.assert();
      const chat = useChatStore.getState();
      chat.setComposerAttachments(conversationId, [...(chat.composerAttachments[conversationId] ?? []), attachment]);
    },

    saveHumanEdit: async ({ conversationId, artifactId, expectedBaseVersionId, body }) => {
      const scope = captureArtifactSession();
      try {
        const response: ClaimArtifactVersionResponse = await api.claimTaskArtifactVersion({
          conversationId,
          artifactId,
          expectedBaseVersionId,
          origin: 'ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT',
          body,
          clientIdempotencyKey: tempId(),
        });
        scope.assert();
        invalidateArtifactDetail(artifactId);
        await Promise.all([
          get().loadArtifacts(conversationId),
          get().loadDetail(artifactId),
        ]);
        return response;
      } catch (error) {
        if (!scope.current()) throw error;
        // Optimistic concurrency loss: another revision is current. Re-read
        // the artifact + current version body so the UI shows the winning
        // state, then surface a typed conflict WITHOUT fabricating a version
        // or dropping the user's in-progress draft.
        if (isArtifactStaleBaseError(error)) {
          let currentVersionId = currentVersionIdFromError(error) ?? '';
          try {
            await Promise.all([
              get().loadArtifacts(conversationId),
              get().loadDetail(artifactId),
            ]);
            const latest = get()
              .artifactsByConversation[conversationId]
              ?.find((artifact) => artifact.artifactId === artifactId);
            currentVersionId = latest?.currentVersionId || currentVersionId;
          } catch (readbackError) {
            log.warn('taskArtifacts', 'stale-base readback failed', {
              artifactId,
              error: readbackError instanceof Error ? readbackError.message : String(readbackError),
            });
          }
          throw new ArtifactStaleBaseError(artifactId, currentVersionId);
        }
        throw error;
      }
    },

    quoteSelectionToComposer: async ({
      conversationId,
      artifactId,
      baseVersionId,
      anchorText,
      kind,
      composerSeed,
    }) => {
      const scope = captureArtifactSession();
      const response: SubmitArtifactFeedbackResponse = await api.submitTaskArtifactFeedback({
        artifactId,
        baseVersionId,
        kind: kind === 'selection'
          ? 'ARTIFACT_FEEDBACK_KIND_SELECTION'
          : 'ARTIFACT_FEEDBACK_KIND_COMMENT',
        anchorText,
        instruction: kind === 'selection'
          ? `Revise the selected text: ${anchorText.slice(0, 200)}`
          : 'Revision requested',
        clientIdempotencyKey: tempId(),
      });
      scope.assert();
      invalidateArtifactDetail(artifactId);
      set((state) => ({
        pendingFeedbackByArtifact: {
          ...state.pendingFeedbackByArtifact,
          [artifactId]: {
            feedbackId: response.feedback!.feedbackId,
            baseVersionId,
            anchorText,
            kind,
          } as PendingFeedbackRef,
        },
        feedbackByArtifact: {
          ...state.feedbackByArtifact,
          [artifactId]: [...(state.feedbackByArtifact[artifactId] ?? []), response.feedback!],
        },
      }));
      const quoted = anchorText.trim()
        ? `> ${anchorText.trim().replace(/\n/g, '\n> ')}\n\n`
        : '';
      composerSeed(
        `${quoted}${conversationId ? '' : ''}[Revising ${artifactId}@${baseVersionId.slice(0, 8)}] `,
      );
    },

    recordStructuralCheck: async (artifactId, versionId, body) => {
      const scope = captureArtifactSession();
      const { passed, detail } = structuralCheckResult(body);
      const response: RecordArtifactCheckResponse = await api.recordTaskArtifactCheck({
        artifactId,
        versionId,
        checkType: 'ARTIFACT_CHECK_TYPE_STRUCTURAL',
        result: passed ? 'ARTIFACT_CHECK_RESULT_PASSED' : 'ARTIFACT_CHECK_RESULT_FAILED',
        detail,
        environment: 'desktop-native',
        clientIdempotencyKey: tempId(),
      });
      scope.assert();
      invalidateArtifactDetail(artifactId);
      await get().loadDetail(artifactId);
      return response.check!;
    },

    recordHumanReview: async (artifactId, versionId, passed) => {
      const scope = captureArtifactSession();
      const response: RecordArtifactCheckResponse = await api.recordTaskArtifactCheck({
        artifactId,
        versionId,
        checkType: 'ARTIFACT_CHECK_TYPE_HUMAN_REVIEW',
        result: passed ? 'ARTIFACT_CHECK_RESULT_PASSED' : 'ARTIFACT_CHECK_RESULT_FAILED',
        detail: passed ? 'human review passed' : 'human review rejected',
        environment: 'desktop-native',
        clientIdempotencyKey: tempId(),
      });
      scope.assert();
      invalidateArtifactDetail(artifactId);
      await get().loadDetail(artifactId);
      return response.check!;
    },

    recordCommandCheck: async (artifactId, versionId, evidence) => {
      const scope = captureArtifactSession();
      const response: RecordArtifactCheckResponse = await api.recordTaskArtifactCheck({
        artifactId,
        versionId,
        checkType: 'ARTIFACT_CHECK_TYPE_COMMAND',
        result: evidence.passed
          ? 'ARTIFACT_CHECK_RESULT_PASSED'
          : 'ARTIFACT_CHECK_RESULT_FAILED',
        detail: evidence.detail
          ?? (evidence.passed ? 'command check passed' : 'command check failed'),
        environment: 'desktop-native',
        clientIdempotencyKey: tempId(),
        sourceToolCallId: evidence.sourceToolCallId,
        commandExitCode: evidence.exitCode,
        commandOutputSha256: evidence.outputSha256,
        command: evidence.command,
      });
      scope.assert();
      invalidateArtifactDetail(artifactId);
      await get().loadDetail(artifactId);
      return response.check!;
    },

    acceptCurrent: async (artifactId, versionId) => {
      const scope = captureArtifactSession();
      const conversationId = get().openConversationId;
      const response = await api.acceptTaskArtifactVersion(artifactId, versionId, tempId());
      scope.assert();
      invalidateArtifactDetail(artifactId);
      await get().loadDetail(artifactId);
      if (conversationId) {
        await get().loadArtifacts(conversationId);
      }
      return response;
    },

    reset: () => {
      requestGeneration += 1;
      panelGeneration += 1;
      detailRequests.clear();
      bodyRequests.clear();
      detailRevisions.clear();
      listRevisions.clear();
      set({
      artifactsByConversation: {},
      claimedMessageIdsByConversation: {},
      versionsByArtifact: {},
      bodyByVersion: {},
      resourcesByVersion: {},
      feedbackByArtifact: {},
      checksByArtifact: {},
      acceptancesByArtifact: {},
      openArtifactId: null,
      openConversationId: null,
      selectedVersionId: null,
      pendingFeedbackByArtifact: {},
      loading: false,
      error: null,
      });
    },
  }),
);
