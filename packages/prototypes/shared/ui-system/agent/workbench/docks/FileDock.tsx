/**
 * FileDock — workspace file tree and git change review.
 *
 * Parity with production FileDock: a tree/changes selector, directory
 * change aggregation, git short-status badges, refresh, and a file detail
 * view with diff-before/after plus read-only content. The hierarchy is the
 * public peers-ui Tree primitive (ARIA tree semantics, keyboard nav, fixed
 * indent tracks and guide lines); the dock only maps the deterministic FS
 * seed onto tree nodes and projects Workbench-owned selection/expansion.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button, CodeBlock, CodeDiff, Collapsible, Empty, Flex, Icon, IconButton, ScrollArea,
  Segmented, Spin, Tag, Text, Tree,
  type TreeNode,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import {
  SEED_FILE_CHANGES, SEED_FILE_TREE, WORKBENCH_ROOT_NAME, openSeedFile,
} from '../workbench-data';
import type { FileChange, FileNode, GitStatusCode, OpenedFile } from '../types';
import { SourceFeedback } from '../../conversation/SourceFeedback';
import type { SourceFeedbackAction } from '../../conversation/types';

type FileView = 'tree' | 'changes';

/** Lightweight selection survives dock unmounts; file bytes remain seed-owned. */
export interface FileWorkspaceState {
  view: FileView;
  expanded: readonly string[];
  openedPath: string | null;
  previews?: Record<string, OpenedFile>;
}

export function createFileWorkspace(): FileWorkspaceState {
  return { view: 'tree', expanded: ['apps', 'apps/desktop', 'apps/desktop/src'], openedPath: null };
}

const STATUS_TONE: Record<Exclude<GitStatusCode, ''>, 'success' | 'warning' | 'danger' | 'info'> = {
  '??': 'success',
  A: 'success',
  M: 'warning',
  D: 'danger',
  R: 'info',
  C: 'info',
};

function directorySummary(changes: readonly FileChange[], dirPath: string): { kind: 'modified' | 'untracked'; count: number } | null {
  const prefix = dirPath === '' ? '' : `${dirPath}/`;
  const inside = changes.filter(change => change.path.startsWith(prefix));
  if (inside.length === 0) return null;
  const hasTracked = inside.some(change => change.status !== '??');
  return { kind: hasTracked ? 'modified' : 'untracked', count: inside.length };
}

