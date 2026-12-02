/**
 * Workbench — the Trae-style right work area, peers-ui only.
 *
 * Three states mirroring production WorkbenchPanel + WorkbenchRail:
 *  - closed: a floating vertical icon rail pinned to the conversation's
 *    right edge; one click opens the panel with that tool active;
 *  - open, no active tab: a compact launcher listing the tools;
 *  - open with tabs: the tab strip plus a searchable add menu and a fold
 *    control; closing the last tab returns to the launcher, only fold hides
 *    the panel. Width is owned by the library ResizablePanel primitive
 *    (accessible separator + keyboard resize), never a hand-rolled handle.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Button, Flex, Icon, IconButton, Popover, ResizablePanel, ScrollArea, Text, TextField,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs, type Translate } from '../../prefs';
import type { WorkbenchToolId } from '../types';
import type { ConversationMessage } from '../conversation/types';
import type { ConversationController } from '../conversation/useConversations';
import { WORKBENCH_TOOL_GROUPS, WORKBENCH_TOOLS } from './workbench-data';
import type { WorkbenchGeometry, WorkbenchState } from './useWorkbench';
import { SummaryDock } from './docks/SummaryDock';
import { createFileWorkspace, FileDock, type FileWorkspaceState } from './docks/FileDock';
import { BrowserDock } from './docks/BrowserDock';
import { createBrowserSession } from './docks/browser-state';
import type { BrowserSessionState } from './types';
import { createTerminalWorkspace, TerminalDock, type TerminalWorkspaceState } from './docks/TerminalDock';
import type { WorkspaceChoice } from '../conversation/composer-data';
import { MemoryDock } from './docks/MemoryDock';
import { BranchesDock } from './docks/BranchesDock';
import { ScheduleDock } from './docks/ScheduleDock';

interface WorkbenchProps {
  messages: readonly ConversationMessage[];
  title: string;
  agentName: string;
  workspace: WorkspaceChoice;
  /** Module-owned preferred size and tool selection. */
  workbench: WorkbenchState;
  /** Bounded by the complete conversation region, independently of its layout. */
  geometry: WorkbenchGeometry;
  conversation: ConversationController;
}

export function Workbench({ messages, title, agentName, workspace, workbench, geometry, conversation }: WorkbenchProps) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [terminals, setTerminals] = useState<Record<string, TerminalWorkspaceState>>({});
  const [files, setFiles] = useState<Record<string, FileWorkspaceState>>({});
  const [browser, setBrowser] = useState(createBrowserSession);
  const initialTerminal = useMemo(() => createTerminalWorkspace(workspace), [workspace.id, workspace.kind, workspace.detail]);
  const terminal = terminals[workspace.id] ?? initialTerminal;
  const initialFile = useMemo(createFileWorkspace, [workspace.id]);
  const file = files[workspace.id] ?? initialFile;
  const location = workbench.fileLocation;
  useEffect(() => {
    if (!location) return;
    setFiles(previous => ({ ...previous, [location.workspaceId]: {
      ...(previous[location.workspaceId] ?? createFileWorkspace()),
      openedPath: location.path,
    } }));
  }, [location]);

  if (!workbench.panelOpen || geometry.maximum <= 0) {
    return <FloatingRail t={t} onOpen={workbench.openTool} />;
  }

  return (
    <div className="pa-workbench-layer" style={{ width: geometry.size }} data-pt-wb-overlay>
    <ResizablePanel
      size={geometry.size}
      onSizeChange={workbench.setPanelWidth}
      minimum={geometry.minimum}
      maximum={geometry.maximum}
      resizeEdge="start"
      label={t('agent.wb.resize')}
      className="pa-workbench"
      bodyClassName="pa-workbench__panel-body"
      data-pt-wb-panel
    >
      <WorkbenchHeader workbench={workbench} t={t} />
      <div className="pa-workbench__body">
        {workbench.active === null
          ? <Launcher t={t} onOpen={workbench.openTool} />
          : (
            <ActiveDock
              active={workbench.active}
              messages={messages}
              title={title}
              agentName={agentName}
              workspace={workspace}
              file={file}
              onFileChange={value => setFiles(previous => ({ ...previous, [workspace.id]: value }))}
              terminal={terminal}
              browser={browser}
              onBrowserChange={setBrowser}
              conversation={conversation}
              onTerminalChange={value => setTerminals(previous => ({ ...previous, [workspace.id]: value }))}
            />
          )}
      </div>
    </ResizablePanel>
    </div>
  );
}

function FloatingRail({ t, onOpen }: { t: Translate; onOpen: (id: WorkbenchToolId) => void }) {
  return (
    <Flex direction="column" align="center" gap={2} className="pa-wb-rail"
      aria-label={t('agent.workbench.title')} data-pt-wb-rail>
      {WORKBENCH_TOOLS.map(tool => (
        <IconButton
          key={tool.id}
          actionId={`wb.rail.${tool.id}`}
          iconId={tool.iconId}
          iconSize={16}
          label={t(tool.labelKey)}
          emphasis="quiet"
          data-pt-wb-rail-item={tool.id}
          onActivate={() => onOpen(tool.id)}
        />
      ))}
    </Flex>
  );
}

function Launcher({ t, onOpen }: { t: Translate; onOpen: (id: WorkbenchToolId) => void }) {
  return (
    <ScrollArea className="pa-wb-launcher" data-pt-wb-launcher>
      <Flex direction="column" gap={2}>
        {WORKBENCH_TOOLS.map(tool => (
          <Button
            key={tool.id}
            actionId={`wb.launcher.${tool.id}`}
            emphasis="quiet"
            contentAlign="start"
            fullWidth
            density="compact"
            data-pt-wb-add={tool.id}
            onActivate={() => onOpen(tool.id)}
          >
            <Icon iconId={tool.iconId} size={16} />
            <span>{t(tool.labelKey)}</span>
          </Button>
        ))}
      </Flex>
    </ScrollArea>
  );
}

