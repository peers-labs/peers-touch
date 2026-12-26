import { AgentTopicRail } from '@peers-touch/ui-composite';
import { compareAgentTaskPlacement } from '@peers-touch/client-chat-core/agent-task-placement';
import { makeTranslate, usePrefs } from '../prefs';
import type { TopicRecord } from './types';

/** Prototype-only data and translation adapter. Presentation lives in UI. */
export function TopicRail({
  topics, selectedTopicId, collapsed, fullWidth, hideCreateAndSearch, onToggle, onSelect, onNewTopic, onRename, onPin, onDelete,
}: {
  topics: readonly TopicRecord[];
  selectedTopicId: string | null;
  collapsed: boolean;
  fullWidth: boolean;
  hideCreateAndSearch?: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onNewTopic: () => void;
  onRename: (id: string, title: string) => void;
  onPin: (id: string, pinned: boolean) => void;
  onDelete: (ids: readonly string[]) => void;
}) {
  const t = makeTranslate(usePrefs().locale);
  return <AgentTopicRail
    topicCount={topics.length} topics={topics.map(topic => ({
      id: topic.id, title: topic.title, pinned: topic.pinned,
      createdAt: topic.createdAt ?? topic.updatedAt, sortOrder: topic.sortOrder,
    }))}
    t={(key, vars) => t(key as Parameters<typeof t>[0], vars)}
    comparePlacement={compareAgentTaskPlacement}
    selectedTopicId={selectedTopicId} collapsed={collapsed} fullWidth={fullWidth}
    // The inline navigation body is a flex column: fill it while retaining the
    // rail's own collapse dock. The Drawer uses fullWidth (fill + dock hidden).
    fill={!collapsed && !fullWidth}
    hideCreateAndSearch={hideCreateAndSearch}
    onToggle={onToggle} onSelect={onSelect} onNewTopic={onNewTopic}
    onRename={onRename} onPin={onPin} onDelete={onDelete}
  />;
}
