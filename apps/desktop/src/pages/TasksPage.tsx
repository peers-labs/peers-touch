// Tasks page — lists, creates, and manages agent tasks with filtering.

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';
import {
  Button,
  Card,
  Checkbox,
  Empty,
  Flex,
  Popconfirm,
  Progress,
  Segmented,
  Tag,
  TextField,
  type Tone,
} from '@peers-touch/ui';
import {
  AlertTriangle,
  Check,
  Clock,
  ListChecks,
  Minus,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';

import { useTaskStore, type AgentTask, type TaskStatus, type TaskPriority } from '../store/tasks';
import { useAgentStore } from '../store/agent';
import { PageColumn } from '../layout/PageColumn';
import { CreateTaskDialog } from '../components/agent/CreateTaskDialog';

type FilterTab = 'all' | 'active' | 'completed';

const STATUS_ICON_MAP: Record<TaskStatus, React.ReactNode> = {
  pending: <Clock size={12} />,
  running: <Play size={12} />,
  paused: <Pause size={12} />,
  completed: <Check size={12} />,
  failed: <AlertTriangle size={12} />,
  cancelled: <Minus size={12} />,
};

const STATUS_TONE_MAP: Record<TaskStatus, Tone> = {
  pending: 'neutral',
  running: 'info',
  paused: 'warning',
  completed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
};

function StatusBadge({ status }: { status: TaskStatus }) {
  const { t } = useTranslation('agent');
  return (
    <Tag leading={STATUS_ICON_MAP[status]} tone={STATUS_TONE_MAP[status]}>
      {t(`agent.tasks.status.${status}`)}
    </Tag>
  );
}

const PRIORITY_TONE_MAP: Record<TaskPriority, Tone> = {
  low: 'success',
  medium: 'warning',
  high: 'danger',
};

function PriorityIndicator({ priority }: { priority: TaskPriority }) {
  const { t } = useTranslation('agent');
  return (
    <Tag tone={PRIORITY_TONE_MAP[priority]}>
      {t(`agent.tasks.priority.${priority}`)}
    </Tag>
  );
}

function TaskCard({ task }: { task: AgentTask }) {
  const { t } = useTranslation('agent');
  const agents = useAgentStore((s) => s.agents);
  const startTask = useTaskStore((s) => s.startTask);
  const pauseTask = useTaskStore((s) => s.pauseTask);
  const cancelTask = useTaskStore((s) => s.cancelTask);
  const deleteTask = useTaskStore((s) => s.deleteTask);
  const addSubtask = useTaskStore((s) => s.addSubtask);
  const completeSubtask = useTaskStore((s) => s.completeSubtask);

  const [expanded, setExpanded] = useState(false);
  const [subtaskInput, setSubtaskInput] = useState('');

  const agent = agents.find((a) => a.id === task.agentId);
  const agentName = agent?.title || agent?.name || task.agentId;

  const canStart = task.status === 'pending' || task.status === 'paused';
  const canPause = task.status === 'running';
  const canCancel = task.status === 'pending' || task.status === 'running' || task.status === 'paused';

  const handleAddSubtask = useCallback(() => {
    const trimmed = subtaskInput.trim();
    if (!trimmed) return;
    addSubtask(task.id, trimmed);
    setSubtaskInput('');
  }, [subtaskInput, addSubtask, task.id]);

  return (
    <Card
      onClick={() => setExpanded(!expanded)}
      style={{ marginBottom: 12 }}
      contentStyle={{ padding: '16px 20px' }}
    >
      <Flex gap={12}>
        {/* Header row */}
        <Flex direction="row" align="center" justify="space-between">
          <Flex direction="row" align="center" gap={12} style={{ flex: 1, minWidth: 0 }}>
            <Flex style={{ minWidth: 0, flex: 1 }}>
              <span style={{ fontWeight: 600, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {task.title}
              </span>
              <span style={{ fontSize: 12, opacity: 0.6 }}>{agentName}</span>
            </Flex>
          </Flex>
          <Flex direction="row" align="center" gap={8} style={{ flexShrink: 0 }}>
            <PriorityIndicator priority={task.priority} />
            <StatusBadge status={task.status} />
          </Flex>
        </Flex>

        {/* Progress bar */}
        {(task.status === 'running' || task.subtasks.length > 0) && (
          <Progress
            value={task.progress}
            tone={task.status === 'failed' ? 'danger' : task.status === 'completed' ? 'success' : 'neutral'}
            showValue={false}
          />
        )}

        {/* Expanded details */}
        {expanded && (
          <Flex gap={12} style={{ marginTop: 4 }} onClick={(e) => e.stopPropagation()}>
            {/* Description */}
            {task.description && (
              <Flex style={{ padding: '8px 12px', borderRadius: 6, background: 'var(--pt-subtle)' }}>
                <span style={{ fontSize: 13, lineHeight: 1.6 }}>{task.description}</span>
              </Flex>
            )}

            {/* Linked topic */}
            {task.topicKey && (
              <Flex direction="row" align="center" gap={8}>
                <span style={{ fontSize: 12, fontWeight: 500 }}>{t('agent.tasks.linkedTopic')}:</span>
                <Tag>{task.topicKey}</Tag>
              </Flex>
            )}

            {/* Result */}
            {task.result && (
              <Flex style={{ padding: '8px 12px', borderRadius: 6, background: 'var(--pt-success-subtle)' }}>
                <span style={{ fontSize: 12, fontWeight: 500, marginBottom: 4 }}>{t('agent.tasks.result')}:</span>
                <span style={{ fontSize: 13 }}>{task.result}</span>
              </Flex>
            )}

            {/* Error */}
            {task.error && (
              <Flex style={{ padding: '8px 12px', borderRadius: 6, background: 'var(--pt-danger-subtle)' }}>
                <span style={{ fontSize: 13, color: 'var(--pt-danger)' }}>{task.error}</span>
              </Flex>
            )}

            {/* Subtasks */}
            {task.subtasks.length > 0 && (
              <Flex gap={6}>
                <span style={{ fontSize: 12, fontWeight: 500 }}>{t('agent.tasks.subtasks')}:</span>
                {task.subtasks.map((sub) => (
                  <Flex key={sub.id} direction="row" align="center" gap={8} style={{ paddingLeft: 8 }}>
                    <Checkbox
                      checked={sub.status === 'completed'}
                      onCheckedChange={() => {
                        if (sub.status !== 'completed') {
                          completeSubtask(task.id, sub.id);
                        }
                      }}
                    />
                    <span style={{ fontSize: 13, textDecoration: sub.status === 'completed' ? 'line-through' : undefined, opacity: sub.status === 'completed' ? 0.6 : 1 }}>
                      {sub.title}
                    </span>
                  </Flex>
                ))}
              </Flex>
            )}

            {/* Add subtask */}
            <Flex direction="row" align="center" gap={8}>
              <TextField
                density="compact"
                placeholder={t('agent.tasks.addSubtask')}
                value={subtaskInput}
                onChange={(e) => setSubtaskInput(e.target.value)}
                onEnter={handleAddSubtask}
                style={{ flex: 1 }}
              />
              <Button
                actionId={`tasks.add-subtask.${task.id}`}
                density="compact"
                availability={!subtaskInput.trim() ? { kind: 'disabled', reason: t('agent.tasks.addSubtask') } : undefined}
                onActivate={handleAddSubtask}
              >
                {t('agent.tasks.addSubtask')}
              </Button>
            </Flex>

            {/* Actions */}
            <Flex direction="row" align="center" gap={8} style={{ marginTop: 4 }}>
              {canStart && (
                <Button actionId={`tasks.start.${task.id}`} density="compact" leading={<Play size={14} />} onActivate={() => startTask(task.id)}>
                  {t('agent.tasks.start')}
                </Button>
              )}
              {canPause && (
                <Button actionId={`tasks.pause.${task.id}`} density="compact" leading={<Pause size={14} />} onActivate={() => pauseTask(task.id)}>
                  {t('agent.tasks.pause')}
                </Button>
              )}
              {canCancel && (
                <Button actionId={`tasks.cancel.${task.id}`} density="compact" leading={<Square size={14} />} onActivate={() => cancelTask(task.id)}>
                  {t('agent.tasks.cancel')}
                </Button>
              )}
              <Popconfirm
                actionId={`tasks.delete.${task.id}`}
                title={t('agent.tasks.deleteConfirm')}
                confirmLabel={t('agent.tasks.delete')}
                cancelLabel={t('agent.common.cancel')}
                onConfirm={() => deleteTask(task.id)}
              >
                <Button
                  actionId={`tasks.delete-trigger.${task.id}`}
                  density="compact"
                  tone="danger"
                  leading={<Trash2 size={14} />}
                >
                  {t('agent.tasks.delete')}
                </Button>
              </Popconfirm>
            </Flex>
          </Flex>
        )}
      </Flex>
    </Card>
  );
}

export function TasksPage() {
  const { t } = useTranslation('agent');
  const tasks = useTaskStore((s) => s.tasks);
  const loadTasks = useTaskStore((s) => s.loadTasks);

  const [filter, setFilter] = useState<FilterTab>('all');
  const [createModalOpen, setCreateModalOpen] = useState(false);

  useEffect(() => {
    loadTasks();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredTasks = useMemo(() => {
    switch (filter) {
      case 'active':
        return tasks.filter((t) => t.status === 'pending' || t.status === 'running' || t.status === 'paused');
      case 'completed':
        return tasks.filter((t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled');
      default:
        return tasks;
    }
  }, [tasks, filter]);

  const filterOptions = useMemo<{ label: string; value: FilterTab }[]>(() => [
    { label: t('agent.tasks.all'), value: 'all' },
    { label: t('agent.tasks.active'), value: 'active' },
    { label: t('agent.tasks.completed'), value: 'completed' },
  ], [t]);

  const emptyDescription = filter === 'active' ? t('agent.tasks.noActive') : t('agent.tasks.empty');

  return (
    <Flex
      style={{
        height: '100%',
        padding: '8px 0 24px',
        overflow: 'auto',
        background: 'var(--pt-frame)',
      }}
    >
      <PageColumn tier="standard">
      {/* Page header */}
      <WindowDragRegion><Flex direction="row" align="center" justify="space-between" style={{ marginBottom: 20 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>
          {t('agent.tasks.title')}
        </h2>
        <Button actionId="tasks.create" emphasis="primary" leading={<Plus size={14} />} onActivate={() => setCreateModalOpen(true)}>
          {t('agent.tasks.create')}
        </Button>
      </Flex></WindowDragRegion>

      {/* Filter tabs */}
      <Flex style={{ marginBottom: 16 }}>
        <Segmented<FilterTab>
          options={filterOptions}
          value={filter}
          onValueChange={setFilter}
        />
      </Flex>

      {/* Task list */}
      {filteredTasks.length === 0 ? (
        <Empty
          icon={<ListChecks size={24} />}
          description={emptyDescription}
          action={
            <Button actionId="tasks.create.empty" emphasis="primary" leading={<Plus size={14} />} onActivate={() => setCreateModalOpen(true)}>
              {t('agent.tasks.create')}
            </Button>
          }
          style={{ padding: '72px 16px' }}
        />
      ) : (
        [...filteredTasks]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((task) => <TaskCard key={task.id} task={task} />)
      )}

      {/* Create dialog */}
      <CreateTaskDialog
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
      />
      </PageColumn>
    </Flex>
  );
}