function WorkbenchHeader({ workbench, t }: { workbench: WorkbenchState; t: Translate }) {
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return WORKBENCH_TOOLS;
    return WORKBENCH_TOOLS.filter(tool =>
      t(tool.labelKey).toLocaleLowerCase().includes(needle)
      || t(tool.descKey).toLocaleLowerCase().includes(needle));
  }, [query, t]);

  const addMenu = (
    <div className="pa-pop-panel pa-wb-addmenu" data-pt-wb-add-menu>
      <TextField
        autoFocus
        clearable
        density="compact"
        value={query}
        aria-label={t('agent.wb.searchPlaceholder')}
        placeholder={t('agent.wb.searchPlaceholder')}
        onClear={() => setQuery('')}
        onValueChange={setQuery}
      />
      <div className="pa-wb-addmenu__list">
        {WORKBENCH_TOOL_GROUPS
          .map(group => ({ group, tools: filtered.filter(tool => tool.group === group) }))
          .filter(section => section.tools.length > 0)
          .map((section, sectionIndex) => (
            <div
              key={section.group}
              className="pa-wb-addmenu__group"
              data-pt-wb-add-group={section.group}
              data-divided={sectionIndex > 0 || undefined}
            >
              {section.tools.map(tool => (
                <Button
                  key={tool.id}
                  actionId={`wb.add.${tool.id}`}
                  emphasis="quiet"
                  contentAlign="start"
                  fullWidth
                  label={t(tool.labelKey)}
                  leading={<Icon iconId={tool.iconId} size={14} />}
                  data-pt-wb-add={tool.id}
                  onActivate={() => { workbench.openTool(tool.id); setQuery(''); setAddOpen(false); }}
                />
              ))}
            </div>
          ))}
        {filtered.length === 0 && (
          <Text tone="muted" className="pa-wb-addmenu__empty">{t('agent.wb.searchEmpty')}</Text>
        )}
      </div>
    </div>
  );

  return (
    <Flex direction="row" align="center" gap={4} className="pa-workbench__header">
      {workbench.active === null ? (
        <Text tone="secondary" className="pa-workbench__title">{t('agent.workbench.title')}</Text>
      ) : (
        <>
          <ScrollArea className="pa-workbench__tabs">
            <Flex direction="row" align="center" gap={2}>
              {workbench.tabs.map(id => {
                const meta = WORKBENCH_TOOLS.find(tool => tool.id === id);
                if (!meta) return null;
                const selected = workbench.active === id;
                return (
                  <Flex key={id} direction="row" align="center"
                    className="pa-wb-tab" data-pt-wb-tab={id}>
                    <Button
                      actionId={`wb.tab.${id}`}
                      emphasis={selected ? 'secondary' : 'quiet'}
                      density="compact"
                      aria-current={selected ? 'page' : undefined}
                      onActivate={() => workbench.setActive(id)}
                    >
                      <Icon iconId={meta.iconId} size={13} />
                      <span>{t(meta.labelKey)}</span>
                    </Button>
                    <IconButton
                      actionId={`wb.tab-close.${id}`}
                      iconId="close"
                      iconSize={11}
                      label={t('agent.common.cancel')}
                      emphasis="quiet"
                      density="compact"
                      data-pt-wb-close={id}
                      onActivate={() => workbench.closeTool(id)}
                    />
                  </Flex>
                );
              })}
            </Flex>
          </ScrollArea>
          <Popover label={t('agent.wb.add')} placement="bottom" content={addMenu}
            open={addOpen} onOpenChange={setAddOpen}>
            <IconButton actionId="wb.add-toggle" iconId="plus" iconSize={16}
              label={t('agent.wb.add')} emphasis="quiet" density="compact"
              data-pt-wb-add-toggle />
          </Popover>
        </>
      )}
      <IconButton actionId="wb.fold" iconId="panel-right-close" iconSize={16}
        label={t('agent.wb.hide')} emphasis="quiet" density="compact"
        data-pt-wb-fold onActivate={workbench.closePanel} />
    </Flex>
  );
}

function ActiveDock({
  active, messages, title, agentName, workspace, file, onFileChange, terminal, onTerminalChange, conversation, browser, onBrowserChange,
}: {
  active: WorkbenchToolId;
  messages: readonly ConversationMessage[];
  title: string;
  agentName: string;
  workspace: WorkspaceChoice;
  file: FileWorkspaceState;
  onFileChange: (state: FileWorkspaceState) => void;
  terminal: TerminalWorkspaceState;
  onTerminalChange: (state: TerminalWorkspaceState) => void;
  conversation: ConversationController;
  browser: BrowserSessionState;
  onBrowserChange: (update: (previous: BrowserSessionState) => BrowserSessionState) => void;
}) {
  switch (active) {
    case 'summary':
      return <SummaryDock messages={messages} title={title} agentName={agentName} />;
    case 'file':
      return <FileDock state={file} onChange={onFileChange}
        onSourceFeedback={conversation.stageSourceFeedback} />;
    case 'browser':
      return <BrowserDock state={browser} onChange={onBrowserChange} />;
    case 'terminal':
      return <TerminalDock workspace={workspace} state={terminal} onChange={onTerminalChange} />;
    case 'memory':
      return <MemoryDock />;
    case 'branches':
      return <BranchesDock controller={conversation} />;
    case 'schedule':
      return <ScheduleDock agentName={agentName} topicTitle={title} />;
    default:
      return null;
  }
}