export function FileDock({ state, onChange, onSourceFeedback }: {
  state: FileWorkspaceState;
  onChange: (state: FileWorkspaceState) => void;
  onSourceFeedback?: SourceFeedbackAction;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const { view, expanded } = state;
  const opened = useMemo(() => state.openedPath
    ? state.previews?.[state.openedPath] ?? openSeedFile(state.openedPath) : null, [state.openedPath, state.previews]);
  const [refreshing, setRefreshing] = useState(false);
  const refreshTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(refreshTimer.current), []);
  const expandedSet = useMemo(() => new Set(expanded), [expanded]);

  const refresh = () => {
    window.clearTimeout(refreshTimer.current);
    setRefreshing(true);
    refreshTimer.current = window.setTimeout(() => setRefreshing(false), 350);
  };

  const setExpanded = (value: readonly string[]) => onChange({ ...state, expanded: value });
  const toggleDir = (path: string) => {
    setExpanded(expanded.includes(path) ? expanded.filter(id => id !== path) : [...expanded, path]);
  };

  const openFile = (path: string) => onChange({ ...state, openedPath: path });

  const toTreeNode = (node: FileNode): TreeNode => {
    const isOpen = expandedSet.has(node.path);
    const summary = node.isDir ? directorySummary(SEED_FILE_CHANGES, node.path) : null;
    return {
      id: node.path,
      label: node.name,
      icon: (
        <Icon
          iconId={node.isDir ? (isOpen ? 'folder-open' : 'folder') : 'file-text'}
          size={14}
        />
      ),
      trailing: node.isDir
        ? (summary && (
          <Tag tone={summary.kind === 'untracked' ? 'success' : 'warning'}
            className="pa-wb-file__count" data-pt-wb-dir-change-count={node.path}>
            {summary.count}
          </Tag>
        ))
        : node.status
          ? <Tag tone={STATUS_TONE[node.status]} className="pa-wb-file__status">{node.status}</Tag>
          : null,
      children: node.children?.map(toTreeNode),
    };
  };

  const treeNodes = useMemo(() => SEED_FILE_TREE.map(toTreeNode), [expandedSet]);

  const handleSelect = (path: string) => {
    const node = findNode(SEED_FILE_TREE, path);
    if (node?.isDir) toggleDir(path);
    else openFile(path);
  };

  return (
    <div className="pa-wb-dock pa-wb-file" data-pt-wb-file
      data-opened={opened ? true : undefined} data-pt-wb-file-view={opened ? true : undefined}>
      <div className="pa-wb-file__head">
        <Icon iconId="folder" size={14} className="pa-wb-file__root-icon" />
        <Text strong truncate className="pa-wb-file__root-name" title={WORKBENCH_ROOT_NAME}>{WORKBENCH_ROOT_NAME}</Text>
        <div className="pa-wb-file__views">
          <Segmented<FileView> value={view} density="compact" label={t('agent.wb.file.viewsLabel')}
            options={[
              { value: 'tree', label: t('agent.wb.file.viewTree'), leading: <Icon iconId="folder-tree" size={13} /> },
              { value: 'changes', label: `${t('agent.wb.file.viewChanges')} ${SEED_FILE_CHANGES.length}`,
                leading: <Icon iconId="git-branch" size={13} /> },
            ]}
            onValueChange={value => { if (value) onChange({ ...state, view: value }); }} />
        </div>
        <Spin active={refreshing} size="small">
          <IconButton
            actionId="wb.file.refresh"
            iconId="refresh-cw"
            iconSize={13}
            label={t('agent.wb.file.refresh')}
            emphasis="quiet"
            density="compact"
            data-pt-wb-fs-refresh
            onActivate={refresh}
          />
        </Spin>
      </div>
      <div className="pa-wb-file__panes">
        <div className="pa-wb-file__preview" data-pt-wb-file-preview>
          {opened ? (
            <>
              <Flex direction="row" align="center" gap={6} className="pa-wb-file__detail-head">
                <span className="pa-wb-file__back">
                  <IconButton actionId="wb.file.back" iconId="arrow-left" iconSize={15}
                    label={t('agent.wb.file.back')} emphasis="quiet" density="compact"
                    onActivate={() => onChange({ ...state, openedPath: null })} />
                </span>
                <Text tone="secondary" truncate title={opened.path}
                  className="pa-wb-file__detail-path">{opened.path}</Text>
              </Flex>
              <ScrollArea className="pa-wb-file__detail-body">
                <CodeBlock code={opened.content} language={opened.name.endsWith('.md') ? 'markdown' : 'typescript'}
                  label={opened.name} lineNumbers appearance="editor" data-pt-wb-file-content />
                {opened.diffBefore && opened.diffAfter && (
                  <Collapsible title={t('agent.wb.file.changes')} keepMounted={false}>
                    <CodeDiff before={opened.diffBefore} after={opened.diffAfter}
                      beforeLabel={t('agent.tool.before')} afterLabel={t('agent.tool.after')}
                      data-pt-wb-file-diff />
                  </Collapsible>
                )}
                {opened.diffBefore !== undefined && opened.diffAfter !== undefined && onSourceFeedback
                  && <SourceFeedback key={opened.path} sourceId={`workspace:${opened.path}`}
                    path={opened.path} before={opened.diffBefore} after={opened.diffAfter}
                    sourceKind="workspace" onStage={onSourceFeedback} />}
              </ScrollArea>
            </>
          ) : (
            <Text tone="muted" className="pa-wb-file__empty">{t('agent.wb.file.selectFile')}</Text>
          )}
        </div>
        <div className="pa-wb-file__explorer" data-pt-wb-file-explorer>
          {view === 'tree' ? (
            <ScrollArea className="pa-wb-file__scroll" data-pt-wb-tree>
              <Tree label={t('agent.wb.file.viewTree')} nodes={treeNodes}
                expanded={expanded} selectedId={state.openedPath ?? undefined}
                onExpandedChange={setExpanded} onSelect={handleSelect} />
            </ScrollArea>
          ) : (
            <ScrollArea className="pa-wb-file__scroll" data-pt-wb-changes>
              {SEED_FILE_CHANGES.length === 0
                ? <Empty description={t('agent.wb.file.noChanges')} />
                : SEED_FILE_CHANGES.map(change => (
                  <Button key={`${change.status}-${change.path}`} actionId={`wb.file.change.${change.path}`}
                    emphasis={state.openedPath === change.path ? 'secondary' : 'quiet'}
                    density="compact" contentAlign="start" fullWidth
                    className="pa-wb-change-row" data-pt-wb-change-item={change.path}
                    onActivate={() => openFile(change.path)}>
                    <Tag tone={STATUS_TONE[change.status]} className="pa-wb-file__status">{change.status}</Tag>
                    <span className="pa-wb-file__path" title={change.path}>{change.path}</span>
                  </Button>
                ))}
            </ScrollArea>
          )}
        </div>
      </div>
    </div>
  );
}

function findNode(nodes: readonly FileNode[], path: string): FileNode | null {
  for (const node of nodes) {
    if (node.path === path) return node;
    if (node.children) {
      const hit = findNode(node.children, path);
      if (hit) return hit;
    }
  }
  return null;
}
