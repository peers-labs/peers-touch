import {
  api,
  type Session,
  type Message,
  type AgentConversation,
} from './desktop_api';

export type { Session, Message };

export class ChatService {
  projectConversation(conversation: AgentConversation): Session {
    return {
      id: conversation.conversation_id, key: conversation.conversation_id,
      agent_name: conversation.agent_id, title: conversation.title,
      ...(conversation.task_id ? { task_id: conversation.task_id } : {}),
      message_count: 0, model_override: conversation.model_name,
      provider_override: conversation.provider_id,
      execution_selection: conversation.execution_selection,
      created_at: conversation.created_at,
      updated_at: conversation.updated_at,
      pinned: conversation.meta?.pinned === 'true',
      favorite: conversation.meta?.favorite === 'true',
      sort_order: conversation.meta?.sort_order,
      version: conversation.version,
    };
  }

  async listAgentSessions(agentId: string): Promise<Session[]> {
    const conversations = await api.listAgentConversations(agentId, { pageSize: 200 });
    return conversations.map(conversation => this.projectConversation(conversation));
  }

  async deleteSession(key: string): Promise<{ ok: boolean }> {
    return this.deleteSessions([key]);
  }

  async deleteSessions(keys: string[]): Promise<{ ok: boolean }> {
    const conversations = await Promise.all(keys.map((key) => api.getAgentConversation(key)));
    return api.deleteAgentConversations(conversations.map((conversation) => ({
      conversation_id: conversation.conversation_id,
      expected_version: conversation.version,
    })));
  }

  async renameSession(key: string, title: string): Promise<{ ok: boolean; title: string }> {
    const conversation = await api.getAgentConversation(key);
    await api.updateAgentConversation({
      conversation_id: key,
      expected_version: conversation.version,
      title,
    });
    return { ok: true, title };
  }

  async smartRenameSession(key: string): Promise<{ ok: boolean; title: string }> {
    const messages = await api.listAgentConversationMessages({ conversation_id: key, limit: 200 });
    const title = messages.messages[messages.messages.length - 1]?.content?.trim().slice(0, 28) || 'New Chat';
    return this.renameSession(key, title);
  }

  async getMessages(sessionKey: string): Promise<Message[]> {
    const result = await api.listAgentConversationMessages({ conversation_id: sessionKey, limit: 200 });
    return result.messages.map((message) => ({
      id: message.message_id,
      role: message.role,
      content: message.content,
      created_at: message.created_at,
      updated_at: message.updated_at,
    }));
  }

}

export const chatService = new ChatService();
