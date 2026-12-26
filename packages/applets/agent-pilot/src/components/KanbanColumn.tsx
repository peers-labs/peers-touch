/**
 * Agent Pilot — Kanban column (droppable)
 */
import { useDroppable } from '@dnd-kit/core';
import { Button, Tag } from '@peers-touch/ui';
import { Plus } from 'lucide-react';
import type { ProjectStatus, Issue } from '../types';
import { IssueCard } from './IssueCard';

interface Props {
  status: ProjectStatus;
  issues: Issue[];
  onAddIssue?: (statusId: string) => void;
  onIssueClick?: (issue: Issue) => void;
}

export function KanbanColumn({ status, issues, onAddIssue, onIssueClick }: Props) {
  const { setNodeRef, isOver } = useDroppable({
    id: status.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        flex: '0 0 280px',
        minWidth: 280,
        background: isOver ? 'var(--pt-primarySubtle)' : 'var(--pt-subtle)',
        borderRadius: 'var(--pt-radius-lg)',
        padding: 12,
        border: `2px dashed ${isOver ? 'var(--pt-primary)' : 'transparent'}`,
        transition: 'all 0.15s',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 12,
          paddingBottom: 8,
          borderBottom: '1px solid var(--pt-border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: status.color || 'var(--pt-primary)',
            }}
          />
          <span style={{ fontWeight: 600, fontSize: 14 }}>{status.name}</span>
          <Tag style={{ fontSize: 12 }}>{issues.length}</Tag>
        </div>
        {onAddIssue && (
          <Button
            actionId={`kanban.add-issue-${status.id}`}
            emphasis="quiet"
            density="compact"
            leading={<Plus size={14} />}
            aria-label="Add issue"
            onActivate={() => onAddIssue(status.id)}
          />
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: 40 }}>
        {issues.map((issue) => (
          <IssueCard
            key={issue.id}
            issue={issue}
            onClick={() => onIssueClick?.(issue)}
          />
        ))}
      </div>
    </div>
  );
}
