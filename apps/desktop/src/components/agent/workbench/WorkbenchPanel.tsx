import { useMemo } from 'react';
import { Button, Icon, IconButton, ResizablePanel, Text, type WorkbenchGeometry } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';

import { useWorkbenchTabsStore } from '../../../store/workbenchTabs';
import { TerminalDock } from './terminal/TerminalDock';
import { BrowserDock } from './browser/BrowserDock';
import { FileDock } from './file/FileDock';
import { MemoryReviewDock } from './memory/MemoryReviewDock';
import { TaskSummaryDock } from './summary/TaskSummaryDock';
import { BranchesDock } from './branches/BranchesDock';
import { WorkbenchAddMenu } from './WorkbenchAddMenu';
import { WorkbenchFoldButton } from './WorkbenchFoldButton';
import { WORKBENCH_TOOLS } from './workbenchTools';
import './workbench.css';
import { WindowDragRegion } from '../../shell/WindowDragRegion';

// Trae-style unified right work area.
// - closed: floating vertical icon rail with direct entries
// - open, no active tab: "Start here" launcher list (icon + name + purpose)
// - open with tabs: tab strip + compact "+" menu, fold hides the panel
export function WorkbenchPanel({ geometry }: { geometry: WorkbenchGeometry }) {
  const { t } = useTranslation('chat');
  const panelOpen = useWorkbenchTabsStore((s) => s.panelOpen);
  const tabs = useWorkbenchTabsStore((s) => s.tabs);
  const active = useWorkbenchTabsStore((s) => s.active);
  const closeTool = useWorkbenchTabsStore((s) => s.closeTool);
  const setActive = useWorkbenchTabsStore((s) => s.setActive);
  const openTool = useWorkbenchTabsStore((s) => s.openTool);
  const setPanelWidth = useWorkbenchTabsStore((s) => s.setPanelWidth);

  const metaById = useMemo(() => new Map(WORKBENCH_TOOLS.map((tool) => [tool.id, tool])), []);

  if (!panelOpen) return null;

  return (
    <WindowDragRegion mode="none"><ResizablePanel size={geometry.size} minimum={geometry.minimum} maximum={geometry.maximum}
      defaultSize={420} resizeHandleProps={{ 'data-pt-workbench-resize': 'true' } as React.HTMLAttributes<HTMLDivElement>}
      resizeEdge="start" label={t('chat.workbench.resize')}
      onSizeChange={width => {
        setPanelWidth(width);
        window.localStorage.setItem('peers.workbench.panelWidth', String(Math.round(width)));
      }}
      data-pt-workbench-panel
      className="wb-shell-panel"
      bodyClassName="wb-shell-panel-body"
    >
      <WindowDragRegion><header className="wb-shell-header">
        {active === null ? (
          <span style={{ flex: 1 }} />
        ) : (
          <>
            <WindowDragRegion mode="none"><div className="wb-shell-tabs">
              {tabs.map((toolId) => {
                const meta = metaById.get(toolId);
                if (!meta) return null;
                const isActive = active === toolId;
                return (
                  <span
                    key={toolId}
                    className="wb-shell-tab"
                    data-pt-workbench-tab={toolId}
                    data-selected={isActive}
                  >
                    <Button
                      actionId={`wb.tab.${toolId}`}
                      emphasis="quiet"
                      density="compact"
                      aria-current={isActive ? 'page' : undefined}
                      onActivate={() => setActive(toolId)}
                    >
                      <Icon iconId={meta.iconId} size={13} />
                      <span>{t(meta.labelKey)}</span>
                    </Button>
                    <IconButton
                      actionId={`wb.tab-close.${toolId}`}
                      iconId="close"
                      iconSize={12}
                      label={`${t(meta.labelKey)} ×`}
                      emphasis="quiet"
                      density="compact"
                      {...(meta.closeAttr ? { [meta.closeAttr]: '' } : {})}
                      data-pt-workbench-close={toolId}
                      onActivate={() => closeTool(toolId)}
                    />
                  </span>
                );
              })}
            </div></WindowDragRegion>
            <WorkbenchAddMenu />
          </>
        )}
        <WorkbenchFoldButton blockSize={28} />
      </header></WindowDragRegion>

      {active === null ? (
        <div className="wb-shell-launcher" data-pt-workbench-launcher>
          <Text tone="muted" className="wb-shell-launcher__hint">
            {t('chat.workbench.startHere')}
          </Text>
          <div role="list" className="wb-shell-launcher__list">
            {WORKBENCH_TOOLS.map((tool) => (
              <Button
                key={tool.id}
                role="listitem"
                actionId={`wb.launcher.${tool.id}`}
                emphasis="quiet"
                fullWidth
                data-pt-workbench-add={tool.id}
                onActivate={() => openTool(tool.id)}
                className="wb-shell-launcher__row"
              >
                <Icon iconId={tool.iconId} size={16} className="wb-shell-launcher__icon" />
                <span className="wb-shell-launcher__text">
                  <Text strong className="wb-shell-launcher__name">
                    {t(tool.labelKey)}
                  </Text>
                  <Text tone="muted" className="wb-shell-launcher__desc">
                    {t(tool.descKey)}
                  </Text>
                </span>
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div className="wb-shell-body">
          <TaskSummaryDock />
          <FileDock />
          <TerminalDock />
          <BrowserDock />
          <MemoryReviewDock />
          <BranchesDock />
        </div>
      )}
    </ResizablePanel></WindowDragRegion>
  );
}
