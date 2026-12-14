import { ConversationTools, type ConversationToolsProps } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';
import { WORKBENCH_TOOLS } from './workbenchTools';

type SearchProps = Pick<ConversationToolsProps, 'topActions' | 'searchOpen' | 'onSearchOpenChange' | 'query'
  | 'onQueryChange' | 'results' | 'activeId' | 'onLocate'>;

export function WorkbenchRail({
  topActions, searchOpen, onSearchOpenChange, query, onQueryChange, results, activeId, onLocate,
}: SearchProps) {
  const { t } = useTranslation('chat');
  const { t: agentText } = useTranslation(['agent', 'common']);
  const openTool = useWorkbenchTabsStore((s) => s.openTool);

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
