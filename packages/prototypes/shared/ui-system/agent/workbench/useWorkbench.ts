/**
 * useWorkbench — local mirror of the production workbenchTabs store contract.
 *
 * Same three-state model as the Trae-style right work area:
 *  - closed: a floating icon rail is the only entry;
 *  - open with no active tool: the launcher lists every tool;
 *  - open with tabs: the strip and add menu manage the tool set.
 * Closing the last tab returns to the launcher while keeping the panel open;
 * only the fold control hides it. Width is clamped like the store clamp.
 */
import { useCallback, useState } from 'react';
import { WORKBENCH_PANEL_WIDTH, type WorkbenchToolId } from '../types';

export const DEFAULT_PANEL_WIDTH = WORKBENCH_PANEL_WIDTH;
export const MIN_PANEL_WIDTH = 260;

export interface WorkbenchGeometry {
  size: number;
  minimum: number;
  maximum: number;
  fullyCovering: boolean;
}

/** Preference is retained while the overlay is temporarily bounded by its host. */
export function resolveWorkbenchGeometry(preferredWidth: number, availableWidth: number): WorkbenchGeometry {
  const maximum = Math.max(0, availableWidth);
  const minimum = Math.min(MIN_PANEL_WIDTH, maximum);
  const size = Math.min(maximum, Math.max(minimum, preferredWidth));
  return { size, minimum, maximum, fullyCovering: maximum > 0 && size >= maximum };
}

export interface WorkbenchState {
  panelOpen: boolean;
  panelWidth: number;
  tabs: readonly WorkbenchToolId[];
  active: WorkbenchToolId | null;
  fileLocation: { path: string; workspaceId: string } | null;
  openFileLocation: (path: string, workspaceId: string) => void;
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
  const [fileLocation, setFileLocation] = useState<WorkbenchState['fileLocation']>(null);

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

  const setActive = useCallback((tool: WorkbenchToolId) => {
    setActiveTool(current => (tabs.includes(tool) ? tool : current));
  }, [tabs]);

  return {
    panelOpen, panelWidth, tabs, active, fileLocation, openFileLocation,
    openPanel, closePanel, setPanelWidth, openTool, closeTool, setActive,
  };
}
