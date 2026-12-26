// @vitest-environment jsdom
import { create } from '@bufbuild/protobuf';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { UIProvider } from '@peers-touch/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AgentCapabilityBindingSchema,
  CapabilityApprovalPolicy,
  CapabilityManifestSchema,
  type AgentCapabilityBinding,
  type CapabilityManifest,
} from '../../gen/proto/domain/agent/capability_pb';
import type { AgentWorkspaceState } from '../../services/desktop_api';
import type { AgentCapabilityState } from '../../store/agentCapabilities';
import { useAgentPermissionModeStore } from '../../store/agentPermissionMode';
import { WorkspaceSelector } from './WorkspaceSelector';

const owner = vi.hoisted(() => ({
  manifests: [] as CapabilityManifest[],
  bindingsByAgentId: {} as Record<string, AgentCapabilityBinding[]>,
  upsertBinding: vi.fn(),
  workspace: {
    currentRoot: '/project', shellAccess: 'standard', permissionMode: 'ask', choices: [],
  } as AgentWorkspaceState,
  list: vi.fn(),
  setShellAccess: vi.fn(),
  setPermissionMode: vi.fn(async (_mode: string) => ({ permissionMode: 'ACCEPT_EDITS' })),
  confirm: vi.fn(async () => true),
  notifyError: vi.fn(),
}));

vi.mock('../../store/agentCapabilities', () => ({
  useAgentCapabilityStore: (selector: (state: Pick<AgentCapabilityState,
    'manifests' | 'bindingsByAgentId' | 'upsertBinding'>) => unknown) => selector(owner),
}));
vi.mock('../../services/desktop_api', () => ({
  api: {
    agentWorkspaceList: owner.list,
    agentWorkspaceSetShellAccess: owner.setShellAccess,
    agentWorkspaceSetPermissionMode: owner.setPermissionMode,
  },
}));
vi.mock('../../utils/logger', () => ({ log: { warn: vi.fn() } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../../ui/feedback', () => ({
  confirmRequest: owner.confirm,
  notifySuccess: vi.fn(),
  notifyError: owner.notifyError,
}));

// peers-ui UIProvider reads matchMedia during state initialization.
if (!window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

let root: Root;
let host: HTMLDivElement;

function bind(version = '2', policy = CapabilityApprovalPolicy.MANUAL) {
  const binding = create(AgentCapabilityBindingSchema, {
    bindingId: 'shell-binding', agentId: 'agent', capabilityId: 'shell.allowlist',
    capabilityVersion: version, enabled: true, approvalPolicy: policy, revision: 7n,
  });
  owner.bindingsByAgentId.agent = [binding];
  return binding;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openMenu(): Promise<void> {
  const trigger = host.querySelector<HTMLButtonElement>('[data-pt-agent-workspace-selector]');
  expect(trigger).not.toBeNull();
  await act(async () => trigger!.click());
  await settle();
}

function row(fullAccess: boolean): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `[data-action-id="workspace.access-${fullAccess ? 'full' : 'standard'}"]`,
  );
}

async function choose(fullAccess: boolean) {
  await openMenu();
  const button = row(fullAccess);
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
    await settle();
    if (fullAccess) await settle();
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  useAgentPermissionModeStore.getState().resetForTest();
  owner.workspace = {
    currentRoot: '/project', shellAccess: 'standard', permissionMode: 'ask', choices: [],
  };
  owner.manifests = ['1', '2'].map(version => create(CapabilityManifestSchema, {
    capabilityId: 'shell.allowlist', version,
  }));
  owner.bindingsByAgentId = {};
  owner.list.mockImplementation(async () => owner.workspace);
  owner.setShellAccess.mockImplementation(async (full: boolean) => {
    owner.workspace = {
      ...owner.workspace,
      shellAccess: full ? 'full' : 'standard',
      permissionMode: full ? 'TRUSTED_WORKSPACE' : 'ASK',
    };
    return owner.workspace;
  });
  // Mirror the Rust command: the persisted mode is what agent_workspace_list
  // returns on the following refresh.
  owner.setPermissionMode.mockImplementation(async (mode: string) => {
    owner.workspace = { ...owner.workspace, permissionMode: mode };
    return { permissionMode: mode };
  });
  owner.upsertBinding.mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(['1', '2'])('Full Access preserves binding version %s regardless of catalog order', async version => {
  bind(version);
  if (version === '1') owner.manifests.reverse();
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await choose(true);
  expect(owner.setShellAccess).toHaveBeenCalledWith(true);
  expect(owner.upsertBinding).toHaveBeenCalledExactlyOnceWith({
    bindingId: 'shell-binding', agentId: 'agent', capabilityId: 'shell.allowlist',
    capabilityVersion: version, enabled: true, approvalPolicy: CapabilityApprovalPolicy.AUTO,
    expectedAgentVersion: 9, expectedBindingRevision: 7n, idempotencyKey: expect.any(String),
  });
  expect(owner.notifyError).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(owner.setPermissionMode).toHaveBeenCalledWith('TRUSTED_WORKSPACE'));
});

