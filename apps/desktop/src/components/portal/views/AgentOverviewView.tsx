import { BotOff, Settings, MessageSquare } from 'lucide-react';
import {
  Flex,
  Button,
  Descriptions,
  Empty,
  Text,
} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { AgentIconTile } from '../../agent/AgentIconTile';
import { useAgentStore } from '../../../store/agent';
import { useChatStore } from '../../../store/chat';
import { useAgentTopicStore } from '../../../store/agentTopics';

interface AgentOverviewViewProps {
  agentId: string;
}

export function AgentOverviewView({ agentId }: AgentOverviewViewProps) {
  const { t } = useTranslation('agent');
  const agents = useAgentStore((s) => s.agents);
  const messages = useChatStore((s) => s.messages);
  const getTopicsForAgent = useAgentTopicStore((s) => s.getTopicsForAgent);

  const agent = agents.find((a) => a.id === agentId || a.name === agentId);

  if (!agent) {
    return (
      <Flex align="center" justify="center" style={{ height: '100%', padding: 32 }}>
        <Empty icon={<BotOff size={28} />} description={t('agent.profile.notFound')} />
      </Flex>
    );
  }

  const totalTopics = getTopicsForAgent(agentId).length;
  const totalMessages = messages.length;

  // Truncate system prompt for preview
  const systemPromptPreview = agent.systemPrompt
    ? agent.systemPrompt.length > 200
      ? `${agent.systemPrompt.slice(0, 200)}...`
      : agent.systemPrompt
    : '';

  return (
    <Flex gap={20}>
      {/* Agent identity header */}
      <Flex direction="row" align="center" gap={12} style={{ padding: '4px 0' }}>
        <AgentIconTile agent={agent} size={48} />
        <Flex style={{ flex: 1, minWidth: 0 }}>
          <Text strong style={{ fontSize: 16 }}>
            {agent.title || agent.name}
          </Text>
          {agent.description && (
            <Text tone="secondary" style={{ fontSize: 12 }}>
              {agent.description}
            </Text>
          )}
        </Flex>
      </Flex>

      {/* Model info */}
      {agent.model && (
        <Flex
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--pt-radius-sm)',
            background: 'var(--pt-surface)',
          }}
        >
          <Text tone="secondary" style={{ fontSize: 11, marginBottom: 4 }}>
            {t('agent.profile.defaultModel')}
          </Text>
          <Text style={{ fontSize: 13 }}>
            {agent.model}
          </Text>
        </Flex>
      )}

      {/* System prompt preview */}
      {systemPromptPreview && (
        <Flex
          style={{
            padding: '10px 12px',
            borderRadius: 'var(--pt-radius-sm)',
            background: 'var(--pt-surface)',
          }}
        >
          <Text tone="secondary" style={{ fontSize: 11, marginBottom: 4 }}>
            {t('agent.working.systemPrompt')}
          </Text>
          <Text tone="secondary" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>
            {systemPromptPreview}
          </Text>
        </Flex>
      )}

      {/* Stats */}
      <Descriptions
        columns={2}
        items={[
          {
            id: 'topics',
            label: t('agent.working.totalTopics'),
            content: totalTopics,
          },
          {
            id: 'messages',
            label: t('agent.working.totalMessages'),
            content: totalMessages,
          },
        ]}
      />

      {/* Quick actions */}
      <Flex direction="row" gap={8}>
        <Button
          actionId="agent-overview.edit-settings"
          density="compact"
          leading={<Settings size={14} />}
          onActivate={() => {
            const store = useAgentStore.getState();
            store.setAgentSurface(agent.name, 'profile');
          }}
        >
          {t('agent.profile.editSettings')}
        </Button>
        <Button
          actionId="agent-overview.start-conversation"
          emphasis="primary"
          density="compact"
          leading={<MessageSquare size={14} />}
          onActivate={() => {
            const store = useAgentStore.getState();
            store.setSelectedAgent(agent.name);
            store.setAgentSurface(agent.name, 'chat');
          }}
        >
          {t('agent.profile.startConversation')}
        </Button>
      </Flex>
    </Flex>
  );
}
