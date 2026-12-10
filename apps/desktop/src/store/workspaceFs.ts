import {
  api,
  type AgentWorkspaceChange,
  type AgentWorkspaceEntry,
  type AgentWorkspaceFile,
  type AgentWorkspaceDiff,
} from '../services/desktop_api';
import { createDesktopStore } from './createDesktopStore';
import { useSessionStore } from './session';
import { useChatStore } from './chat';
import { conversationIdFromAgentDraftKey } from './agentDraft';
import { deleteAgentAttachment, readWorkspaceAttachment, selectWorkspaceLines,
  uploadAgentAttachmentFile, type WorkspaceLineSelection } from '../services/agentAttachments';
import { verifyWorkspaceDiffSelection } from '../services/workspaceSource';
import { readWorkspaceToolPresentation, workspaceRelativeToolPath } from '../services/toolWorkspacePresentation';
import { resolveToolCallProjection, toolRuntime } from '../runtimes/toolRuntime';
import { readToolFileLocations } from '../services/toolFileChanges';

// Root listing is cached under this key; other directories use their
// workspace-relative POSIX path.
export const ROOT_DIR_KEY = '';
let workspaceGeneration = 0;
let openedGeneration = 0;

function currentScope(epoch: number, generation: number): boolean {
  return useSessionStore.getState().sessionEpoch === epoch && workspaceGeneration === generation;
}

export type WorkspaceFsErrorKind =
  | 'remoteSandbox'
  | 'binary'
  | 'notFound'
  | 'unavailable';

export interface OpenedFile {
  path: string;
  content: string;
  truncated: boolean;
  size: number;
  diff: string;
  untracked: boolean;
  binary: boolean;
  root: string;
  sha256: string;
  baseRevision: string;
  side: 'worktree' | 'base';
}

interface WorkspaceFsState {
  loaded: boolean;
  loading: boolean;
  errorKind: WorkspaceFsErrorKind | null;
  rootName: string;
  root: string;
  isGit: boolean;
  dirsByPath: Record<string, AgentWorkspaceEntry[]>;
  loadingDirs: Record<string, boolean>;
  expanded: string[];
  changes: AgentWorkspaceChange[];
  opened: OpenedFile | null;
  staging: boolean;
  stagingError: string | null;
  staged: boolean;
  stageSelection: (selection?: WorkspaceLineSelection, side?: 'worktree' | 'base', fromDiff?: boolean) => Promise<void>;
  bootstrap: () => Promise<void>;
  toggleDir: (path: string) => Promise<void>;
  refresh: () => Promise<void>;
  openFile: (path: string, expectedRoot?: string) => Promise<void>;
  openToolLocation: (toolCallId: string, locator: string, kind: 'file' | 'directory') => Promise<void>;
  closeFile: () => void;
  reset: () => void;
}

/**
 * Classify a Tauri command rejection into a FileDock error kind.
 *
 * The Rust AppError serializes the domain ErrorCode as the uppercase status
 * (`code`, e.g. `UNAVAILABLE`) while the i18n message key travels in
 * `message` (e.g. `agent.workspaceRemoteSandbox`). Matching only `code`
 * collapsed the remote-sandbox condition into generic `unavailable`, so the
 * dock skipped its sandbox placeholder and rendered neither tree nor empty
 * state. Scan both fields (and raw string errors) for the stable key tokens.
 */
export function classifyWorkspaceFsError(error: unknown): WorkspaceFsErrorKind {
  const candidate = error as { code?: unknown; message?: unknown } | null | undefined;
  const haystack = [
    typeof error === 'string' ? error : '',
    typeof candidate?.code === 'string' ? candidate.code : '',
    typeof candidate?.message === 'string' ? candidate.message : '',
  ].join('\n');
  // Covers agent.workspaceRemoteSandbox and chat.*.remoteSandbox key variants.
  if (/remoteSandbox/i.test(haystack)) return 'remoteSandbox';
  if (haystack.includes('BinaryFile')) return 'binary';
  if (haystack.includes('NotFound') || haystack.includes('PathNotFound')) return 'notFound';
  return 'unavailable';
}

function classifyError(error: unknown): WorkspaceFsErrorKind {
  return classifyWorkspaceFsError(error);
}

function changeStatusOf(changes: AgentWorkspaceChange[], path: string): string {
  return changes.find((change) => change.path === path)?.status?.trim() ?? '';
}