it('Standard restores manual approval on the currently bound version', async () => {
  bind('2', CapabilityApprovalPolicy.AUTO);
  owner.workspace.shellAccess = 'full';
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await choose(false);
  expect(owner.setShellAccess).toHaveBeenCalledWith(false);
  expect(owner.upsertBinding).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    capabilityVersion: '2', approvalPolicy: CapabilityApprovalPolicy.MANUAL,
    expectedBindingRevision: 7n,
  }));
  await vi.waitFor(() => expect(owner.setPermissionMode).toHaveBeenCalledWith('ASK'));
});

it('accept-edits persists ACCEPT_EDITS without changing shell access or bindings', async () => {
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await openMenu();
  const editRow = host.querySelector<HTMLButtonElement>('[data-action-id="workspace.access-accept-edits"]')!;
  expect(editRow).toBeTruthy();
  await act(async () => editRow.click());
  await vi.waitFor(() =>
    expect(owner.setPermissionMode).toHaveBeenCalledExactlyOnceWith('ACCEPT_EDITS'));
  expect(owner.setShellAccess).not.toHaveBeenCalled();
  expect(owner.upsertBinding).not.toHaveBeenCalled();
  const active = host.querySelector('[data-pt-workspace-row="active"]');
  expect(active).toBeTruthy();
});

it('plan persists PLAN and leaves the shell access choice untouched', async () => {
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await openMenu();
  const planRow = host.querySelector<HTMLButtonElement>('[data-action-id="workspace.access-plan"]')!;
  await act(async () => planRow.click());
  await vi.waitFor(() => expect(owner.setPermissionMode).toHaveBeenCalledExactlyOnceWith('PLAN'));
  expect(owner.setShellAccess).not.toHaveBeenCalled();
});

it('does not persist ASK from the standard row when Full Access is off', async () => {
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await openMenu();
  const standardRow = row(false)!;
  await act(async () => standardRow.click());
  expect(owner.setPermissionMode).not.toHaveBeenCalled();
});

it('hydrates the active mode from the workspace list payload', async () => {
  owner.workspace.permissionMode = 'plan';
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await openMenu();
  await vi.waitFor(() => {
    expect(host.querySelector('[data-pt-workspace-row="active"]')).toBeTruthy();
  });
  expect(owner.setPermissionMode).not.toHaveBeenCalled();
});

it('keeps Trusted row inactive until shell Full Access is confirmed', async () => {
  await act(async () => root.render(
    <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
  ));
  await openMenu();
  const trustedRow = row(true)!;
  expect(trustedRow).toBeTruthy();
  await act(async () => trustedRow.click());
  await vi.waitFor(() => {
    expect(host.querySelector('[data-pt-workspace-row="active"]')).toBeTruthy();
  });
  expect(owner.setShellAccess).toHaveBeenCalledWith(true);
});

it.each(['unbound', 'disabled', 'missing-version', 'already-auto'])(
  'Full Access does not create, enable or replace a %s binding', async mode => {
    if (mode !== 'unbound') {
      const binding = bind();
      if (mode === 'disabled') binding.enabled = false;
      if (mode === 'missing-version') binding.capabilityVersion = 'unavailable';
      if (mode === 'already-auto') binding.approvalPolicy = CapabilityApprovalPolicy.AUTO;
    }
    await act(async () => root.render(
      <UIProvider><WorkspaceSelector agentId="agent" agentVersion={9} /></UIProvider>,
    ));
    await choose(true);
    expect(owner.setShellAccess).toHaveBeenCalledWith(true);
    expect(owner.upsertBinding).not.toHaveBeenCalled();
  },
);
