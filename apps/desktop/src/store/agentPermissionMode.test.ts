import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiOwner = vi.hoisted(() => ({
  setPermissionMode: vi.fn(async (_mode: string) => ({ permissionMode: 'ACCEPT_EDITS' })),
}));

vi.mock('../services/desktop_api', () => ({
  api: {
    agentWorkspaceSetPermissionMode: (mode: string) => apiOwner.setPermissionMode(mode),
  },
}));

import {
  permissionModeToWire,
  useAgentPermissionModeStore,
  wireToPermissionMode,
} from './agentPermissionMode';

describe('agentPermissionMode wire mapping', () => {
  it.each([
    ['ASK', 'ask'],
    ['ask', 'ask'],
    [' ACCEPT_EDITS ', 'acceptEdits'],
    ['trusted_workspace', 'trustedWorkspace'],
    ['PLAN', 'plan'],
  ] as const)('maps %j to %s', (wire, mode) => {
    expect(wireToPermissionMode(wire)).toBe(mode);
  });

  it('fail-closes empty, unknown and null wire values to ask', () => {
    expect(wireToPermissionMode('')).toBe('ask');
    expect(wireToPermissionMode(null)).toBe('ask');
    expect(wireToPermissionMode(undefined)).toBe('ask');
    expect(wireToPermissionMode('BYPASS')).toBe('ask');
  });

  it('maps every composite mode back to its canonical wire value', () => {
    expect(permissionModeToWire('ask')).toBe('ASK');
    expect(permissionModeToWire('acceptEdits')).toBe('ACCEPT_EDITS');
    expect(permissionModeToWire('trustedWorkspace')).toBe('TRUSTED_WORKSPACE');
    expect(permissionModeToWire('plan')).toBe('PLAN');
  });
});

describe('useAgentPermissionModeStore', () => {
  beforeEach(() => {
    apiOwner.setPermissionMode.mockClear();
    useAgentPermissionModeStore.getState().resetForTest();
  });

  it('hydrates without persisting', () => {
    useAgentPermissionModeStore.getState().hydrate('PLAN');
    expect(useAgentPermissionModeStore.getState().mode).toBe('plan');
    expect(apiOwner.setPermissionMode).not.toHaveBeenCalled();
  });

  it('persists the optimistic mode through the Rust command', async () => {
    await useAgentPermissionModeStore.getState().setMode('acceptEdits');
    expect(useAgentPermissionModeStore.getState().mode).toBe('acceptEdits');
    expect(apiOwner.setPermissionMode).toHaveBeenCalledExactlyOnceWith('ACCEPT_EDITS');
  });

  it('rolls back to the previous mode when persistence fails', async () => {
    apiOwner.setPermissionMode.mockRejectedValueOnce(new Error('device unavailable'));
    await useAgentPermissionModeStore.getState().setMode('plan');
    expect(useAgentPermissionModeStore.getState().mode).toBe('ask');
    expect(apiOwner.setPermissionMode).toHaveBeenCalledExactlyOnceWith('PLAN');
  });

  it('keeps the optimistic mode when persistence succeeds after a later change', async () => {
    const pending = useAgentPermissionModeStore.getState().setMode('plan');
    expect(useAgentPermissionModeStore.getState().mode).toBe('plan');
    await pending;
    expect(useAgentPermissionModeStore.getState().mode).toBe('plan');
  });
});