export const useWorkspaceFsStore = createDesktopStore<WorkspaceFsState>(
  'workspaceFs',
  (set, get) => ({
    loaded: false,
    loading: false,
    errorKind: null,
    rootName: '',
    root: '',
    isGit: false,
    dirsByPath: {},
    loadingDirs: {},
    expanded: [],
    changes: [],
    opened: null,
    staging: false,
    stagingError: null,
    staged: false,

    stageSelection: async (selection, side = 'worktree', fromDiff = false) => {
      const opened = get().opened;
      const key = useChatStore.getState().currentSessionKey;
      const epoch = useSessionStore.getState().sessionEpoch;
      if (!opened || opened.binary || get().staging || !key) return;
      const current = () => useChatStore.getState().currentSessionKey === key
        && useSessionStore.getState().sessionEpoch === epoch && get().opened === opened;
      set({ staging: true, stagingError: null, staged: false });
      try {
        const captured = await readWorkspaceAttachment(opened.path, opened.root, selection, {
          sha256: side === opened.side ? opened.sha256 : undefined,
          side, revision: side === 'base' ? opened.baseRevision : undefined,
        });
        if (fromDiff && selection) {
          // Compare displayed hunk rows to the same captured snapshot. Source
          // offsets cannot survive a changed worktree or a different base.
          const snapshot = await api.agentWorkspaceFsRead(opened.path, {
            expectedRoot: opened.root, expectedSha256: captured.source.source_sha256,
            side, revision: captured.source.source_revision,
          });
          verifyWorkspaceDiffSelection(opened.diff, snapshot.content, side, selection);
          if (selectWorkspaceLines(snapshot.content, selection) !== await captured.file.text()) {
            throw new Error('chat.input.workspaceChanged');
          }
        }
        const ref = await uploadAgentAttachmentFile({
          conversationId: conversationIdFromAgentDraftKey(key) ?? key,
          assertCurrent: () => { if (!current()) throw new Error('chat.input.workspaceChanged'); },
        }, captured.file, captured.source);
        if (!current()) {
          if (useSessionStore.getState().sessionEpoch === epoch) void deleteAgentAttachment(ref);
          return;
        }
        const chat = useChatStore.getState();
        chat.setComposerAttachments(key, [...(chat.composerAttachments[key] ?? []), ref]);
        chat.requestComposerFocus();
        set({ staged: true });
      } catch (error) {
        if (current()) set({ stagingError: error instanceof Error ? error.message : 'chat.input.attachmentUploadFailed' });
      } finally {
        if (get().opened === opened && useSessionStore.getState().sessionEpoch === epoch) {
          set({ staging: false });
        }
      }
    },

    bootstrap: async () => {
      if (get().loading) return;
      const epoch = useSessionStore.getState().sessionEpoch, generation = workspaceGeneration;
      set({ loading: true, errorKind: null });
      try {
        const [listing, changesPayload] = await Promise.all([
          api.agentWorkspaceFsList(ROOT_DIR_KEY),
          api.agentWorkspaceGitChanges(),
        ]);
        if (!currentScope(epoch, generation)) return;
        set((state) => ({
          loaded: true,
          loading: false,
          errorKind: null,
          rootName: listing.rootName,
          root: listing.root,
          isGit: listing.isGit,
          dirsByPath: { ...state.dirsByPath, [ROOT_DIR_KEY]: listing.entries },
          changes: changesPayload.changes,
          expanded: state.expanded.length > 0 ? state.expanded : [],
        }));
      } catch (error) {
        if (!currentScope(epoch, generation)) return;
        set({ loading: false, loaded: true, errorKind: classifyError(error) });
      }
    },

    toggleDir: async (path) => {
      const epoch = useSessionStore.getState().sessionEpoch, generation = workspaceGeneration;
      const isExpanded = get().expanded.includes(path);
      if (isExpanded) {
        set((state) => ({ expanded: state.expanded.filter((item) => item !== path) }));
        return;
      }
      set((state) => ({
        expanded: [...state.expanded, path],
        loadingDirs: { ...state.loadingDirs, [path]: true },
      }));
      if (!get().dirsByPath[path]) {
        try {
          const listing = await api.agentWorkspaceFsList(path);
          if (!currentScope(epoch, generation)) return;
          set((state) => ({
            dirsByPath: { ...state.dirsByPath, [path]: listing.entries },
            loadingDirs: { ...state.loadingDirs, [path]: false },
          }));
        } catch (error) {
          if (!currentScope(epoch, generation)) return;
          set((state) => ({
            expanded: state.expanded.filter((item) => item !== path),
            loadingDirs: { ...state.loadingDirs, [path]: false },
            errorKind: classifyError(error),
          }));
        }
      }
    },

    refresh: async () => {
      const epoch = useSessionStore.getState().sessionEpoch, generation = workspaceGeneration;
      try {
        const [listing, changesPayload] = await Promise.all([
          api.agentWorkspaceFsList(ROOT_DIR_KEY),
          api.agentWorkspaceGitChanges(),
        ]);
        if (!currentScope(epoch, generation)) return;
        const changedRoot = get().root !== listing.root;
        if (changedRoot) {
          workspaceGeneration++; openedGeneration++;
        }
        set((state) => ({
          rootName: listing.rootName,
          root: listing.root,
          isGit: listing.isGit,
          dirsByPath: { ...(changedRoot ? {} : state.dirsByPath), [ROOT_DIR_KEY]: listing.entries },
          ...(changedRoot ? { opened: null, expanded: [], loadingDirs: {},
            staging: false, stagingError: null, staged: false } : {}),
          changes: changesPayload.changes,
          errorKind: null,
        }));
      } catch (error) {
        if (!currentScope(epoch, generation)) return;
        set({ errorKind: classifyError(error) });
      }
    },

    openToolLocation: async (toolCallId, locator, kind) => {
      const chat = useChatStore.getState();
      const key = chat.currentSessionKey, epoch = useSessionStore.getState().sessionEpoch;
      const generation = workspaceGeneration;
      const current = () => currentScope(epoch, generation) && useChatStore.getState().currentSessionKey === key;
      const message = chat.messages.find((row) => row.toolCalls?.some((tool) => tool.id === toolCallId));
      const source = message?.toolCalls?.find((row) => row.id === toolCallId);
      let projection = toolRuntime.getProjection(toolCallId);
      if (message && source && !(source.targetDeviceId || projection?.targetDeviceId)) {
        await toolRuntime.reconcileMessages([message], { requireDevice: true });
        if (!current()) throw new Error('chat.input.workspaceChanged');
        projection = toolRuntime.getProjection(toolCallId);
      }
      if (projection && (projection.toolCallId !== toolCallId || projection.turnId !== message?.turnId
        || projection.toolName !== source?.name)) throw new Error('chat.message.toolCall.workspace.locationUnavailable');
      const tool = source && resolveToolCallProjection(source, projection);
      const presentation = tool && readWorkspaceToolPresentation(tool);
      const valid = presentation?.kind === 'read'
        ? !presentation.missing && kind === 'file' && presentation.path === locator
        : presentation?.kind === 'list' ? ((kind === 'directory' && presentation.path === locator)
          || presentation.entries.some((entry) => entry.path === locator && entry.kind === kind))
          : tool && kind === 'file' && readToolFileLocations(tool).includes(locator);
      if (!tool || !valid || !tool.targetDeviceId) throw new Error('chat.message.toolCall.workspace.locationUnavailable');
      const [device, listing] = await Promise.all([api.accountGetDeviceId(), api.agentWorkspaceFsList(ROOT_DIR_KEY)]);
      if (!current()) throw new Error('chat.input.workspaceChanged');
      if (device.device_id !== tool.targetDeviceId) throw new Error('chat.message.toolCall.workspace.otherDevice');
      const path = workspaceRelativeToolPath(listing.root, locator, listing.toolPathRoots?.[tool.name]);
      if (kind === 'file') {
        const changedRoot = get().root !== listing.root;
        set(state => ({
          root: listing.root, rootName: listing.rootName, isGit: listing.isGit, loaded: true, errorKind: null,
          dirsByPath: { ...(changedRoot ? {} : state.dirsByPath), [ROOT_DIR_KEY]: listing.entries },
          ...(changedRoot ? { opened: null, expanded: [], loadingDirs: {},
            staging: false, stagingError: null, staged: false } : {}),
        }));
        await get().openFile(path, listing.root);
        if (!current() || get().opened?.root !== listing.root || get().opened?.path !== path) {
          throw new Error('chat.message.toolCall.workspace.locationUnavailable');
        }
      } else {
        const parents = path.split('/').filter(Boolean).map((_, index, parts) => parts.slice(0, index + 1).join('/'));
        const directories = await Promise.all(parents.map((parent) => api.agentWorkspaceFsList(parent)));
        if (!current() || directories.some((directory) => directory.root !== listing.root)) {
          throw new Error('chat.input.workspaceChanged');
        }
        const changedRoot = get().root !== listing.root;
        openedGeneration++;
        set((state) => ({
          root: listing.root, rootName: listing.rootName, isGit: listing.isGit, loaded: true, errorKind: null,
          opened: null, staging: false, stagingError: null, staged: false,
          dirsByPath: { ...(changedRoot ? {} : state.dirsByPath), [ROOT_DIR_KEY]: listing.entries,
            ...Object.fromEntries(directories.map((directory, index) => [parents[index], directory.entries])) },
          expanded: [...new Set([...(changedRoot ? [] : state.expanded), ...parents])],
        }));
      }
      if (!current()) throw new Error('chat.input.workspaceChanged');
    },

    openFile: async (path, expectedRoot) => {
      const epoch = useSessionStore.getState().sessionEpoch;
      const key = useChatStore.getState().currentSessionKey;
      const generation = workspaceGeneration, opening = ++openedGeneration;
      try {
        const [fileResult, diffPayload]: [PromiseSettledResult<AgentWorkspaceFile>, AgentWorkspaceDiff] = await Promise.all([
          api.agentWorkspaceFsRead(path, expectedRoot ? { expectedRoot } : undefined).then(
            (value): PromiseFulfilledResult<AgentWorkspaceFile> => ({ status: 'fulfilled', value }),
            (reason): PromiseRejectedResult => ({ status: 'rejected', reason }),
          ),
          get().isGit
            ? api.agentWorkspaceGitDiff(path).catch(() => ({ path, untracked: false, diff: '' }))
            : Promise.resolve({ path, untracked: false, diff: '' }),
        ]);
        let file: AgentWorkspaceFile;
        if (fileResult.status === 'fulfilled') file = fileResult.value;
        else if (diffPayload.diff && diffPayload.baseRevision && diffPayload.root
          && (!expectedRoot || diffPayload.root === expectedRoot)) {
          file = await api.agentWorkspaceFsRead(path, {
            expectedRoot: diffPayload.root, side: 'base', revision: diffPayload.baseRevision,
          });
        } else throw fileResult.reason;
        if (diffPayload.root && diffPayload.root !== file.root) {
          throw new Error('chat.input.workspaceChanged');
        }
        if (!currentScope(epoch, generation) || opening !== openedGeneration
          || useChatStore.getState().currentSessionKey !== key) return;
        if (expectedRoot && file.root !== expectedRoot) throw new Error('chat.input.workspaceChanged');
        set({
          opened: {
            path: file.path,
            content: file.content,
            truncated: file.truncated,
            size: file.size,
            diff: diffPayload.diff,
            untracked: diffPayload.untracked,
            binary: false,
            root: file.root,
            sha256: file.sha256,
            baseRevision: diffPayload.baseRevision ?? '',
            side: file.side,
          },
          errorKind: null,
          staging: false, stagingError: null, staged: false,
        });
      } catch (error) {
        if (!currentScope(epoch, generation) || opening !== openedGeneration
          || useChatStore.getState().currentSessionKey !== key) return;
        const kind = classifyError(error);
        if (kind === 'binary') {
          set({
            opened: { path, content: '', truncated: false, size: 0, diff: '', untracked: false, binary: true,
              root: '', sha256: '', baseRevision: '', side: 'worktree' },
          });
          return;
        }
        set({ errorKind: kind });
        if (expectedRoot) throw error;
      }
    },

    closeFile: () => {
      openedGeneration++;
      set({ opened: null, staging: false, stagingError: null, staged: false });
    },

    reset: () => {
      workspaceGeneration++; openedGeneration++;
      set({
      loaded: false,
      loading: false,
      errorKind: null,
      rootName: '',
      root: '',
      isGit: false,
      dirsByPath: {},
      loadingDirs: {},
      expanded: [],
      changes: [],
      opened: null,
      staging: false, stagingError: null, staged: false,
      });
    },
  }),
);

export { changeStatusOf };
