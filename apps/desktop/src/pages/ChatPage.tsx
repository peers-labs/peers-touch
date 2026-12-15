import { useMemo, useRef, useState } from 'react';
import { theme } from 'antd';
import { ScrollArea } from '@peers-touch/ui';
import {
  AlertTriangle,
  Compass,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Flexbox } from 'react-layout-kit';
import { RequestIndex } from '../components/chat/RequestIndex';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';

import { ChatInput } from '../components/ChatInput';
import { MessageList, type MessageListHandle } from '../components/MessageList';
import { projectConversationIndex } from '../components/chat/conversationIndexProjection';
import { useConversationIndexSelection } from '../components/chat/useConversationIndexSelection';
import { TurnQueueTray } from '../components/chat/TurnQueueTray';
import { DocumentArtifactPanel } from '../components/agent/workbench/DocumentArtifactPanel';
import {
  conversationContentWidth, conversationHorizontalInsets, CONVERSATION_INDEX_LANE_WIDTH,
  conversationScrollRowRightPadding,
} from './conversationLayout';
import { useAgentStore } from '../store/agent';
import { extractMessageArtifacts, useChatStore } from '../store/chat';
import { ComputerUseTaskEntry } from '../components/agent/computer-use/ComputerUseTaskEntry';
import { WorkbenchRail } from '../components/agent/workbench/WorkbenchRail';
import { WorkbenchRailTopActions } from '../components/agent/workbench/WorkbenchRailTopActions';
import { AgentConversationTitleBar } from '../components/agent/AgentConversationTitleBar';
import { useWorkbenchTabsStore } from '../store/workbenchTabs';

