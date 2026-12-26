import type { PermissionMode } from '@peers-touch/ui-composite/agent-intervention';
import { api } from '../services/desktop_api';
import { log } from '../utils/logger';
import { createDesktopStore } from './createDesktopStore';

/**
 * Single shared permission-mode state for the workspace selector and the
 * intervention bar. The Rust `workspace-choices.json` store is the durable
 * source of truth; this store only mirrors the active choice for the UI and
 * persists changes through `agent_workspace_set_permission_mode`.
 */
export type AgentPermissionMode = PermissionMode;

const WIRE_TO_MODE: Record<string, AgentPermissionMode> = {
  ASK: 'ask',
  ACCEPT_EDITS: 'acceptEdits',
  TRUSTED_WORKSPACE: 'trustedWorkspace',
  PLAN: 'plan',
};

const MODE_TO_WIRE: Record<AgentPermissionMode, string> = {
  ask: 'ASK',
  acceptEdits: 'ACCEPT_EDITS',
  trustedWorkspace: 'TRUSTED_WORKSPACE',
  plan: 'PLAN',
};

/** Map a Station/Rust wire mode to the composite mode; unknown/empty = ask. */
export function wireToPermissionMode(wire?: string | null): AgentPermissionMode {
  return WIRE_TO_MODE[(wire ?? '').trim().toUpperCase()] ?? 'ask';
}

/** Map a composite mode to the canonical wire value sent to Rust/Station. */
export function permissionModeToWire(mode: AgentPermissionMode): string {
  return MODE_TO_WIRE[mode];
}

interface AgentPermissionModeState {
  mode: AgentPermissionMode;
  /** Hydrate from an `agent_workspace_list` payload without persisting. */
  hydrate: (wire?: string | null) => void;
  /** Optimistically update the mode and persist it for the active workspace. */
  setMode: (mode: AgentPermissionMode) => Promise<void>;
  /** Test-only reset to the conservative default. */
  resetForTest: () => void;
}

export const useAgentPermissionModeStore = createDesktopStore<AgentPermissionModeState>(
  'agentPermissionMode',
  (set, get) => ({
    mode: 'ask',
    hydrate: (wire) => set({ mode: wireToPermissionMode(wire) }),
    setMode: async (mode) => {
      const previous = get().mode;
      set({ mode });
      try {
        await api.agentWorkspaceSetPermissionMode(permissionModeToWire(mode));
      } catch (error) {
        log.warn('permission-mode', 'persist failed', { error: String(error) });
        set({ mode: previous });
      }
    },
    resetForTest: () => set({ mode: 'ask' }),
  }),
);
