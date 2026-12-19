import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Dropdown, toast } from '@lobehub/ui';
import type { MenuProps } from '@lobehub/ui';
import { Tooltip } from 'antd';
import { TextField } from '@peers-touch/ui';
import { MoreHorizontal, Pencil, Pin, PinOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { resolveI18nValue } from '../../i18n';
import { useAgentStore } from '../../store/agent';
import { useAgentTopicStore } from '../../store/agentTopics';
import { useChatStore } from '../../store/chat';
import { truncateTitleForDisplay } from '../../utils/truncateTitle';
import { WindowDragRegion } from '../shell/WindowDragRegion';
import './AgentConversationTitleBar.css';

interface AgentConversationTitleBarProps {
  leftInset: number;
  rightInset: number;
}

/**
 * Compact top-left conversation title with rename/pin actions. The key is the
 * same chat session key the AgentTopicRail uses as selectedTopicId, so rename
 * and pin persist to the exact same agent topic record.
 */
export function AgentConversationTitleBar({ leftInset, rightInset }: AgentConversationTitleBarProps) {
  const { t } = useTranslation('agent');
  const currentSessionKey = useChatStore((state) => state.currentSessionKey);
  const sessionTitle = useChatStore(
    (state) => state.sessions.find((session) => session.key === state.currentSessionKey)?.title,
  );
  const agentData = useAgentStore((state) => state.agents.find((agent) => agent.name === state.selectedAgent));
  const topic = useAgentTopicStore(
    (state) => state.topicsByAgentId[agentData?.id ?? '']?.find((item) => item.key === currentSessionKey),
  );
  const renameTopic = useAgentTopicStore((state) => state.renameTopic);
  const pinTopic = useAgentTopicStore((state) => state.pinTopic);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter commits and unmounts the input; the resulting blur must not commit
  // a second time. One settlement flag covers Enter/blur/Esc.
  const renameSettledRef = useRef(false);

  // Titles resolve exactly like the sidebar topic row: the agent topic title
  // first, then the chat session projection, then the agent display name.
  const topicTitle = (resolveI18nValue(topic?.title) || '').trim();
  const projectedTitle = (resolveI18nValue(sessionTitle) || '').trim();
  const fullTitle = topicTitle || projectedTitle || agentData?.title || agentData?.name || '';
  const display = truncateTitleForDisplay(fullTitle);
  const pinned = topic?.pinned === true;
  // Only a real agent topic record owns rename/pin persistence. Pure social
  // sessions or not-yet-projected keys render the title without actions.
  const topicBacked = Boolean(topic && currentSessionKey);

  useEffect(() => {
    setRenaming(false);
  }, [currentSessionKey]);

  useEffect(() => {
    if (renaming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [renaming]);

  const startRename = () => {
    if (!topicBacked) return;
    renameSettledRef.current = false;
    setRenameValue(fullTitle);
    setRenaming(true);
  };

  const cancelRename = () => {
    renameSettledRef.current = true;
    setRenaming(false);
  };

  const commitRename = () => {
    if (renameSettledRef.current) return;
    renameSettledRef.current = true;
    const nextTitle = renameValue.trim();
    setRenaming(false);
    if (!topicBacked || !nextTitle || nextTitle === fullTitle) return;
    renameTopic(currentSessionKey, nextTitle).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error));
    });
  };

  const togglePin = () => {
    if (!topicBacked) return;
    pinTopic(currentSessionKey, !pinned).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error));
    });
  };

  const menuItems: MenuProps['items'] = [
    {
      key: 'rename',
      icon: <Pencil size={14} />,
      label: <span data-pt-topic-menu-action="rename">{t('agent.sidebar.menu.rename')}</span>,
      disabled: !topicBacked,
      onClick: startRename,
    },
    {
      key: 'pin',
      icon: pinned ? <PinOff size={14} /> : <Pin size={14} />,
      label: (
        <span data-pt-topic-menu-action="pin">
          {pinned ? t('agent.sidebar.menu.unpin') : t('agent.sidebar.menu.pin')}
        </span>
      ),
      disabled: !topicBacked,
      onClick: togglePin,
    },
  ];

  return (
    <WindowDragRegion>
      <header
        data-pt-agent-conversation-titlebar
        style={{ marginLeft: leftInset, marginRight: rightInset }}
        className="pt-agent-titlebar"
      >
        <div className="pt-agent-titlebar__identity">
          {pinned && <Pin size={12} className="pt-agent-titlebar__pin" aria-hidden="true" />}
          {renaming ? (
            <TextField
              ref={inputRef}
              framing="inline-edit"
              density="compact"
              frameClassName="pt-agent-titlebar__rename-frame"
              className="pt-agent-titlebar__input"
              data-pt-agent-title-rename-input
              value={renameValue}
              maxLength={120}
              aria-label={t('agent.sidebar.menu.rename')}
              onValueChange={setRenameValue}
              onBlur={commitRename}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitRename();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelRename();
                }
              }}
            />
          ) : (
            <Tooltip title={display.overflow ? fullTitle : undefined} mouseEnterDelay={0.4}>
              <span
                className="pt-agent-titlebar__title"
                data-overflow={display.overflow || undefined}
                title={fullTitle}
              >
                {display.visible}
              </span>
            </Tooltip>
          )}
          <WindowDragRegion mode="none">
            <div className="pt-agent-titlebar__actions">
              <Dropdown
                menu={{ items: menuItems }}
                trigger={['click']}
                placement="bottomLeft"
              >
                <ActionIcon
                  className="pt-agent-titlebar__menu-trigger"
                  data-pt-agent-topic-menu
                  icon={MoreHorizontal}
                  size={{ blockSize: 28, size: 16 }}
                  aria-label={t('agent.sidebar.topicActions')}
                  title={t('agent.sidebar.topicActions')}
                />
              </Dropdown>
            </div>
          </WindowDragRegion>
        </div>
      </header>
    </WindowDragRegion>
  );
}
