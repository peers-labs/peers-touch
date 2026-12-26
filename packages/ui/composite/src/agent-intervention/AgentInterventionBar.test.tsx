import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { AgentInterventionBar, type AgentInterventionDecision } from './AgentInterventionBar';
import type { InterventionRequest } from './intervention-policy';

let host: HTMLDivElement;
let root: Root;

const request: InterventionRequest = {
  id: 'r1',
  batchId: 'b1',
  ordinal: 1,
  capability: 'local_file_write',
  family: 'file',
  toolLabel: 'local_file_write',
  body: 'write',
  runtime: 'DIRECT_MODEL',
  adapter: 'direct-model',
  source: 'peers_capability',
  root: '~/code/peers-agent',
  path: '~/code/peers-agent/src/a.ts',
  breadcrumb: ['src', 'a.ts'],
  risk: 'normal',
  rememberable: true,
  scopeOptions: ['ONCE', 'SESSION', 'WORKSPACE'],
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(content: ReactNode) {
  return act(async () => root.render(<UIProvider>{content}</UIProvider>));
}

it('renders the three numbered choices for a normal call', async () => {
  await render(<AgentInterventionBar request={request} mode="ask" />);
  expect(host.querySelectorAll('[data-pt-intervention-choice]').length).toBe(3);
  expect(host.querySelector('[data-pt-intervention-choice="once"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="remember"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="reject"]')).toBeTruthy();
});

it('renders only the scopes advertised by the request', async () => {
  const sessionOnly: InterventionRequest = {
    ...request,
    scopeOptions: ['ONCE', 'SESSION'],
  };
  await render(<AgentInterventionBar request={sessionOnly} mode="ask" />);
  expect(host.querySelector('[data-pt-intervention-scope="SESSION"]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-scope="WORKSPACE"]')).toBeFalsy();
});

it('digit 3 expands the reason field and Enter submits a reject decision', async () => {
  const decisions: AgentInterventionDecision[] = [];
  await render(
    <AgentInterventionBar request={request} mode="ask" onDecision={(d) => decisions.push(d)} />,
  );
  const submit = host.querySelector<HTMLElement>('[data-pt-intervention-submit]')!;
  submit.focus();
  await act(async () => {
    submit.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
  });
  const reason = host.querySelector<HTMLTextAreaElement>('[data-pt-intervention-reason]');
  expect(reason).toBeTruthy();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(reason, 'only edit src');
    reason!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    reason!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(decisions).toHaveLength(1);
  expect(decisions[0].choice).toBe('reject');
  expect(decisions[0].reason).toBe('only edit src');
});

it('clicking row 1 submits an ONCE allow decision immediately', async () => {
  const decisions: AgentInterventionDecision[] = [];
  await render(
    <AgentInterventionBar request={request} mode="ask" onDecision={(d) => decisions.push(d)} />,
  );
  const row = host.querySelector<HTMLElement>('[data-pt-intervention-choice="once"]')!;
  await act(async () => row.click());
  expect(decisions).toEqual([{ choice: 'once', scope: 'SESSION', reason: '' }]);
});

it('hides remember and offers hard reject for a blacklisted call', async () => {
  const blacklisted: InterventionRequest = {
    ...request,
    body: 'shell',
    family: 'shell',
    command: 'rm -rf /',
    risk: 'blacklist',
    blacklistRule: 'destructive_system_command',
    rememberable: false,
    scopeOptions: ['ONCE'],
  };
  await render(<AgentInterventionBar request={blacklisted} mode="ask" />);
  expect(host.querySelector('[data-pt-intervention-blacklist]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="remember"]')).toBeFalsy();
  expect(host.querySelector('[data-pt-intervention-reject-hard]')).toBeTruthy();
});

it('does not offer remember for an out-of-root read', async () => {
  const outOfRoot: InterventionRequest = {
    ...request,
    body: 'read',
    risk: 'out-of-root',
    rememberable: false,
    scopeOptions: ['ONCE'],
  };
  await render(<AgentInterventionBar request={outOfRoot} mode="acceptEdits" />);
  expect(host.querySelector('[data-pt-intervention-out-of-root]')).toBeTruthy();
  expect(host.querySelector('[data-pt-intervention-choice="remember"]')).toBeFalsy();
});

it('renders a synthesized diff with stat chips, char count and matches', async () => {
  const editRequest: InterventionRequest = {
    ...request,
    body: 'edit',
    charCount: 12,
    matchCount: 2,
    diff: {
      added: 1,
      removed: 1,
      hunks: [
        {
          header: '',
          lines: [
            { type: 'ctx', text: 'keep' },
            { type: 'del', text: 'old' },
            { type: 'add', text: 'new' },
          ],
        },
      ],
    },
  };
  await render(<AgentInterventionBar request={editRequest} mode="ask" />);
  const diff = host.querySelector('[data-pt-intervention-diff]');
  expect(diff).toBeTruthy();
  expect(diff?.querySelectorAll('.ptc-iv-diff-line')).toHaveLength(3);
  expect(diff?.querySelector('.ptc-iv-diff-stat .add')?.textContent).toContain('1');
  expect(diff?.querySelector('.ptc-iv-diff-stat .del')?.textContent).toContain('1');
  expect(host.querySelector('[data-pt-intervention-match-count]')).toBeTruthy();
  expect(host.textContent).toContain('12');
});

it('renders the timeout chip for a shell request', async () => {
  const shellRequest: InterventionRequest = {
    ...request,
    body: 'shell',
    family: 'shell',
    command: 'pnpm test',
    timeoutSec: 30,
  };
  await render(<AgentInterventionBar request={shellRequest} mode="ask" />);
  expect(host.querySelector('[data-pt-intervention-command]')).toBeTruthy();
  expect(host.textContent).toContain('30s');
});
