import { IconButton } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';

/**
 * Host-specific trailing actions for the collapsed WorkbenchRail.
 *
 * The registered `WorkbenchRail` surface adapter must stay a thin direct return
 * of the shared `ConversationTools` surface (the ui-surface-authority guard
 * rejects fragments/local tags in the adapter file), so this page-level
 * composition lives outside the audited adapter and is injected through the
 * primitive's public `topActions` slot.
 */
export function WorkbenchRailTopActions() {
  const { t: agentText } = useTranslation(['agent', 'common']);
  const openPanel = useWorkbenchTabsStore((s) => s.openPanel);
  const shareReservedLabel = agentText('agent.chat.shareReserved');
  const expandPanelLabel = agentText('agent.chat.expandPanel');

  // The rail is only mounted while the panel is closed, so the panel tile
  // expands the work area; the in-panel fold button owns collapse.
  return (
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
}
