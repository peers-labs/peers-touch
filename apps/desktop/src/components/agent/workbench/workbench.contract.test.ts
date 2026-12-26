import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pageSource = readFileSync(
  new URL('../../../pages/AgentChatPage.tsx', import.meta.url),
  'utf8',
);
const sidebarSource = readFileSync(new URL('../../AgentSidebar.tsx', import.meta.url), 'utf8');
const chatSource = readFileSync(
  new URL('../../../pages/ChatPage.tsx', import.meta.url),
  'utf8',
);
const profileSource = readFileSync(
  new URL('../../../pages/AgentProfilePage.tsx', import.meta.url),
  'utf8',
);
const messageListSource = readFileSync(
  new URL('../../MessageList.tsx', import.meta.url),
  'utf8',
);
const topicRuntimeSource = readFileSync(
  new URL('../../../runtimes/agentTopicRuntime.ts', import.meta.url),
  'utf8',
);
const conversationRailSource = readFileSync(
  new URL('./ConversationRail.tsx', import.meta.url),
  'utf8',
);
const agentRailSource = readFileSync(
  new URL('./AgentRail.tsx', import.meta.url),
  'utf8',
);
const agentRailItemSource = readFileSync(
  new URL('./AgentRailItem.tsx', import.meta.url),
  'utf8',
);
const rosterRowSource = readFileSync(
  new URL('../../../../../../packages/ui/composite/src/agent/AgentRosterRow.tsx', import.meta.url),
  'utf8',
);
const agentProfileNavSource = readFileSync(
  new URL('../../../../../../packages/ui/composite/src/agent/AgentProfileNavigation.tsx', import.meta.url),
  'utf8',
);
const sharedTopicSource = readFileSync(
  new URL('../../../../../../packages/ui/composite/src/agent/AgentTopicRail.tsx', import.meta.url),
  'utf8',
);
const sharedTopicStyles = readFileSync(
  new URL('../../../../../../packages/ui/composite/src/agent/agent-topic-rail.css', import.meta.url),
  'utf8',
);

