import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ComposerResourceControls, ComposerResourceView } from '@peers-touch/ui-composite';
import { useTranslation } from 'react-i18next';

import { resolveI18nValue } from '../../i18n';
import { useChatStore } from '../../store/chat';
import type { AgentTopic } from '../../store/agentTopics';
import { useSessionStore } from '../../store/session';
import { useActiveAgentSlice, useActiveAgentTopicSlice } from '../agent/useActiveAgentStores';
import {
  buildWorkspaceFileIndex,
  matchesFileName,
  type FileSearchIndex,
} from './fileSearch';

type FileState = 'idle' | 'loading' | 'ready' | 'unavailable';
const RECENT_TOPIC_LIMIT = 8;
const FILE_RESULT_LIMIT = 50;

/** Desktop owns workspace loading, draft uploads and real topic selection.
 * Both resource buttons and the lazy picker render through one shared surface. */
export function ComposerAddMenu({ onPickAttachment, onPickWorkspaceFile }: {
  onPickAttachment: () => void;
  onPickWorkspaceFile: (path: string, root: string) => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ComposerResourceView>('root');
  const [fileState, setFileState] = useState<FileState>('idle');
  const [fileQuery, setFileQuery] = useState('');
  const [index, setIndex] = useState<FileSearchIndex | null>(null);
  const [resultLimit, setResultLimit] = useState(FILE_RESULT_LIMIT);
  const [error, setError] = useState<string | null>(null);
  const loadSeq = useRef(0);
  const { currentAgent } = useActiveAgentSlice((state) => ({
    currentAgent: state.agents.find((agent) => agent.name === state.selectedAgent),
  }));
  const topicsByAgentId = useActiveAgentTopicSlice((state) => state.topicsByAgentId);
  const selectSession = useChatStore((state) => state.selectSession);
  const topic = useChatStore((state) => state.currentSessionKey);
  const epoch = useSessionStore((state) => state.sessionEpoch);
  useEffect(() => {
    loadSeq.current += 1;
    setFileState('idle');
    setIndex(null);
    setError(null);
    setOpen(false);
  }, [topic, epoch, currentAgent?.id]);
  const recentTopics = useMemo<AgentTopic[]>(() => {
    const topics = currentAgent ? topicsByAgentId[currentAgent.id] ?? [] : [];
    return [...topics]
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, RECENT_TOPIC_LIMIT);
  }, [currentAgent, topicsByAgentId]);
  const matchingFiles = useMemo(() => (
    index?.files.filter((entry) => matchesFileName(entry, fileQuery)) ?? []
  ), [index, fileQuery]);
  const filteredFiles = matchingFiles.slice(0, resultLimit);
  useEffect(() => { setResultLimit(FILE_RESULT_LIMIT); }, [fileQuery]);
  useEffect(() => {
    if (!open) {
      setView('root');
      setFileQuery('');
    }
  }, [open]);

  const enterFileSearch = useCallback((continuation = false) => {
    setView('files');
    if ((!continuation && fileState === 'ready') || fileState === 'loading') return;
    const seq = ++loadSeq.current;
    setFileState('loading');
    setError(null);
    buildWorkspaceFileIndex(continuation ? index ?? undefined : undefined, () => {
      if (seq !== loadSeq.current) throw new Error('chat.input.workspaceChanged');
    })
      .then((result) => {
        if (seq !== loadSeq.current) return;
        setIndex(result);
        setFileState('ready');
      })
      .catch((cause) => {
        if (seq !== loadSeq.current) return;
        setFileState('unavailable');
        setError(cause instanceof Error ? cause.message : String(cause));
      });
  }, [fileState, index]);

  const handlePickFile = useCallback(async (path: string) => {
    if (!index) return;
    const seq = loadSeq.current;
    try {
      setError(null);
      await onPickWorkspaceFile(path, index.root);
      if (seq === loadSeq.current) setOpen(false);
    } catch (cause) {
      if (seq === loadSeq.current) setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [index, onPickWorkspaceFile]);

  return <ComposerResourceControls open={open} view={view} onOpenChange={setOpen}
    onViewChange={next => next === 'files' ? enterFileSearch() : setView(next)}
    onPickAttachment={onPickAttachment}
    files={filteredFiles.map(entry => ({ id: entry.relativePath, label: entry.name, detail: entry.relativePath }))}
    fileQuery={fileQuery} fileState={fileState}
    fileError={error ? t(error, { defaultValue: error }) : null}
    onFileQueryChange={setFileQuery} onPickFile={path => void handlePickFile(path)}
    onMoreFiles={fileState === 'ready' && matchingFiles.length > resultLimit
      ? () => setResultLimit(limit => limit + FILE_RESULT_LIMIT) : undefined}
    onContinueFiles={fileState === 'ready' && index?.capped
      ? () => enterFileSearch(true) : undefined}
    recent={recentTopics.map(item => ({
      id: item.key, label: resolveI18nValue(item.title) || t('chat.input.addMenu.recentEmpty'),
      detail: new Date(item.updated_at).toLocaleDateString(),
    }))}
    onPickRecent={key => {
      const selected = recentTopics.find(item => item.key === key);
      if (!selected) return;
      void selectSession(selected.key, selected);
      setOpen(false);
    }}
    labels={{
      add: t('chat.input.addMenu.label'), attachment: t('chat.input.addMenu.attachment'),
      files: t('chat.input.addMenu.fileSearch'), recent: t('chat.input.addMenu.recent'),
      back: t('chat.input.addMenu.back'), search: t('chat.input.addMenu.fileSearchPlaceholder'),
      loading: t('chat.workbench.file.loading'), unavailable: t('chat.input.addMenu.fileSearchUnavailable'),
      filesEmpty: t('chat.input.addMenu.fileSearchEmpty'), recentEmpty: t('chat.input.addMenu.recentEmpty'),
      more: t('chat.input.addMenu.moreResults'), continue: t('chat.input.addMenu.continueSearch'),
    }} />;
}
