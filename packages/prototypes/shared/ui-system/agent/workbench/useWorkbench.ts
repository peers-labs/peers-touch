/**
 * useWorkbench — local mirror of the production workbenchTabs store contract.
 *
 * Same three-state model as the Trae-style right work area:
 *  - closed: a floating icon rail is the only entry;
 *  - open with no active tool: the launcher lists every tool;
 *  - open with tabs: the strip and add menu manage the tool set.
 * Closing the last tab returns to the launcher while keeping the panel open;
 * only the fold control hides it. Dock data stays in this module owner while
 * views unmount; the shared layout bounds the preferred width.
 */
import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { WORKBENCH_PANEL_WIDTH, type WorkbenchToolId } from '../types';
import type { OutputView } from '../conversation/types';
import type { FileWorkspaceState } from './docks/FileDock';
import type { TerminalWorkspaceState } from './docks/TerminalDock';
import { createBrowserSession, navigateBrowser } from './docks/browser-state';
import type { BrowserSessionState } from './types';
export { resolveWorkbenchGeometry, type WorkbenchGeometry } from '@peers-touch/ui';

export const DEFAULT_PANEL_WIDTH = WORKBENCH_PANEL_WIDTH;
export const MIN_PANEL_WIDTH = 260;

export interface WorkbenchState {
  panelOpen: boolean;
  panelWidth: number;
  tabs: readonly WorkbenchToolId[];
  active: WorkbenchToolId | null;
  files: Record<string, FileWorkspaceState>;
  setFiles: Dispatch<SetStateAction<Record<string, FileWorkspaceState>>>;
  terminals: Record<string, TerminalWorkspaceState>;
  setTerminals: Dispatch<SetStateAction<Record<string, TerminalWorkspaceState>>>;
  browser: BrowserSessionState;
  setBrowser: Dispatch<SetStateAction<BrowserSessionState>>;
  fileLocation: { path: string; workspaceId: string } | null;
  openFileLocation: (path: string, workspaceId: string) => void;
  clearFileLocation: () => void;
  openBrowserLocation: (url: string) => void;
  /** Artifact currently previewed in the context-only `output` dock. */
  activeOutput: OutputView | null;
  openOutput: (output: OutputView) => void;
  openPanel: () => void;
  closePanel: () => void;
  setPanelWidth: (width: number) => void;
  openTool: (tool: WorkbenchToolId) => void;
  closeTool: (tool: WorkbenchToolId) => void;
  setActive: (tool: WorkbenchToolId) => void;
}

export function useWorkbench(): WorkbenchState {
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelWidth, setPanelWidthState] = useState(DEFAULT_PANEL_WIDTH);
  const [tabs, setTabs] = useState<readonly WorkbenchToolId[]>([]);
  const [active, setActiveTool] = useState<WorkbenchToolId | null>(null);
  const [files, setFiles] = useState<WorkbenchState['files']>({});
  const [terminals, setTerminals] = useState<WorkbenchState['terminals']>({});
  const [browser, setBrowser] = useState(createBrowserSession);
  const [fileLocation, setFileLocation] = useState<WorkbenchState['fileLocation']>(null);
  const [activeOutput, setActiveOutput] = useState<OutputView | null>(null);

  const openPanel = useCallback(() => setPanelOpen(true), []);
  const closePanel = useCallback(() => setPanelOpen(false), []);
  const setPanelWidth = useCallback((width: number) => {
    if (!Number.isFinite(width)) return;
    setPanelWidthState(previous => (width === previous ? previous : Math.max(MIN_PANEL_WIDTH, width)));
  }, []);

  const openTool = useCallback((tool: WorkbenchToolId) => {
    setPanelOpen(true);
    setTabs(previous => (previous.includes(tool) ? previous : [...previous, tool]));
    setActiveTool(tool);
  }, []);

  const closeTool = useCallback((tool: WorkbenchToolId) => {
    setTabs(previous => previous.filter(item => item !== tool));
    if (tool === 'output') setActiveOutput(null);
    setActiveTool(current => {
      if (current !== tool) return current;
      // The panel stays open; closing the last tab falls back to the launcher.
      const remaining = tabs.filter(item => item !== tool);
      return remaining[remaining.length - 1] ?? null;
    });
  }, [tabs]);

  const openFileLocation = useCallback((path: string, workspaceId: string) => {
    setFileLocation({ path, workspaceId });
    openTool('file');
  }, [openTool]);
  const clearFileLocation = useCallback(() => setFileLocation(null), []);
  const openBrowserLocation = useCallback((url: string) => {
    setBrowser(previous => navigateBrowser(previous, url));
    openTool('browser');
  }, [openTool]);
  const openOutput = useCallback((output: OutputView) => {
    setActiveOutput(output);
    openTool('output');
  }, [openTool]);

  const setActive = useCallback((tool: WorkbenchToolId) => {
    setActiveTool(current => (tabs.includes(tool) ? tool : current));
  }, [tabs]);

  return {
    panelOpen, panelWidth, tabs, active, files, setFiles, terminals, setTerminals, browser, setBrowser,
    fileLocation, openFileLocation, clearFileLocation, openBrowserLocation,
    activeOutput, openOutput,
    openPanel, closePanel, setPanelWidth, openTool, closeTool, setActive,
  };
}
