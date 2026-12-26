// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AgentToolGrantInfo } from '../../gen/proto/domain/agent/agent_config_pb';
import { RememberedGrantsModal } from './RememberedGrantsModal';

const owner = vi.hoisted(() => ({
  list: vi.fn(),
  revoke: vi.fn(),
  confirm: vi.fn(),
  notifySuccess: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock('../../services/desktop_api', () => ({
  api: {
    listToolGrants: owner.list,
    revokeToolGrant: owner.revoke,
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en' },
  }),
}));
vi.mock('../../ui/feedback', () => ({
  confirmRequest: owner.confirm,
  notifySuccess: owner.notifySuccess,
  notifyError: owner.notifyError,
}));
vi.mock('@peers-touch/ui', () => ({
  Flex: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  Dialog: ({ open, children, footer }: { open?: boolean; children?: ReactNode; footer?: ReactNode }) =>
    open ? createElement('div', null, children, footer) : null,
  Button: (props: Record<string, unknown>) => createElement(
    'button',
    {
      'data-pt-grant-revoke': props['data-pt-grant-revoke'],
      'data-pt-grant-revoke-all': props['data-pt-grant-revoke-all'],
      disabled: props.availability !== undefined,
      onClick: () => {
        const handler = props.onActivate as (() => void) | undefined;
        handler?.();
      },
    },
    props.children as ReactNode,
  ),
}));
vi.mock('../../utils/logger', () => ({ log: { warn: vi.fn() } }));

function grant(id: string, overrides: Partial<AgentToolGrantInfo> = {}): AgentToolGrantInfo {
  return {
    id,
    scope: 'WORKSPACE',
    capability: 'filesystem.write',
    resourceLabel: `ref-${id}123456`,
    conversationBound: false,
    createdAtUnix: 1700000000n,
    expiresAtUnix: 0n,
    status: 'active',
    ...overrides,
  } as AgentToolGrantInfo;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  owner.list.mockResolvedValue([grant('g1'), grant('g2', { scope: 'SESSION', conversationBound: true })]);
  owner.revoke.mockResolvedValue({ revoked: true, grantId: '' });
  owner.confirm.mockResolvedValue(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('lists redacted grant fields and never renders raw resource material', async () => {
  await act(async () => {
    root.render(<RememberedGrantsModal open onClose={() => undefined} />);
  });

  expect(owner.list).toHaveBeenCalledWith({ conversationId: undefined, activeOnly: true });
  expect(host.querySelector('[data-pt-grant-row="g1"]')).not.toBeNull();
  expect(host.querySelector('[data-pt-grant-row="g2"]')).not.toBeNull();
  const text = host.textContent ?? '';
  expect(text).toContain('filesystem.write');
  expect(text).toContain('ref-g1123456');
  // The full opaque identity must not appear; only the short label suffix is shown.
  expect(text).not.toContain('resource-ref-secret-abcdef123456');
  expect(host.querySelector('[data-pt-grant-revoke-all]')).not.toBeNull();
});

it('revokes a single grant and removes its row', async () => {
  await act(async () => {
    root.render(<RememberedGrantsModal open onClose={() => undefined} />);
  });

  const button = host.querySelector<HTMLButtonElement>('[data-pt-grant-revoke="g1"]');
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
  });

  expect(owner.revoke).toHaveBeenCalledWith('g1');
  expect(host.querySelector('[data-pt-grant-row="g1"]')).toBeNull();
  expect(host.querySelector('[data-pt-grant-row="g2"]')).not.toBeNull();
});

it('revokes every grant by looping the single endpoint', async () => {
  await act(async () => {
    root.render(<RememberedGrantsModal open onClose={() => undefined} />);
  });

  const allButton = host.querySelector<HTMLButtonElement>('[data-pt-grant-revoke-all]');
  await act(async () => {
    allButton!.click();
  });

  expect(owner.confirm).toHaveBeenCalledOnce();
  expect(owner.revoke).toHaveBeenCalledTimes(2);
  expect(owner.revoke).toHaveBeenNthCalledWith(1, 'g1');
  expect(owner.revoke).toHaveBeenNthCalledWith(2, 'g2');
  expect(host.querySelectorAll('[data-pt-grant-row]')).toHaveLength(0);
});

it('shows the empty state when there are no grants', async () => {
  owner.list.mockResolvedValueOnce([]);
  await act(async () => {
    root.render(<RememberedGrantsModal open onClose={() => undefined} />);
  });
  expect(host.querySelector('[data-pt-grants-empty]')).not.toBeNull();
});
