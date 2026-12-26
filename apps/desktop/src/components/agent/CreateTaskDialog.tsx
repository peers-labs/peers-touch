// Shared create-task dialog. The rail "+" and the Tasks management page must
// open the same form instead of one navigating to the other's empty state.

import { useCallback, useEffect, useState } from 'react';
import {
  Button,
  Dialog,
  Flex,
  Form,
  FormField,
  FormValidationError,
  Select,
  TextArea,
  TextField,
  createFormController,
} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import { useTaskStore, type TaskPriority } from '../../store/tasks';
import { useAgentStore } from '../../store/agent';

interface CreateFormValues {
  title: string;
  description: string;
  agentId: string;
  priority: TaskPriority;
}

interface CreateTaskDialogProps {
  open: boolean;
  onClose: () => void;
  defaultAgentId?: string;
}

const EMPTY_VALUES: CreateFormValues = {
  title: '',
  description: '',
  agentId: '',
  priority: 'medium',
};

export function CreateTaskDialog({ open, onClose, defaultAgentId }: CreateTaskDialogProps) {
  const { t } = useTranslation('agent');
  const createTask = useTaskStore((s) => s.createTask);
  const agents = useAgentStore((s) => s.agents);
  const loadAgents = useAgentStore((s) => s.loadAgents);
  const [form] = useState(() => createFormController<CreateFormValues>(EMPTY_VALUES));

  useEffect(() => {
    if (!open) return;
    void loadAgents();
    form.reset({ ...EMPTY_VALUES, agentId: defaultAgentId ?? '' });
  }, [open, defaultAgentId, form, loadAgents]);

  const close = useCallback(() => {
    form.reset(EMPTY_VALUES);
    onClose();
  }, [form, onClose]);

  const handleCreate = useCallback(async () => {
    let values: CreateFormValues;
    try {
      values = await form.validate();
    } catch (error) {
      if (error instanceof FormValidationError) return;
      throw error;
    }
    createTask({
      title: values.title,
      description: values.description || '',
      agentId: values.agentId,
      priority: values.priority,
    });
    form.reset(EMPTY_VALUES);
    onClose();
  }, [form, createTask, onClose]);

  return (
    <Dialog
      title={t('agent.tasks.create')}
      open={open}
      onDismiss={close}
      footer={(
        <>
          <Button actionId="tasks.create.cancel" emphasis="secondary" onActivate={close}>
            {t('agent.common.cancel')}
          </Button>
          <Button actionId="tasks.create.submit" emphasis="primary" onActivate={() => void handleCreate()}>
            {t('agent.settings.save')}
          </Button>
        </>
      )}
    >
      <Form controller={form}>
        <Flex gap={12}>
          <FormField
            name="title"
            label={t('agent.tasks.title')}
            rules={[{ required: true, message: t('agent.tasks.title') }]}
            required
          >
            <TextField />
          </FormField>
          <FormField name="description" label={t('agent.tasks.description')}>
            <TextArea minimumRows={3} />
          </FormField>
          <FormField
            name="agentId"
            label={t('agent.tasks.agent')}
            rules={[{ required: true, message: t('agent.tasks.selectAgent') }]}
            required
          >
            <Select
              options={agents.map((a) => ({
                value: a.id,
                label: a.title || a.name,
              }))}
              placeholder={t('agent.tasks.selectAgent')}
            />
          </FormField>
          <FormField name="priority" label={t('agent.tasks.priorityLabel')}>
            <Select<TaskPriority>
              options={[
                { value: 'low', label: t('agent.tasks.priority.low') },
                { value: 'medium', label: t('agent.tasks.priority.medium') },
                { value: 'high', label: t('agent.tasks.priority.high') },
              ]}
            />
          </FormField>
        </Flex>
      </Form>
    </Dialog>
  );
}