describe('Agent workbench ownership contract', () => {
  it('keeps AgentChatPage as a pure workbench renderer', () => {
    expect(pageSource).toContain('<AgentWorkbench');
    expect(pageSource).not.toContain('useEffect');
    expect(pageSource).not.toContain('useAgentStore');
    expect(pageSource).not.toContain('useChatStore');
  });

  it('does not bootstrap Agent or Topic business data from AgentSidebar mount', () => {
    expect(sidebarSource).not.toMatch(/useEffect\(\(\) => \{\s*loadAgents\(\)/);
    expect(sidebarSource).not.toMatch(/useEffect\(\(\) => \{\s*loadAgentTopics\(\)/);
  });

  it('assigns selected-Agent topic bootstrap and reconcile to a session runtime', () => {
    expect(topicRuntimeSource).toContain("scope: 'session'");
    expect(topicRuntimeSource).toContain("loadTopicsForAgent(agent.id, reason)");
    expect(topicRuntimeSource).toContain("useAgentStore.subscribe");
    expect(topicRuntimeSource).toContain("bootstrapSession()");
  });

  it('keeps the conversation focused on Topic content and current-topic search', () => {
    expect(chatSource).not.toContain('data-pt-agent-conversation-header');
    expect(chatSource).toContain('<WorkbenchRail');
    expect(chatSource).toContain('highlightedMessageId={highlightedMessageId}');
    // The merged MessageList owns the imperative locator; the id→index lookup
    // was evolved to also match contentMessageId and the exact Turn anchor
    // (see MessageList.locator.test.tsx for the measured-focus contract).
    expect(messageListSource).toContain('const locateMessage = useCallback((id: string');
    expect(messageListSource).toContain('messages.findIndex(message =>');
    expect(messageListSource).toContain('message.id === id');
    expect(messageListSource).toContain('virtualizer.scrollToIndex(index');
    expect(chatSource).toContain('<TurnQueueTray />');
    expect(chatSource).not.toContain('ChatTerminalPanel');
    expect(chatSource).not.toContain('TerminalToggleButton');
    expect(chatSource).not.toContain('data-pt-agent-portal-toggle');
  });

  it('keeps Chat and visited Profile frames alive across surface navigation', () => {
    expect(conversationRailSource).toContain('data-pt-agent-chat-frame');
    expect(conversationRailSource).toContain('data-pt-agent-profile-frame');
    expect(conversationRailSource).toContain('<ChatPage narrow={narrow} />');
    expect(conversationRailSource).toContain(
      "display: currentSurface === 'chat' ? 'flex' : 'none'",
    );
    expect(conversationRailSource).toContain(
      "display: currentSurface === 'profile' ? 'flex' : 'none'",
    );
    expect(conversationRailSource).toContain(
      "profileMounted || currentSurface === 'profile'",
    );
    expect(conversationRailSource).not.toContain(
      "currentSurface === 'profile' ? (",
    );
  });

  it('routes Agent roster selection through the Agent Chat session owner', () => {
    expect(agentRailSource).toContain('openAgentChatSession(agent, {');
    expect(agentRailSource).toContain("reason: 'agent-roster-selection'");
    expect(agentRailSource).not.toContain('setSelectedAgent(agent.name)');
  });

  it('keeps Agent row menu actions from dispatching row selection', () => {
    // Selection and overflow are separate sibling controls in the shared row.
    expect(rosterRowSource).toContain('onActivate={onSelect}');
    expect(rosterRowSource).toContain('onActivate: profile.onActivate');
    expect(rosterRowSource).toContain('onActivate: deleteAction.onActivate');
    expect(rosterRowSource).toContain('data-pt-agent-row');
    expect(rosterRowSource).toContain('data-pt-agent-menu');
    expect(agentRailItemSource).toContain('onSelect={onSelect}');
    expect(agentRailItemSource).toContain('onActivate: onEdit');
    expect(agentRailItemSource).toContain('onActivate: onDelete');
  });

  it('keeps Profile on identity documents and Station-backed extensions', () => {
    expect(agentProfileNavSource).toContain(
      "export type AgentProfileSection = 'identity' | 'extensions'",
    );
    expect(profileSource).toContain('AgentProfileSections');
    expect(profileSource).toContain('CapabilitySourceKind.SKILL');
    expect(profileSource).toContain('CapabilitySourceKind.MCP');
    expect(profileSource).toContain('upsertBinding({');
    expect(profileSource).toContain('deleteBinding({');
    expect(profileSource).not.toContain('ModelSelect');
    expect(profileSource).not.toContain('MemoryTab');
    expect(profileSource).not.toContain('BuilderPanel');
    expect(profileSource).not.toContain('AgentSettingsModal');
  });

  // Topic composition is now checked by the registered complete-surface
  // authority; behavior belongs to AgentTopicRail's rendered regressions.
  // This source contract retains the Desktop-side wiring that the rendered
  // rail tests do not own (sidebar props, AgentRail profile edit, CSS shape).
  it('uses the compact Topic rail menu contract at its shared presentation owner', () => {
    expect(sharedTopicSource).toContain('data-pt-agent-topic-list');
    expect(sidebarSource).toContain("errorLabel={loadError ?");
    expect(sidebarSource).toContain("reason: 'topic-rail-retry'");
    expect(sharedTopicSource).toContain('id: `agent.topic.pin.${topic.id}`');
    expect(sharedTopicSource).toContain('id: `agent.topic.rename.${topic.id}`');
    expect(sharedTopicSource).toContain('id: `agent.topic.delete.${topic.id}`');
    expect(sharedTopicSource).not.toContain('agent.topic.smart-rename');
    expect(sharedTopicSource).not.toContain('agent.topic.favorite');
    expect(sharedTopicSource).not.toContain('agent.topic.comments');
    expect(sidebarSource + sharedTopicSource).not.toContain('AgentPicker');
    expect(sharedTopicStyles).toContain('.ptc-agent-topic-list { flex: 1; min-height: 0;');
    expect(sharedTopicSource).toContain("style={fullWidth ? { flex: 1, width: '100%' } : undefined}");
    // Profile belongs to the selected Agent's roster, while the shared Topic
    // toolbar retains search and batch operations. Preserve the affordance
    // at that actual owner rather than requiring the removed inline header.
    expect(agentRailSource).toContain('onEdit={() => onOpenProfile(agent.name)}');
    expect(sharedTopicSource).toContain('actionId="agent.topic.search-open"');
    expect(sharedTopicSource).toContain('actionId="agent.topic.batch-select"');
    expect(sharedTopicSource).toContain('actionId="agent.topic.batch-delete"');
    expect(sharedTopicSource.match(/actionId="agent.topic.(search-open|batch-select|create)"/g))
      .toHaveLength(5); // collapsed create, three expanded actions, search batch-select
  });
});
