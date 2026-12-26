import { useEffect, useState } from 'react';
import { Button, Dialog, Flex, Icon, Menu, TextField } from '@peers-touch/ui';
import { ExecutionSpaceSelect } from '@peers-touch/ui-composite';
import { makeTranslate, usePrefs } from '../../prefs';
import type { AgentRecord } from '../types';
import { AgentMark } from '../AgentMark';
import { WORKSPACE_CHOICES } from '../conversation/composer-data';

/**
 * Task creation dialog. The FIRST decision is which agent owns/executes the
 * task: 小派 first, then pinned + most-recently-used (the caller passes the
 * ranked list). The task then needs a goal and a required working directory;
 * directory/sandbox reuses the same {@link ExecutionSpaceSelect} as the
 * composer so the grant list, labels and check state stay one source of truth.
 */
export interface NewTaskDialogProps {
  open: boolean;
  onDismiss: () => void;
  onSubmit: (title: string, workspaceId: string, agentId: string) => void;
  /** Ranked agents; the first entry is the default (小派). */
  agents: readonly AgentRecord[];
  defaultAgentId?: string;
}

export function NewTaskDialog({ open, onDismiss, onSubmit, agents, defaultAgentId }: NewTaskDialogProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [agentId, setAgentId] = useState('');
  const [title, setTitle] = useState('');
  const [workspaceId, setWorkspaceId] = useState<string>('workspace-local');

  useEffect(() => {
    if (open) {
      setAgentId(defaultAgentId ?? agents[0]?.id ?? '');
      setTitle('');
      setWorkspaceId('workspace-local');
    }
  }, [open, defaultAgentId, agents]);

  const selectedAgent = agents.find(agent => agent.id === agentId) ?? agents[0];
  const trimmed = title.trim();
  const canSubmit = trimmed.length > 0 && Boolean(workspaceId) && Boolean(selectedAgent);
  const selectedSpace = WORKSPACE_CHOICES.find(choice => choice.id === workspaceId);

  const submit = () => {
    if (!canSubmit || !selectedAgent) return;
    onSubmit(trimmed, workspaceId, selectedAgent.id);
  };

  return (
    <Dialog
      open={open}
      title={t('agent.workTree.newTaskTitle')}
      width={460}
      closeLabel={t('agent.common.cancel')}
      onDismiss={onDismiss}
      footer={(
        <Flex direction="row" gap={8} justify="flex-end">
          <Button actionId="agent.new-task.cancel" emphasis="quiet"
            label={t('agent.common.cancel')} onActivate={onDismiss} />
          <Button actionId="agent.new-task.confirm" emphasis="primary"
            label={t('agent.workTree.createTask')}
            availability={canSubmit ? undefined : { kind: 'disabled', reason: t('agent.workTree.taskGoalRequired') }}
            onActivate={submit} />
        </Flex>
      )}
    >
      <Flex direction="column" gap={12}>
        <div className="pa-newtask-field">
          <span className="pa-newtask-label" id="pa-newtask-agent-label">{t('agent.workTree.taskAgent')}</span>
          <Menu
            placement="bottom"
            label={t('agent.workTree.taskAgent')}
            actions={agents.map(agent => ({
              id: `agent-pick-${agent.id}`,
              label: agent.name,
              leading: <AgentMark agent={agent} size={18} />,
              onActivate: () => setAgentId(agent.id),
            }))}
          >
            <button
              type="button"
              className="pa-agent-select"
              aria-labelledby="pa-newtask-agent-label pa-agent-select-value"
              data-agent-selected={selectedAgent?.id}
            >
              {selectedAgent && <AgentMark agent={selectedAgent} size={20} />}
              <span className="pa-agent-select__value" id="pa-agent-select-value">{selectedAgent?.name ?? '—'}</span>
              <Icon iconId="chevron-down" size={14} className="pa-agent-select__chevron" />
            </button>
          </Menu>
        </div>
        <div className="pa-newtask-field">
          <span className="pa-newtask-label" id="pa-newtask-goal-label">{t('agent.workTree.taskGoal')}</span>
          <TextField
            aria-labelledby="pa-newtask-goal-label"
            placeholder={t('agent.workTree.taskGoalPlaceholder')}
            value={title}
            onValueChange={setTitle}
            autoFocus
          />
        </div>
        <div className="pa-newtask-field">
          <span className="pa-newtask-label" id="pa-newtask-dir-label">{t('agent.workTree.taskDir')}</span>
          <ExecutionSpaceSelect
            value={workspaceId}
            choices={WORKSPACE_CHOICES}
            onChange={setWorkspaceId}
            label={t('agent.workTree.taskDir')}
            showDetail
            fullWidth
          />
          {selectedSpace?.detail && (
            <span className="pa-newtask-dir-hint" title={selectedSpace.detail}>{selectedSpace.detail}</span>
          )}
        </div>
      </Flex>
    </Dialog>
  );
}
