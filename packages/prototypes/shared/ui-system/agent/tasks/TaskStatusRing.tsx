import { Icon } from '@peers-touch/ui';
import type { TaskStatus } from './task-types';

export const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; tone: 'warning' | 'info' | 'success' | 'danger' | 'neutral' | 'muted'; ring: string }
> = {
  waiting_user: { label: '等你决策', tone: 'warning', ring: 'var(--pt-warning)' },
  waiting_approval: { label: '待批准', tone: 'info', ring: 'var(--pt-secondary)' },
  active: { label: '进行中', tone: 'success', ring: 'var(--pt-accent)' },
  blocked: { label: '受阻', tone: 'danger', ring: 'var(--pt-danger)' },
  planned: { label: '计划中', tone: 'neutral', ring: 'var(--pt-muted)' },
  done: { label: '已完成', tone: 'success', ring: 'var(--pt-accent)' },
  cancelled: { label: '已取消', tone: 'muted', ring: 'var(--pt-muted)' },
};

export function TaskStatusRing({ progress, status, size = 36 }: {
  progress: number;
  status: TaskStatus;
  size?: number;
}) {
  const stroke = 3.4;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, progress)) / 100);
  const color = TASK_STATUS_META[status].ring;
  return (
    <span className="pa-task-ring" style={{ width: size, height: size }} data-pt-task-ring={status}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--pt-border)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="pa-task-ring__label">
        {status === 'done'
          ? <Icon iconId="check" size={14} />
          : `${Math.round(progress)}%`}
      </span>
    </span>
  );
}