export function ChatPage({ narrow }: { onOpenProfile?: () => void; narrow?: boolean }) {
  const { t } = useTranslation('agent');
  const { token } = theme.useToken();
  const messages = useChatStore((state) => state.messages);
  const currentSessionKey = useChatStore((state) => state.currentSessionKey);
  const revisionCommandFailure = useChatStore((state) => state.revisionCommandFailure);
  const revisionReloadingConversationId = useChatStore(
    (state) => state.revisionReloadingConversationId,
  );
  const reloadLatestRevision = useChatStore((state) => state.reloadLatestRevision);
  const fillComposer = useChatStore((state) => state.fillComposer);
  const agents = useAgentStore((state) => state.agents);
  const selectedAgent = useAgentStore((state) => state.selectedAgent);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchIndex, setSearchIndex] = useState(0);
  const [searchSessionKey, setSearchSessionKey] = useState(currentSessionKey);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageNavigationRef = useRef<MessageListHandle>(null);
  const [readingMessageId, setReadingMessageId] = useState<string | null>(null);
  // Explicit index clicks pin the destination immediately; the scroll spy only
  // regains ownership after the reader manually scrolls or switches topic.
  const {
    activeId: conversationIndexActiveId,
    pinNavigation: pinConversationIndex,
    handleUserScroll: releaseConversationIndexPin,
  } = useConversationIndexSelection(readingMessageId, currentSessionKey);
  // The floating WorkbenchRail is the collapsed launcher for the right work
  // area. Once the panel is open (tab strip / launcher / overlay), the rail
  // is its minimized state and must not be rendered as a duplicate entry.
  const workbenchPanelOpen = useWorkbenchTabsStore((state) => state.panelOpen);
  const conversationIndex = useMemo(
    () => projectConversationIndex(messages, t('agent.chat.navigation.attachment')),
    [messages, t],
  );

  const selectedAgentData = agents.find((agent) => agent.name === selectedAgent);
  const contentWidth = conversationContentWidth(narrow);
  const toolRailVisible = !workbenchPanelOpen;
  const indexLaneVisible = conversationIndex.length > 0;
  const horizontalInsets = conversationHorizontalInsets(toolRailVisible, indexLaneVisible);
  const currentRevisionFailure = revisionCommandFailure?.conversationId === currentSessionKey
    ? revisionCommandFailure
    : null;
  if (searchSessionKey !== currentSessionKey) {
    setSearchSessionKey(currentSessionKey);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchIndex(0);
  }

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    return messages.filter((message) => {
      const searchable = [
        message.content,
        ...(message.attachments?.map((attachment) => attachment.filename) ?? []),
        ...extractMessageArtifacts(message).map((artifact) => artifact.title),
      ].join(' ').toLowerCase();
      return searchable.includes(query);
    });
  }, [messages, searchQuery]);
  const visibleSearchIndex = searchResults.length === 0
    ? 0
    : Math.min(searchIndex, searchResults.length - 1);
  const highlightedMessageId = searchResults[visibleSearchIndex]?.id ?? null;

  const handleQuickAction = (prompt: string) => {
    fillComposer(prompt);
  };

  if (!selectedAgentData) {
    return (
      <Flexbox
        align="center"
        justify="center"
        style={{ flex: 1, color: token.colorTextTertiary, fontSize: 14 }}
      >
        {t('agent.chat.selectPrompt')}
      </Flexbox>
    );
  }

  const quickActions = [
    t('agent.chat.quickActions.itinerary'),
    t('agent.chat.quickActions.hotels'),
    t('agent.chat.quickActions.experiences'),
    t('agent.chat.quickActions.checklist'),
  ];

  return (
    <>
    <div
      data-pt-agent-conversation
      style={{
        minWidth: 0,
        minHeight: 0,
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        background: token.colorBgContainer,
        position: 'relative',
      }}
    >
      {/* Compact top-left topic title + rename/pin menu. It owns its own drag
          region and sits above the legacy invisible strip layer; the strip
          stays mounted as the top-edge drag fallback. */}
      <AgentConversationTitleBar
        leftInset={horizontalInsets.left}
        rightInset={horizontalInsets.right}
      />
      {/* The Agent reading surface has no large header reservation, but the
          macOS titlebar band still needs a native drag region. This invisible
          out-of-flow strip is the drag target for the top edge; the floating
          WorkbenchRail is a later positioned sibling and keeps
          its own controls interactive. */}
      <WindowDragRegion mode="self">
        <div
          aria-hidden="true"
          data-pt-agent-top-drag-strip
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 28,
            zIndex: 1,
          }}
        />
      </WindowDragRegion>
      {!workbenchPanelOpen && (
        <WorkbenchRail key={`search:${currentSessionKey}`}
          topActions={<WorkbenchRailTopActions />}
          searchOpen={searchOpen}
          onSearchOpenChange={open => {
            setSearchOpen(open);
            if (!open) { setSearchQuery(''); setSearchIndex(0); }
          }}
          query={searchQuery} onQueryChange={query => { setSearchQuery(query); setSearchIndex(0); }}
          results={searchResults.map(message => ({
            id: message.id,
            label: message.content || message.attachments?.map(item => item.filename).join(', ')
              || extractMessageArtifacts(message).map(item => item.title).join(', '),
          }))}
          activeId={highlightedMessageId}
          onLocate={id => {
            const index = searchResults.findIndex(message => message.id === id);
            if (index >= 0) setSearchIndex(index);
            messageNavigationRef.current?.locateMessage(id, { focus: false });
          }} />
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative', overflow: 'hidden', paddingRight: conversationScrollRowRightPadding(toolRailVisible) }}>
      {conversationIndex.length > 0 && <div
        data-pt-conversation-index-lane
        style={{ width: CONVERSATION_INDEX_LANE_WIDTH, flexShrink: 0, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      >
        <RequestIndex key={currentSessionKey}
          items={conversationIndex} activeId={conversationIndexActiveId}
          label={t('agent.chat.navigation.label')}
          listLabel={t('agent.chat.navigation.list')}
          placement="right"
          appearance="glass"
          variant="piano"
          navigateLabel={t('agent.chat.navigation.jump')}
          turnLabel={(turnNumber) => t('agent.chat.navigation.turn', { n: turnNumber })}
          onWheelScroll={(deltaY) => scrollRef.current?.scrollBy({ top: deltaY })}
          onNavigate={id => {
            setSearchQuery('');
            pinConversationIndex(id);
            messageNavigationRef.current?.locateMessage(id);
          }} />
      </div>}
      <ScrollArea
        ref={scrollRef}
        scrollbarVisibility="activity"
        role="region"
        aria-label={selectedAgentData.title || selectedAgentData.name}
        style={{
          flex: 1,
          minHeight: 0,
          boxSizing: 'border-box',
        }}
      >
        {messages.length === 0 ? (
          <Flexbox
            align="center"
            justify="center"
            gap={16}
            style={{
              width: contentWidth,
              minHeight: '100%',
              margin: '0 auto',
              padding: '36px 0',
              boxSizing: 'border-box',
              textAlign: 'center',
            }}
          >
            <div>
              <div style={{ color: token.colorText, fontSize: 18, fontWeight: 700 }}>
                {selectedAgentData.title || selectedAgentData.name}
              </div>
              <div
                style={{
                  maxWidth: 540,
                  marginTop: 8,
                  color: token.colorTextSecondary,
                  fontSize: 13,
                  lineHeight: 1.6,
                }}
              >
                {selectedAgentData.description || t('agent.chat.welcome.fallbackDescription')}
              </div>
            </div>
            <Flexbox horizontal justify="center" gap={8} wrap="wrap">
              {quickActions.map((action) => (
                <button
                  data-pt-agent-quick-action
                  key={action}
                  type="button"
                  onClick={() => handleQuickAction(action)}
                  style={{
                    minHeight: 32,
                    padding: '0 10px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: 8,
                    background: token.colorBgContainer,
                    color: token.colorTextSecondary,
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  <Compass size={13} />
                  {action}
                </button>
              ))}
            </Flexbox>
          </Flexbox>
        ) : (
          <div
            style={{
              width: contentWidth,
              minHeight: '100%',
              margin: '0 auto',
              boxSizing: 'border-box',
            }}
          >
            <MessageList
              key={currentSessionKey}
              scrollRef={scrollRef}
              highlightedMessageId={highlightedMessageId}
              navigationRef={messageNavigationRef}
              onReadingMessageChange={setReadingMessageId}
              onUserScrollIntent={releaseConversationIndexPin}
            />
          </div>
        )}
      </ScrollArea>
      </div>

      <div
        data-pt-agent-composer-bar
        style={{
          flexShrink: 0,
          background: token.colorBgContainer,
          padding: '6px 0',
        }}
      >
        <div
          style={{
            marginLeft: horizontalInsets.left,
            marginRight: horizontalInsets.right,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
        {currentRevisionFailure && (
          <div
            aria-live="polite"
            data-pt-agent-revision-conflict={currentRevisionFailure.resourceId}
            data-pt-agent-revision-error-type={currentRevisionFailure.typedError.error_type}
            data-pt-agent-revision-expected={currentRevisionFailure.expectedRevision}
            data-pt-agent-revision-actual={currentRevisionFailure.actualRevision}
            style={{
              width: '100%',
              minHeight: 36,
              marginBottom: 8,
              padding: '7px 10px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              borderLeft: `3px solid ${token.colorWarning}`,
              background: token.colorWarningBg,
              color: token.colorWarningText,
              boxSizing: 'border-box',
              fontSize: 12,
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span
              data-pt-agent-revision-error-text={
                currentRevisionFailure.typedError.locale_key
              }
              style={{ flex: 1, minWidth: 0, lineHeight: 1.4 }}
            >
              {t(currentRevisionFailure.typedError.locale_key)}
            </span>
            <button
              data-pt-agent-revision-reload-latest={currentRevisionFailure.resourceId}
              type="button"
              disabled={revisionReloadingConversationId === currentSessionKey}
              onClick={() => {
                void reloadLatestRevision(currentSessionKey).catch(() => undefined);
              }}
              style={{
                minHeight: 28,
                border: 0,
                borderRadius: 6,
                padding: '3px 7px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                background: token.colorBgContainer,
                color: token.colorText,
                cursor: revisionReloadingConversationId === currentSessionKey
                  ? 'wait'
                  : 'pointer',
                fontSize: 12,
                fontWeight: 650,
                whiteSpace: 'nowrap',
              }}
            >
              <RefreshCw
                size={13}
                style={{
                  animation: revisionReloadingConversationId === currentSessionKey
                    ? 'spin 1s linear infinite'
                    : undefined,
                }}
              />
              {t(currentRevisionFailure.resolution.label)}
            </button>
          </div>
        )}
          <ComputerUseTaskEntry />
          <TurnQueueTray />
          <ChatInput />
        </div>
      </div>
    </div>
    <DocumentArtifactPanel />
    </>
  );
}
