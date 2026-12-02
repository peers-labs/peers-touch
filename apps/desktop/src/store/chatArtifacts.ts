import { timestampDate } from '@bufbuild/protobuf/wkt';
import { toBinary } from '@bufbuild/protobuf';

import { BrowserArtifactSourceSchema, ToolArtifactSourceSchema, type ToolArtifactSource, type BrowserArtifactSource, type TurnArtifact } from '../gen/proto/domain/agent/agent_pb';
import { api } from '../services/desktop_api';
import { createDesktopStore } from './createDesktopStore';
import { useSessionStore } from './session';
import { isArtifactDocument } from '../services/artifactDocument';
import { isArtifactMedia, isToolImageMime } from '../services/artifactMedia';

export interface ChatFileArtifact {
  id: string;
  conversationId: string;
  turnId: string;
  agentId: string;
  toolCallId: string;
  name: string;
  size: number;
  sha256: string;
  kind?: 'file' | 'image';
  mimeType?: string;
  browserSource?: BrowserArtifactSource;
  toolSource?: ToolArtifactSource;
  changeType?: 'created' | 'modified';
  beforeSha256: string;
  unifiedDiff: string;
  diffTruncated: boolean;
  clientLocalRef: string;
  clientDeviceId: string;
  stationObjectRef: string;
  localAvailable: boolean;
  createdAt: number;
}

interface ArtifactPreview {
  dataUrl?: string;
  text?: string;
  mimeType?: string;
  loading: boolean;
  error?: string;
  byteOffset?: number;
  nextByteOffset?: number | null;
  totalSize?: number;
  pageOffsets?: number[];
}

interface ChatArtifactState {
  byConversationId: Record<string, ChatFileArtifact[]>;
  loadingConversationId: string | null;
  error: string | null;
  previews: Record<string, ArtifactPreview>;
  load: (conversationId: string) => Promise<ChatFileArtifact[]>;
  upload: (conversationId: string, artifactId: string) => Promise<void>;
  openLocal: (artifact: ChatFileArtifact, reveal?: boolean) => Promise<void>;
  download: (artifactId: string, conversationId?: string) => Promise<void>;
  preview: (artifact: ChatFileArtifact, selectedConversationId: string, byteOffset?: number) => Promise<void>;
  clear: () => void;
}

export function projectTurnArtifact(
  artifact: TurnArtifact,
  currentDeviceId: string,
  conversationId: string,
): ChatFileArtifact {
  if (artifact.conversationId && artifact.conversationId !== conversationId) {
    throw new Error('artifact belongs to another task');
  }
  if (artifact.toolSource && (
    artifact.toolSource.conversationId !== conversationId
    || artifact.toolSource.turnId !== artifact.turnId || artifact.toolSource.toolCallId !== artifact.toolCallId
    || artifact.toolSource.deviceId !== artifact.locator?.clientDeviceId
    || artifact.locator?.clientLocalRef !== artifact.artifactId || !artifact.toolSource.attemptId
    || !artifact.toolSource.requestId || !artifact.toolSource.capabilitySessionId
    || artifact.toolSource.fencingToken === 0n || artifact.toolSource.role === 0 || artifact.browserSource
  )) throw new Error('tool resource source does not match the task');
  if (artifact.kind === 2 && !artifact.toolSource && (
    artifact.conversationId !== conversationId || artifact.mimeType !== 'image/png'
    || !artifact.browserSource || artifact.browserSource.conversationId !== conversationId
    || artifact.browserSource.turnId !== artifact.turnId
    || artifact.browserSource.toolCallId !== artifact.toolCallId
    || artifact.browserSource.deviceId !== artifact.locator?.clientDeviceId
    || !artifact.browserSource.attemptId || !artifact.browserSource.capabilitySessionId
    || !artifact.browserSource.browserSessionId || !artifact.browserSource.tabId
    || artifact.browserSource.generation === 0n
  )) throw new Error('screenshot source does not match the task');
  if (artifact.kind === 2 && artifact.toolSource && !isToolImageMime(artifact.mimeType)) {
    throw new Error('tool image MIME does not match its kind');
  }
  return {
    id: artifact.artifactId,
    conversationId,
    turnId: artifact.turnId,
    agentId: artifact.agentId,
    toolCallId: artifact.toolCallId,
    name: artifact.name,
    size: Number(artifact.size),
    sha256: artifact.sha256,
    kind: artifact.kind === 2 ? 'image' : 'file',
    mimeType: artifact.mimeType,
    browserSource: artifact.browserSource,
    toolSource: artifact.toolSource,
    changeType: artifact.changeType === 'created' || artifact.changeType === 'modified'
      ? artifact.changeType
      : undefined,
    beforeSha256: artifact.beforeSha256,
    unifiedDiff: artifact.unifiedDiff,
    diffTruncated: artifact.diffTruncated,
    clientLocalRef: artifact.locator?.clientLocalRef ?? '',
    clientDeviceId: artifact.locator?.clientDeviceId ?? '',
    stationObjectRef: artifact.locator?.stationObjectRef ?? '',
    localAvailable: Boolean(
      artifact.locator?.clientLocalRef
      && artifact.locator?.clientDeviceId === currentDeviceId,
    ),
    createdAt: artifact.createdAt ? timestampDate(artifact.createdAt).getTime() : 0,
  };
}

