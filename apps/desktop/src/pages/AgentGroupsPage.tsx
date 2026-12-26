// Agent Groups page — lists, creates, and manages agent collaboration groups.

import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';
import {
  Avatar,
  Button,
  Card,
  Dialog,
  Empty,
  Flex,
  Form,
  FormField,
  FormValidationError,
  Popconfirm,
  Select,
  Tag,
  TextArea,
  TextField,
  createFormController,
  type Tone,
} from '@peers-touch/ui';
import { Plus, Trash2, UserPlus, Users } from 'lucide-react';

import { useAgentGroupsStore, type AgentGroup, type OrchestrationMode } from '../store/agentGroups';
import { PageColumn } from '../layout/PageColumn';
import { useAgentStore } from '../store/agent';

interface CreateFormValues {
  name: string;
  description: string;
  orchestrationMode: OrchestrationMode;
}

const MODE_TONE_MAP: Record<OrchestrationMode, Tone> = {
  sequential: 'info',
  parallel: 'success',
  router: 'warning',
};

function OrchestrationModeBadge({ mode }: { mode: OrchestrationMode }) {
  const { t } = useTranslation('agent');
  return (
    <Tag tone={MODE_TONE_MAP[mode]}>
      {t(`agent.groups.mode.${mode}`)}
    </Tag>
  );
}

function MemberPicker({
  groupId,
  existingMemberIds,
}: {
  groupId: string;
  existingMemberIds: string[];
}) {
  const { t } = useTranslation('agent');
  const agents = useAgentStore((s) => s.agents);
  const addMember = useAgentGroupsStore((s) => s.addMember);
  const [visible, setVisible] = useState(false);

  const availableAgents = agents.filter((a) => !existingMemberIds.includes(a.id));

  return (
    <>
      <Button
        actionId={`groups.add-member.${groupId}`}
        density="compact"
        leading={<UserPlus size={14} />}
        availability={availableAgents.length === 0
          ? { kind: 'disabled', reason: t('agent.groups.empty') }
          : undefined}
        onActivate={() => setVisible(true)}
      >
        {t('agent.groups.addMember')}
      </Button>
      <Dialog
        title={t('agent.groups.addMember')}
        open={visible}
        onDismiss={() => setVisible(false)}
      >
        <Flex gap={8}>
          {availableAgents.map((agent) => (
            <Flex
              key={agent.id}
              direction="row"
              align="center"
              gap={12}
              style={{ padding: '8px 12px', borderRadius: 6, cursor: 'pointer' }}
              onClick={() => {
                addMember(groupId, agent.id);
                setVisible(false);
              }}
            >
              <Avatar
                size={32}
                source={agent.avatar || undefined}
                name={agent.title || agent.name}
              >
                {agent.title?.[0] || agent.name[0]}
              </Avatar>
              <Flex>
                <span style={{ fontWeight: 500 }}>{agent.title || agent.name}</span>
                {agent.description && (
                  <span style={{ fontSize: 12, opacity: 0.6 }}>{agent.description}</span>
                )}
              </Flex>
            </Flex>
          ))}
          {availableAgents.length === 0 && (
            <Empty icon={<UserPlus size={24} />} description={t('agent.groups.empty')} />
          )}
        </Flex>
      </Dialog>
    </>
  );
}

function GroupCard({ group }: { group: AgentGroup }) {
  const { t } = useTranslation('agent');
  const agents = useAgentStore((s) => s.agents);
  const deleteGroup = useAgentGroupsStore((s) => s.deleteGroup);
  const removeMember = useAgentGroupsStore((s) => s.removeMember);
  const [expanded, setExpanded] = useState(false);

  const memberAgents = group.memberAgentIds
    .map((id) => agents.find((a) => a.id === id))
    .filter(Boolean);

  return (
    <Card
      onClick={() => setExpanded(!expanded)}
      style={{ marginBottom: 12 }}
      contentStyle={{ padding: '16px 20px' }}
    >
      <Flex gap={12}>
        {/* Header */}
        <Flex direction="row" align="center" justify="space-between">
          <Flex direction="row" align="center" gap={12}>
            <Users size={20} style={{ color: 'var(--pt-primary)' }} />
            <Flex>
              <span style={{ fontWeight: 600, fontSize: 15 }}>{group.name}</span>
              {group.description && (
                <span style={{ fontSize: 12, opacity: 0.6 }}>{group.description}</span>
              )}
            </Flex>
          </Flex>
          <Flex direction="row" align="center" gap={8}>
            <OrchestrationModeBadge mode={group.orchestrationMode} />
            <Tag>{t('agent.groups.members')}: {group.memberAgentIds.length}</Tag>
            <Popconfirm
              actionId={`groups.delete.${group.id}`}
              title={t('agent.groups.deleteConfirm')}
              confirmLabel={t('agent.groups.delete')}
              cancelLabel={t('agent.common.cancel')}
              onConfirm={() => deleteGroup(group.id)}
            >
              <Button
                actionId={`groups.delete-trigger.${group.id}`}
                density="compact"
                tone="danger"
                leading={<Trash2 size={14} />}
                onActivate={(event) => event.stopPropagation()}
              />
            </Popconfirm>
          </Flex>
        </Flex>

        {/* Expanded member list */}
        {expanded && (
          <Flex gap={8} style={{ marginTop: 8 }}>
            {memberAgents.map((agent) => {
              if (!agent) return null;
              return (
                <Flex
                  key={agent.id}
                  direction="row"
                  align="center"
                  justify="space-between"
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    background: 'var(--pt-subtle)',
                  }}
                >
                  <Flex direction="row" align="center" gap={8}>
                    <Avatar
                      size={24}
                      source={agent.avatar || undefined}
                      name={agent.title || agent.name}
                    >
                      {agent.title?.[0] || agent.name[0]}
                    </Avatar>
                    <span>{agent.title || agent.name}</span>
                  </Flex>
                  <Button
                    actionId={`groups.remove-member.${group.id}.${agent.id}`}
                    density="compact"
                    emphasis="quiet"
                    tone="danger"
                    leading={<Trash2 size={14} />}
                    onActivate={(event) => {
                      event.stopPropagation();
                      removeMember(group.id, agent.id);
                    }}
                  >
                    {t('agent.groups.removeMember')}
                  </Button>
                </Flex>
              );
            })}
            <MemberPicker groupId={group.id} existingMemberIds={group.memberAgentIds} />
          </Flex>
        )}
      </Flex>
    </Card>
  );
}

