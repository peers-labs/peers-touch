import { useEffect, useMemo, useState } from 'react';
import { Icon, IconButton, ScrollArea, Tree, type TreeNode } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import type { Task } from '../tasks/task-types';
import type { TopicRecord } from '../types';
import {
  ancestorTopicIds,
  buildWorkTree,
  filterWorkTreeModel,
  taskNodeId,
  topicNodeId,
  type WorkTreeNode,
} from './buildWorkTree';

function StatusDot({ tone }: { tone?: WorkTreeNode['tone'] }) {
  if (!tone || tone === 'default') return null;
  return <span className={`pa-wt-dot pa-wt-dot--${tone}`} aria-hidden="true" />;
}

function CheckControl({ node, onToggle, t }: {
  node: WorkTreeNode;
  onToggle?: (taskId: string) => void;
  t: ReturnType<typeof makeTranslate>;
}) {
  const taskId = node.source?.entity === 'task' ? node.source.id : null;
  if (!node.checkable || !taskId) {
    return <StatusDot tone={node.tone} />;
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={node.done ? 'true' : 'false'}
      className={`pa-wt-check${node.done ? ' is-done' : ''}`}
      data-pt-task-check={taskId}
      aria-label={node.done ? t('agent.workTree.markNotDone') : t('agent.workTree.markDone')}
      onClick={event => {
        event.stopPropagation();
        onToggle?.(taskId);
      }}
    >
      {node.done && <Icon iconId="check" size={11} />}
    </button>
  );
}

function toTreeNode(
  node: WorkTreeNode,
  t: ReturnType<typeof makeTranslate>,
  onToggleTask?: (taskId: string) => void,
): TreeNode {
  return {
    id: node.id,
    label: (
      <span className={`pa-wt-label${node.done ? ' is-done' : ''}`}>
        {node.kind === 'topic'
          ? <Icon iconId="hash" size={13} className="pa-wt-glyph" />
          : <CheckControl node={node} onToggle={onToggleTask} t={t} />}
        <span className="pa-wt-stack">
          <span className="pa-wt-text">{node.label}</span>
          {node.workspaceLabel && (
            <span className="pa-wt-dir" title={node.workspaceDetail || node.workspaceLabel}>
              <Icon iconId="folder" size={10} /> {node.workspaceLabel}
            </span>
          )}
        </span>
      </span>
    ),
    trailing: node.metric
      ? <span className="pa-wt-metric" data-tone={node.tone}>{node.metric}</span>
      : undefined,
    children: node.children?.map(child => toTreeNode(child, t, onToggleTask)),
  };
}

export interface WorkTreeRailProps {
  agentId: string;
  topics: readonly TopicRecord[];
  tasks: readonly Task[];
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string) => void;
  onToggleTask?: (taskId: string) => void;
  expanded: readonly string[];
  onExpandedChange: (ids: string[]) => void;
  onExpandIds: (ids: readonly string[]) => void;
  query?: string;
  onToggleCollapse?: () => void;
}

export function WorkTreeRail({
  agentId, topics, tasks, selectedTopicId, onSelectTopic, onToggleTask,
  expanded, onExpandedChange, onExpandIds, query = '', onToggleCollapse,
}: WorkTreeRailProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const model = useMemo(
    () => buildWorkTree({ agentId, topics, tasks }),
    [agentId, topics, tasks],
  );
  const visibleModel = useMemo(
    () => filterWorkTreeModel(model, query),
    [model, query],
  );

  // Reveal the selected conversation: expand its ancestor forks/root.
  useEffect(() => {
    if (!selectedTopicId) return;
    onExpandIds(ancestorTopicIds(selectedTopicId, model.topicParentById));
  }, [selectedTopicId, model.topicParentById, onExpandIds]);

  const expandSet = useMemo(() => new Set(expanded), [expanded]);
  const hasChildren = useMemo(() => {
    const ids = new Set<string>();
    const walk = (nodes: readonly WorkTreeNode[]) => nodes.forEach(node => {
      if (node.children && node.children.length > 0) {
        ids.add(node.id);
        walk(node.children);
      }
    });
    walk(model.nodes);
    return ids;
  }, [model.nodes]);

  const toggle = (id: string) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id); else next.add(id);
    onExpandedChange([...next]);
  };

  const selectedId = selectedTopicId
    ? topicNodeId(selectedTopicId)
    : selectedTaskId ? taskNodeId(selectedTaskId) : undefined;

  const handleSelect = (nodeId: string) => {
    if (nodeId.startsWith('topic:')) {
      const topicId = nodeId.slice('topic:'.length);
      if (hasChildren.has(nodeId)) toggle(nodeId);
      onSelectTopic(topicId);
      return;
    }
    if (nodeId.startsWith('task:')) {
      const taskId = nodeId.slice('task:'.length);
      setSelectedTaskId(taskId);
      if (hasChildren.has(nodeId)) toggle(nodeId);
    }
    // step:* leaves are intentionally non-navigable.
  };

  const treeNodes = visibleModel.nodes.map(node => toTreeNode(node, t, onToggleTask));
  const searching = query.trim().length > 0;
  // While filtering, reveal every branch so matches are visible.
  const effectiveExpanded = searching
    ? [...new Set([...expanded, ...hasChildren])]
    : [...expandSet];
  const isEmpty = topics.length === 0 && tasks.length === 0;
  const noMatches = !isEmpty && visibleModel.nodes.length === 0;

  return (
    <div className="pa-work-tree" data-pt-work-tree={agentId} data-searching={searching ? 'true' : 'false'}>
      <ScrollArea className="pa-work-tree__scroll" data-pt-work-tree-scroll>
        {isEmpty ? (
          <p className="pa-wt-empty">{t('agent.workTree.empty')}</p>
        ) : noMatches ? (
          <p className="pa-wt-empty">{t('agent.workTree.noResults')}</p>
        ) : (
          <Tree
            label={t('agent.workTree.treeLabel')}
            nodes={treeNodes}
            selectedId={selectedId}
            expanded={effectiveExpanded}
            onExpandedChange={onExpandedChange}
            onSelect={handleSelect}
          />
        )}
      </ScrollArea>
      {onToggleCollapse && (
        <IconButton
          actionId="agent.workTree.collapse"
          iconId="panel-left-close"
          iconSize={15}
          label={t('agent.common.collapse')}
          emphasis="quiet"
          density="compact"
          className="ptc-agent-topic-toggle"
          onActivate={onToggleCollapse}
        />
      )}
    </div>
  );
}
