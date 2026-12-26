import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { makeTranslate } from '../../prefs';
import { WorkItemHoverCard } from './WorkItemRow';
import type { WorkItem } from './work-item-model';

let root: Root;
let mount: HTMLDivElement;
const t = makeTranslate('zh-CN');

const item: WorkItem = {
  key: 'topic:tz',
  kind: 'topic',
  id: 'tz',
  title: 'OAuth 授权排查',
  agentId: 'peer',
  agent: {
    id: 'peer', name: 'P 小派', avatarMode: 'initial', avatarValue: 'P', status: 'active',
  },
  done: false,
  tone: 'active',
  rank: 2,
  time: 0,
  messageCount: 14,
  latestPreview: '已核对 refresh token 的 scope 仍在有效期。',
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.unstubAllGlobals();
});

function renderCard(props: Parameters<typeof WorkItemHoverCard>[0]) {
  act(() => {
    root.render(<UIProvider><WorkItemHoverCard {...props} /></UIProvider>);
  });
}

describe('WorkItemHoverCard latest activity', () => {
  it('shows the newest preview excerpt', () => {
    renderCard({ item, t, showAgent: false });
    const latest = mount.querySelector('[data-pt-work-card-latest="topic:tz"]');
    expect(latest?.textContent).toContain('refresh token');
  });

  it('hides the owning agent identity inside the Agents perspective', () => {
    renderCard({ item, t, showAgent: false });
    const card = mount.querySelector('[data-pt-work-card="topic:tz"]');
    expect(card?.textContent).not.toContain('P 小派');
  });

  it('keeps the agent identity in the cross-agent Tasks perspective by default', () => {
    renderCard({ item, t });
    expect(mount.querySelector('[data-pt-work-card="topic:tz"]')?.textContent).toContain('P 小派');
  });

  it('labels a running topic and renders the pulse marker', () => {
    renderCard({ item: { ...item, latestRunning: true }, t, showAgent: false });
    const status = mount.querySelector('.pa-task-card__status');
    expect(status?.textContent).toContain('进行中');
    expect(mount.querySelector('.pa-task-card__pulse')).not.toBeNull();
  });
});
