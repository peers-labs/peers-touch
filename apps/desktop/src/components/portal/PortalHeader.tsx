import { FolderOpen, Activity, Bot } from 'lucide-react';
import { IconButton, Text, Flex} from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { usePortalStore, type PortalView } from '../../store/portal';
import { useChatStore } from '../../store/chat';
import { useAgentStore } from '../../store/agent';
import { WindowDragRegion } from '../shell/WindowDragRegion';

interface PortalHeaderProps {
  activeView: PortalView | null;
  artifactsOnly?: boolean;
}

function viewTitle(view: PortalView | null, t: (key: string) => string): string {
  if (!view || view.type === 'artifacts') return t('agent.portal.artifacts');
  if (view.type === 'artifactDetail') return view.artifact.name || t('agent.portal.artifact');
  if (view.type === 'toolDetail') return t('agent.portal.toolDetail');
  if (view.type === 'turnDetails') return t('agent.portal.turnDetails');
  if (view.type === 'delegatedExecution') return t('agent.portal.childExecution');
  if (view.type === 'thread') return t('agent.portal.thread');
  if (view.type === 'topicComments') return t('agent.portal.topicComments');
  if (view.type === 'workingFiles') return t('agent.working.files');
  if (view.type === 'workingProgress') return t('agent.working.progress');
  if (view.type === 'agentOverview') return t('agent.working.overview');
  return t('agent.portal.title');
}

type WorkingTab = 'files' | 'progress' | 'overview';

function isWorkingView(view: PortalView | null): WorkingTab | null {
  if (!view) return null;
  if (view.type === 'workingFiles') return 'files';
  if (view.type === 'workingProgress') return 'progress';
  if (view.type === 'agentOverview') return 'overview';
  return null;
}

export function PortalHeader({ activeView, artifactsOnly }: PortalHeaderProps) {
  const { t } = useTranslation('agent');
  const currentSessionKey = useChatStore((s) => s.currentSessionKey);
  const selectedAgent = useAgentStore((s) => s.selectedAgent);
  const canGoBack = usePortalStore((s) => s.portalStack.length > 1);

  const currentWorkingTab = isWorkingView(activeView);

  const handleTabClick = (tab: WorkingTab) => {
    const portal = usePortalStore.getState();
    switch (tab) {
      case 'files':
        portal.openWorkingFiles(currentSessionKey);
        break;
      case 'progress':
        portal.openWorkingProgress();
        break;
      case 'overview':
        portal.openAgentOverview(selectedAgent);
        break;
    }
  };

  const tabItems: Array<{ key: WorkingTab; icon: typeof FolderOpen; label: string }> = [
    { key: 'files', icon: FolderOpen, label: t('agent.working.files') },
    { key: 'progress', icon: Activity, label: t('agent.working.progress') },
    { key: 'overview', icon: Bot, label: t('agent.working.overview') },
  ];

  return (
    <WindowDragRegion><Flex
      style={{
        borderBottom: '1px solid var(--pt-border)',
        flexShrink: 0,
      }}
    >
      {/* Title row */}
      <Flex
        direction="row"
        align="center"
        justify="space-between"
        style={{ height: 44, padding: '0 12px' }}
      >
        <Flex direction="row" align="center" gap={6} style={{ flex: 1, minWidth: 0 }}>
          {artifactsOnly && activeView?.type === 'artifactDetail' && (
            <IconButton
              actionId="portal.artifacts-list"
              iconId="folder-open"
              label={t('agent.portal.artifacts')}
              emphasis="quiet"
              density="compact"
              data-pt-agent-artifacts-list
              onActivate={() => usePortalStore.getState().openArtifacts()}
            />
          )}
          {canGoBack && (
            <IconButton
              actionId="portal.back"
              iconId="chevron-left"
              label={t('agent.portal.back')}
              emphasis="quiet"
              density="compact"
              data-pt-agent-portal-back
              onActivate={() => usePortalStore.getState().goBack()}
            />
          )}
          <Text
            truncate
            style={{
              color: 'var(--pt-text)',
              fontSize: 14,
              fontWeight: 500,
            }}
          >
            {viewTitle(activeView, t)}
          </Text>
        </Flex>
        <IconButton
          actionId="portal.collapse"
          iconId="panel-right-close"
          label={t('agent.portal.collapse')}
          emphasis="quiet"
          density="compact"
          data-pt-agent-portal-collapse
          onActivate={() => usePortalStore.getState().collapse()}
        />
        <IconButton
          actionId="portal.close"
          iconId="close"
          label={t('agent.portal.close')}
          emphasis="quiet"
          density="compact"
          data-pt-agent-portal-close
          onActivate={() => usePortalStore.getState().close()}
        />
      </Flex>

      {/* Working tabs navigation — visible when portal is in working mode or always as quick-access */}
      {!artifactsOnly && <WindowDragRegion mode="none"><Flex
        direction="row"
        align="center"
        gap={2}
        style={{ padding: '0 8px 8px' }}
      >
        {tabItems.map(({ key, icon: Icon, label }) => (
          <Flex
            data-pt-agent-portal-tab={key}
            key={key}
            direction="row"
            align="center"
            gap={4}
            onClick={() => handleTabClick(key)}
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--pt-radius-sm)',
              cursor: 'pointer',
              fontSize: 12,
              color: currentWorkingTab === key ? 'var(--pt-primary)' : 'var(--pt-secondary)',
              background: currentWorkingTab === key ? 'var(--pt-primarySubtle)' : 'transparent',
              fontWeight: currentWorkingTab === key ? 500 : 400,
              transition: 'all 0.2s',
            }}
          >
            <Icon size={13} />
            <span>{label}</span>
          </Flex>
        ))}
      </Flex></WindowDragRegion>}
    </Flex></WindowDragRegion>
  );
}
