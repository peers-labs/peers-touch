// @vitest-environment jsdom
import { create } from '@bufbuild/protobuf';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { MenuProps } from 'antd';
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
import { WorkspaceSelector } from './WorkspaceSelector';

const owner = vi.hoisted(() => ({
  manifests: [] as CapabilityManifest[],
  bindingsByAgentId: {} as Record<string, AgentCapabilityBinding[]>,
  upsertBinding: vi.fn(),
  workspace: { currentRoot: '/project', shellAccess: 'standard', choices: [] } as AgentWorkspaceState,
  list: vi.fn(),
  setShellAccess: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../../store/agentCapabilities', () => ({
  useAgentCapabilityStore: (selector: (state: Pick<AgentCapabilityState,
    'manifests' | 'bindingsByAgentId' | 'upsertBinding'>) => unknown) => selector(owner),
}));
vi.mock('../../services/desktop_api', () => ({
  api: { agentWorkspaceList: owner.list, agentWorkspaceSetShellAccess: owner.setShellAccess },
}));
vi.mock('../../utils/logger', () => ({ log: { warn: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@lobehub/ui', () => ({
  ActionIcon: () => null,
  Tag: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  toast: { error: owner.toast },
}));
vi.mock('react-layout-kit', () => ({
  Flexbox: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('antd', () => ({
  Dropdown: ({ menu, children }: { menu: MenuProps; children: ReactNode }) => (
    <div>
      {children}
      {menu.items?.flatMap(item => item && 'children' in item ? item.children ?? [] : [item])
        .map(item => item && 'onClick' in item ? (
          <button key={item.key} data-action={item.key} onClick={event => item.onClick?.({
            key: String(item.key), keyPath: [String(item.key)], domEvent: event,
            item: event.currentTarget, itemData: { key: String(item.key), label: item.label },
          })}>
            {item.label}
          </button>
        ) : null)}
    </div>
  ),
  Input: () => null,
  Modal: Object.assign(() => null, { confirm: owner.confirm }),
  theme: { useToken: () => ({ token: {} }) },
}));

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

async function choose(fullAccess: boolean) {
  const button = host.querySelector<HTMLButtonElement>(
    `[data-action="access-${fullAccess ? 'full' : 'standard'}"]`,
  );
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
    if (fullAccess) {
      const confirmations = owner.confirm.mock.calls;
      await confirmations[confirmations.length - 1][0].onOk();
    }
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  owner.workspace = { currentRoot: '/project', shellAccess: 'standard', choices: [] };
  owner.manifests = ['1', '2'].map(version => create(CapabilityManifestSchema, {
    capabilityId: 'shell.allowlist', version,
  }));
  owner.bindingsByAgentId = {};
  owner.list.mockImplementation(async () => owner.workspace);
  owner.setShellAccess.mockImplementation(async (full: boolean) => {
    owner.workspace = { ...owner.workspace, shellAccess: full ? 'full' : 'standard' };
    return owner.workspace;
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
  await act(async () => root.render(<WorkspaceSelector agentId="agent" agentVersion={9} />));
  await choose(true);
  expect(owner.setShellAccess).toHaveBeenCalledWith(true);
  expect(owner.upsertBinding).toHaveBeenCalledExactlyOnceWith({
    bindingId: 'shell-binding', agentId: 'agent', capabilityId: 'shell.allowlist',
    capabilityVersion: version, enabled: true, approvalPolicy: CapabilityApprovalPolicy.AUTO,
    expectedAgentVersion: 9, expectedBindingRevision: 7n, idempotencyKey: expect.any(String),
  });
  expect(owner.toast).not.toHaveBeenCalled();
});

it('Standard restores manual approval on the currently bound version', async () => {
  bind('2', CapabilityApprovalPolicy.AUTO);
  owner.workspace.shellAccess = 'full';
  await act(async () => root.render(<WorkspaceSelector agentId="agent" agentVersion={9} />));
  await choose(false);
  expect(owner.setShellAccess).toHaveBeenCalledWith(false);
  expect(owner.upsertBinding).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    capabilityVersion: '2', approvalPolicy: CapabilityApprovalPolicy.MANUAL,
    expectedBindingRevision: 7n,
  }));
});

it.each(['unbound', 'disabled', 'missing-version', 'already-auto'])(
  'Full Access does not create, enable or replace a %s binding', async mode => {
    if (mode !== 'unbound') {
      const binding = bind();
      if (mode === 'disabled') binding.enabled = false;
      if (mode === 'missing-version') binding.capabilityVersion = 'unavailable';
      if (mode === 'already-auto') binding.approvalPolicy = CapabilityApprovalPolicy.AUTO;
    }
    await act(async () => root.render(<WorkspaceSelector agentId="agent" agentVersion={9} />));
    await choose(true);
    expect(owner.setShellAccess).toHaveBeenCalledWith(true);
    expect(owner.upsertBinding).not.toHaveBeenCalled();
  },
);
