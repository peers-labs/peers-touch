import { useState } from 'react';
import { ComposerResourceControls, type ComposerResourceItem, type ComposerResourceView } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import enChat from '../../../../../locales/en/chat.json';
import zhChat from '../../../../../locales/zh-CN/chat.json';
import { SEED_FILE_TREE } from '../workbench/workbench-data';
import type { FileNode } from '../workbench/types';
import type { AttachmentView } from './types';

const filesIn = (nodes: readonly FileNode[]): FileNode[] => nodes.flatMap(node =>
  node.isDir ? filesIn(node.children ?? []) : node.status === 'D' ? [] : [node]);
const FILES = filesIn(SEED_FILE_TREE);

/** The same compact picker as Desktop; workspace and topic data stay host-owned. */
export function ComposerMenu({ workspaceId, artifacts, recent, onAttach, onPickAttachment, onPickRecent }: {
  workspaceId: string;
  artifacts: readonly AttachmentView[];
  recent: readonly ComposerResourceItem[];
  onAttach: (attachments: AttachmentView[]) => void;
  onPickAttachment: () => void;
  onPickRecent: (id: string) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const copy = prefs.locale === 'zh-CN' ? zhChat : enChat;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<ComposerResourceView>('root');
  const [query, setQuery] = useState('');
  const references: AttachmentView[] = [
    ...(workspaceId === 'workspace-local' ? FILES.map(file => ({
      id: `workspace:${workspaceId}:${file.path}`, name: file.name, kind: 'file' as const,
      sizeLabel: t('agent.context.reference'), source: 'workspace' as const, path: file.path,
    })) : []),
    ...artifacts,
  ];
  const files = references.filter(file =>
    `${file.name} ${file.path ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const close = () => { setOpen(false); setView('root'); setQuery(''); };
  return <ComposerResourceControls open={open} view={view}
    onOpenChange={value => value ? setOpen(true) : close()} onViewChange={setView}
    onPickAttachment={onPickAttachment} fileQuery={query} onFileQueryChange={setQuery}
    fileState={workspaceId === 'workspace-local' || artifacts.length ? 'ready' : 'unavailable'}
    files={files.map(file => ({ id: file.id, label: file.name, detail: file.path }))}
    onPickFile={id => {
      const file = references.find(item => item.id === id);
      if (!file) return;
      onAttach([file]);
      close();
    }}
    recent={recent} onPickRecent={id => { onPickRecent(id); close(); }}
    labels={{
      add: copy['chat.input.addMenu.label'], attachment: copy['chat.input.addMenu.attachment'],
      files: copy['chat.input.addMenu.fileSearch'], recent: copy['chat.input.addMenu.recent'],
      back: copy['chat.input.addMenu.back'], search: copy['chat.input.addMenu.fileSearchPlaceholder'],
      loading: copy['chat.workbench.file.loading'],
      unavailable: copy['chat.input.addMenu.fileSearchUnavailable'],
      filesEmpty: copy['chat.input.addMenu.fileSearchEmpty'], recentEmpty: copy['chat.input.addMenu.recentEmpty'],
      more: copy['chat.input.addMenu.moreResults'], continue: copy['chat.input.addMenu.continueSearch'],
    }} />;
}
