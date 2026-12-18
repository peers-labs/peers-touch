import { useEffect, useState } from 'react';
import { Button, Dialog, ExecutionSpaceSelect, Flex, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../prefs';
import { WORKSPACE_CHOICES } from '../conversation/composer-data';

/**
 * Task creation dialog: a task is goal-oriented agent work and must be bound
 * to a working directory. Ordinary conversations bypass this (they run in the
 * implicit common space). Directory/sandbox choice reuses the same
 * {@link ExecutionSpaceSelect} the composer binds its execution space with,
 * so the grant list, labels and check state stay a single source of truth.
 */
export interface NewTaskDialogProps {
  open: boolean;
  onDismiss: () => void;
  onSubmit: (title: string, workspaceId: string) => void;
}

export function NewTaskDialog({ open, onDismiss, onSubmit }: NewTaskDialogProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [title, setTitle] = useState('');
  const [workspaceId, setWorkspaceId] = useState<string>('workspace-local');

  useEffect(() => {
    if (open) {
      setTitle('');
      setWorkspaceId('workspace-local');
    }
  }, [open]);

  const trimmed = title.trim();
  const canSubmit = trimmed.length > 0 && Boolean(workspaceId);
  const selectedSpace = WORKSPACE_CHOICES.find(choice => choice.id === workspaceId);

  const submit = () => {
    if (!canSubmit) return;
    onSubmit(trimmed, workspaceId);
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