export function AgentGroupsPage() {
  const { t } = useTranslation('agent');
  const groups = useAgentGroupsStore((s) => s.groups);
  const loadGroups = useAgentGroupsStore((s) => s.loadGroups);
  const createGroup = useAgentGroupsStore((s) => s.createGroup);
  const loadAgents = useAgentStore((s) => s.loadAgents);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [form] = useState(() => createFormController<CreateFormValues>({
    name: '',
    description: '',
    orchestrationMode: 'sequential',
  }));

  useEffect(() => {
    loadGroups();
    loadAgents();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const resetForm = useCallback(() => {
    form.reset({ name: '', description: '', orchestrationMode: 'sequential' });
  }, [form]);

  const closeCreate = useCallback(() => {
    resetForm();
    setCreateModalOpen(false);
  }, [resetForm]);

  const handleCreate = useCallback(async () => {
    let values: CreateFormValues;
    try {
      values = await form.validate();
    } catch (error) {
      if (error instanceof FormValidationError) return;
      throw error;
    }
    createGroup({
      name: values.name,
      description: values.description || '',
      orchestrationMode: values.orchestrationMode,
    });
    resetForm();
    setCreateModalOpen(false);
  }, [form, createGroup, resetForm]);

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
          {t('agent.groups.title')}
        </h2>
        <Button actionId="groups.create" emphasis="primary" leading={<Plus size={14} />} onActivate={() => setCreateModalOpen(true)}>
          {t('agent.groups.create')}
        </Button>
      </Flex></WindowDragRegion>

      {/* Group list */}
      {groups.length === 0 ? (
        <Empty
          icon={<Users size={24} />}
          description={t('agent.groups.empty')}
          action={
            <Button
              actionId="groups.create.empty"
              emphasis="primary"
              leading={<Plus size={14} />}
              onActivate={() => setCreateModalOpen(true)}
            >
              {t('agent.groups.create')}
            </Button>
          }
          style={{ padding: '72px 16px' }}
        />
      ) : (
        groups.map((group) => <GroupCard key={group.id} group={group} />)
      )}

      {/* Create dialog */}
      <Dialog
        title={t('agent.groups.create')}
        open={createModalOpen}
        onDismiss={closeCreate}
        footer={(
          <>
            <Button actionId="groups.create.cancel" emphasis="secondary" onActivate={closeCreate}>
              {t('agent.common.cancel')}
            </Button>
            <Button actionId="groups.create.submit" emphasis="primary" onActivate={() => void handleCreate()}>
              {t('agent.settings.save')}
            </Button>
          </>
        )}
      >
        <Form controller={form}>
          <Flex gap={12}>
            <FormField
              name="name"
              label={t('agent.groups.name')}
              rules={[{ required: true, message: t('agent.groups.name') }]}
              required
            >
              <TextField />
            </FormField>
            <FormField name="description" label={t('agent.groups.description')}>
              <TextArea minimumRows={2} />
            </FormField>
            <FormField name="orchestrationMode" label={t('agent.groups.mode')}>
              <Select<OrchestrationMode>
                options={[
                  { value: 'sequential', label: t('agent.groups.mode.sequential') },
                  { value: 'parallel', label: t('agent.groups.mode.parallel') },
                  { value: 'router', label: t('agent.groups.mode.router') },
                ]}
              />
            </FormField>
          </Flex>
        </Form>
      </Dialog>
      </PageColumn>
    </Flex>
  );
}