let projectionGeneration = 0;
const previewRequests = new Map<string, number>();
const TOOL_PREVIEW_BYTES = 64 * 1024;

function artifactScope(artifact: ChatFileArtifact, selectedConversationId: string) {
  if (!selectedConversationId || artifact.conversationId !== selectedConversationId) {
    throw new Error('artifact does not belong to the selected task');
  }
  return {
    conversation_id: selectedConversationId,
    expected_browser_source: artifact.browserSource
      ? Array.from(toBinary(BrowserArtifactSourceSchema, artifact.browserSource)) : [],
    expected_tool_source: artifact.toolSource
      ? Array.from(toBinary(ToolArtifactSourceSchema, artifact.toolSource)) : [],
  };
}

export const useChatArtifactStore = createDesktopStore<ChatArtifactState>(
  'chatArtifacts',
  (set, get) => ({
    byConversationId: {},
    loadingConversationId: null,
    error: null,
    previews: {},

    load: async (conversationId) => {
      if (!conversationId) return [];
      const generation = projectionGeneration;
      const epoch = useSessionStore.getState().sessionEpoch;
      const current = () => generation === projectionGeneration
        && epoch === useSessionStore.getState().sessionEpoch;
      set({ loadingConversationId: conversationId, error: null });
      try {
        const [response, accountDevice] = await Promise.all([
          api.listAgentTurnArtifacts(conversationId),
          api.accountGetDeviceId(),
        ]);
        const artifacts = response.artifacts.map(
          (artifact) => projectTurnArtifact(artifact, accountDevice.device_id, conversationId),
        );
        if (!current()) return [];
        set((state) => ({
          byConversationId: {
            ...state.byConversationId,
            [conversationId]: artifacts,
          },
          loadingConversationId: state.loadingConversationId === conversationId
            ? null
            : state.loadingConversationId,
        }));
        return artifacts;
      } catch (error) {
        if (!current()) return [];
        set({
          loadingConversationId: null,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },

    upload: async (conversationId, artifactId) => {
      const artifact = get().byConversationId[conversationId]?.find((row) => row.id === artifactId);
      if (!artifact) throw new Error('artifact is unavailable in the selected task');
      const generation = projectionGeneration;
      const epoch = useSessionStore.getState().sessionEpoch;
      await api.uploadAgentTurnArtifact(artifactId, artifactScope(artifact, conversationId));
      if (generation !== projectionGeneration || epoch !== useSessionStore.getState().sessionEpoch) {
        throw new Error('artifact upload belongs to a retired session');
      }
      await get().load(conversationId);
    },

    openLocal: async (artifact, reveal = false) => {
      if (!artifact.clientLocalRef) throw new Error('artifact local reference is unavailable');
      if (artifact.toolSource) {
        await get().download(artifact.id, artifact.conversationId);
        return;
      }
      await api.openAgentTurnArtifact(artifact.clientLocalRef, reveal);
    },

    download: async (artifactId, conversationId) => {
      const artifact = conversationId
        ? get().byConversationId[conversationId]?.find((row) => row.id === artifactId) : undefined;
      if (conversationId && !artifact) throw new Error('artifact is unavailable in the selected task');
      await api.downloadAgentTurnArtifact(artifactId, artifact && conversationId
        ? artifactScope(artifact, conversationId) : undefined);
    },

    preview: async (artifact, selectedConversationId, byteOffset = 0) => {
      const scope = artifactScope(artifact, selectedConversationId);
      const loaded = get().byConversationId[selectedConversationId]?.find((row) => row.id === artifact.id);
      const media = isArtifactMedia(artifact.mimeType);
      if ((!media && !isArtifactDocument(artifact.name)) || !loaded
        || loaded.sha256 !== artifact.sha256 || loaded.size !== artifact.size
        || loaded.name !== artifact.name || loaded.kind !== artifact.kind || loaded.mimeType !== artifact.mimeType
        || JSON.stringify(artifactScope(loaded, selectedConversationId)) !== JSON.stringify(scope)) {
        throw new Error('original artifact source is unavailable in the selected task');
      }
      if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 || byteOffset > artifact.size) {
        throw new Error('artifact byte cursor is invalid');
      }
      const generation = projectionGeneration;
      const epoch = useSessionStore.getState().sessionEpoch;
      const request = (previewRequests.get(artifact.id) ?? 0) + 1;
      previewRequests.set(artifact.id, request);
      const current = () => generation === projectionGeneration
        && epoch === useSessionStore.getState().sessionEpoch
        && previewRequests.get(artifact.id) === request;
      const previous = get().previews[artifact.id];
      set((state) => ({ previews: { ...state.previews, [artifact.id]: { loading: true } } }));
      try {
        const range = Boolean(artifact.toolSource && !media);
        const result = await api.previewAgentTurnArtifact(artifact.id, {
          ...scope,
          ...(range ? { byte_offset: byteOffset, byte_limit: TOOL_PREVIEW_BYTES } : {}),
        });
        if (!current()) return;
        if (result.base64.length > 28 * 1024 * 1024) throw new Error('artifact preview exceeds the size limit');
        const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
        if (media) {
          if (result.mime_type !== artifact.mimeType || bytes.length === 0 || bytes.length > 20 * 1024 * 1024) {
            throw new Error('original media preview is invalid');
          }
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          if (!current()) return;
          const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
          if (bytes.length !== artifact.size || hash !== artifact.sha256) throw new Error('original media changed; reload its artifact');
          set((state) => ({ previews: {
            ...state.previews, [artifact.id]: { loading: false, mimeType: result.mime_type, dataUrl: `data:${result.mime_type};base64,${result.base64}` },
          } }));
        } else {
          if (result.mime_type !== artifact.mimeType) throw new Error('original document content type changed');
          if (bytes.length > 8 * 1024 * 1024 || bytes.includes(0)) throw new Error('document is not supported UTF-8 text');
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          if (!current()) return;
          const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
          if (range) {
            const next = byteOffset + bytes.length;
            if (bytes.length > TOOL_PREVIEW_BYTES || (bytes.length === 0 && artifact.size !== 0)
              || result.byte_offset !== byteOffset || result.total_size !== artifact.size
              || result.sha256 !== artifact.sha256 || result.range_sha256 !== hash
              || result.next_byte_offset !== (next < artifact.size ? next : null)
              || next > artifact.size) {
              throw new Error('original resource range changed; reload its artifact');
            }
          } else if (bytes.length !== artifact.size || hash !== artifact.sha256) {
            throw new Error('original document changed; reload its artifact');
          }
          // A complete bounded read is a document, so the common reader can
          // parse it. Partial pages retain their cursor and never get parsed.
          const complete = byteOffset === 0 && bytes.length === artifact.size;
          if (complete && hash !== artifact.sha256) throw new Error('original document changed; reload its artifact');
          const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          const offsets = byteOffset === 0 ? [0] : [...(previous?.pageOffsets ?? [0])];
          if (!offsets.includes(byteOffset)) offsets.push(byteOffset);
          set((state) => ({ previews: {
            ...state.previews, [artifact.id]: {
              loading: false, text, mimeType: result.mime_type,
              ...(range && !complete ? {
                byteOffset, nextByteOffset: result.next_byte_offset, totalSize: result.total_size, pageOffsets: offsets,
              } : {}),
            },
          } }));
        }
      } catch (cause) {
        if (!current()) return;
        set((state) => ({ previews: {
          ...state.previews, [artifact.id]: { loading: false, error: cause instanceof Error ? cause.message : String(cause) },
        } }));
      }
    },

    clear: () => {
      projectionGeneration += 1;
      previewRequests.clear();
      set({
      byConversationId: {},
      loadingConversationId: null,
      error: null,
      previews: {},
      });
    },
  }),
);
