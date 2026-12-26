/**
 * Agent Pilot — Issue card (draggable)
 */
import { useDraggable } from '@dnd-kit/core';
import { Card, Tag, type Tone } from '@peers-touch/ui';
import type { Issue } from '../types';

interface Props {
  issue: Issue;
  onClick?: () => void;
}

const priorityTone: Record<string, Tone> = {
  low: 'neutral',
  medium: 'info',
  high: 'warning',
  urgent: 'danger',
};

export function IssueCard({ issue, onClick }: Props) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: issue.id,
    data: { issue, statusId: issue.status_id },
  });

  return (
    <Card
      ref={setNodeRef}
      flat
      appearance="contained"
      style={{
        marginBottom: 8,
        cursor: 'grab',
        opacity: isDragging ? 0.5 : 1,
        borderColor: isDragging ? 'var(--pt-primary)' : undefined,
      }}
      {...attributes}
      {...listeners}
      onClick={onClick}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <span
          style={{
            fontSize: 11,
            color: 'var(--pt-secondary)',
            flexShrink: 0,
          }}
        >
          {issue.simple_id}
        </span>
        <span style={{ flex: 1, fontWeight: 500 }}>{issue.title}</span>
        {issue.priority && (
          <Tag tone={priorityTone[issue.priority] ?? 'neutral'} style={{ fontSize: 10 }}>
            {issue.priority}
          </Tag>
        )}
      </div>
      {issue.description && (
        <div
          style={{
            marginTop: 4,
            fontSize: 12,
            color: 'var(--pt-secondary)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {issue.description}
        </div>
      )}
    </Card>
  );
}
