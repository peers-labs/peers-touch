import { ConversationTools, IconButton, type ConversationToolsProps } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';
import { WORKBENCH_TOOLS } from './workbenchTools';

type SearchProps = Pick<ConversationToolsProps, 'searchOpen' | 'onSearchOpenChange' | 'query'
  | 'onQueryChange' | 'results' | 'activeId' | 'onLocate'>;

export function WorkbenchRail({
  searchOpen, onSearchOpenChange, query, onQueryChange, results, activeId, onLocate,
}: SearchProps) {
  const { t } = useTranslation('chat');
  const { t: agentText } = useTranslation(['agent', 'common']);
  const openTool = useWorkbenchTabsStore((s) => s.openTool);
  const openPanel = useWorkbenchTabsStore((s) => s.openPanel);
  const shareReservedLabel = agentText('agent.chat.shareReserved');
  const expandPanelLabel = agentText('agent.chat.expandPanel');

  // The rail is only mounted while the panel is closed, so the panel tile
  // expands the work area; the in-panel fold button owns collapse.
  const topActions = (
    <>
      <span className="pt-conversation-tools-reserved" title={shareReservedLabel}>
        <IconButton actionId="wb.rail.share" iconId="share-2" iconSize={16}
          label={shareReservedLabel} emphasis="quiet" density="compact"
          availability={{ kind: 'disabled', reason: shareReservedLabel }}
          data-pt-workbench-rail-item="share" data-pt-wb-rail-item="share" />
      </span>
      <IconButton actionId="wb.rail.panel-open" iconId="panel-right-open" iconSize={16}
        label={expandPanelLabel} emphasis="quiet" density="compact"
        onActivate={() => openPanel()}
        data-pt-workbench-rail-item="panel-open" data-pt-wb-rail-item="panel-open" />
    </>
  );

  return (
    <ConversationTools
      topActions={topActions}
      tools={WORKBENCH_TOOLS.map(tool => ({ id: tool.id, iconId: tool.iconId, label: t(tool.labelKey) }))}
      onOpenTool={id => { const tool = WORKBENCH_TOOLS.find(item => item.id === id); if (tool) openTool(tool.id); }}
      label={t('chat.workbench.add')} searchOpen={searchOpen} onSearchOpenChange={onSearchOpenChange}
      query={query} onQueryChange={onQueryChange} results={results} activeId={activeId} onLocate={onLocate}
      searchLabel={agentText('agent.chat.search.open')} placeholder={agentText('agent.chat.search.placeholder')}
      resultsLabel={agentText('agent.chat.search.results')} emptyLabel={agentText('agent.chat.search.empty')}
      closeLabel={agentText('agent.chat.search.close')} />
  );
}
