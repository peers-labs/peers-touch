/**
 * Agent Pilot — Create/Edit Issue dialog
 */
import { useEffect } from 'react';
import {
  Dialog,
  Form,
  FormField,
  TextField,
  TextArea,
  Select,
  Button,
  useFormController,
  type FormController,
} from '@peers-touch/ui';
import type { Issue, ProjectStatus } from '../types';

interface Props {
  open: boolean;
  mode: 'create' | 'edit';
  statuses: ProjectStatus[];
  initial?: Partial<Issue>;
  defaultStatusId?: string;
  onOk: (values: { title: string; description?: string; status_id: string; priority?: string }) => Promise<void>;
  onCancel: () => void;
}

const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

interface IssueFormValues {
  title: string;
  description: string;
  status_id: string;
  priority: string | undefined;
}

export function IssueFormModal({
  open,
  mode,
  statuses,
  initial,
  defaultStatusId,
  onOk,
  onCancel,
}: Props) {
  const controller: FormController<IssueFormValues> = useFormController<IssueFormValues>({
    title: '',
    description: '',
    status_id: '',
    priority: undefined,
  });

  useEffect(() => {
    if (!open) return;
    controller.reset({
      title: initial?.title ?? '',
      description: initial?.description ?? '',
      status_id: initial?.status_id ?? defaultStatusId ?? statuses[0]?.id ?? '',
      priority: initial?.priority,
    });
  }, [open, initial, defaultStatusId, statuses, controller]);

  const handleOk = async () => {
    let values: IssueFormValues;
    try {
      values = await controller.validate();
    } catch {
      return;
    }
    await onOk({
      title: values.title,
      description: values.description || undefined,
      status_id: values.status_id,
      priority: values.priority || undefined,
    });
  };

  return (
    <Dialog
      open={open}
      title={mode === 'create' ? 'New Issue' : 'Edit Issue'}
      width={520}
      onDismiss={onCancel}
      footer={
        <>
          <Button actionId="issue-form.cancel" emphasis="secondary" onActivate={onCancel}>
            Cancel
          </Button>
          <Button
            actionId="issue-form.submit"
            emphasis="primary"
            onActivate={() => void handleOk()}
          >
            {mode === 'create' ? 'Create' : 'Save'}
          </Button>
        </>
      }
    >
      <Form controller={controller}>
        <FormField name="title" label="Title" rules={[{ required: true, message: 'Title is required' }]}>
          <TextField placeholder="Issue title" />
        </FormField>
        <FormField name="description" label="Description">
          <TextArea rows={3} placeholder="Optional description" />
        </FormField>
        <FormField name="status_id" label="Status" rules={[{ required: true, message: 'Status is required' }]}>
          <Select
            options={statuses.map((s) => ({ label: s.name, value: s.id }))}
            placeholder="Select status"
          />
        </FormField>
        <FormField name="priority" label="Priority">
          <Select
            clearable
            options={PRIORITIES.map((p) => ({ label: p, value: p }))}
            placeholder="Optional"
          />
        </FormField>
      </Form>
    </Dialog>
  );
}
