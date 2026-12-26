// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const readPersonalization = vi.fn();
const writePersonalization = vi.fn();
const agentRailOrderGet = vi.fn();
const agentRailOrderSet = vi.fn();

vi.mock('../../../runtimes/personalization', () => ({
  readPersonalization: (...args: unknown[]) => readPersonalization(...args),
  writePersonalization: (...args: unknown[]) => writePersonalization(...args),
}));

vi.mock('../../../services/desktop_api', () => ({
  api: {
    agentRailOrderGet: (...args: unknown[]) => agentRailOrderGet(...args),
    agentRailOrderSet: (...args: unknown[]) => agentRailOrderSet(...args),
  },
}));

vi.mock('../../../utils/logger', () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { railOrderCoordinator, useRailManualOrder, useRailOrderSync } from './useRailManualOrder';

let host: HTMLDivElement;
let root: Root;
let latest: { order: string[]; commit: (next: string[]) => void } | null = null;

function Harness({ storageKey }: { storageKey: string | null }) {
  const [order, commit] = useRailManualOrder(storageKey);
  latest = { order, commit };
  return <div data-order={order.join(',')} />;
}

let syncLatest: ReturnType<typeof useRailOrderSync> | null = null;
function SyncHarness() {
  syncLatest = useRailOrderSync();
  return <div data-tasks={syncLatest.tasks.join(',')} data-agents={syncLatest.agents.join(',')} />;
}

async function flushDebounce(ms = 460) {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  readPersonalization.mockReset();
  writePersonalization.mockReset().mockResolvedValue(true);
  agentRailOrderGet.mockReset();
  agentRailOrderSet.mockReset();
  // Default to an unavailable Station so the L2/personalization fallback path
  // is deterministic; sync tests override with resolved server payloads.
  agentRailOrderGet.mockRejectedValue(new Error('station unavailable'));
  window.localStorage.clear();
  railOrderCoordinator.resetForTest();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  latest = null;
  syncLatest = null;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('useRailManualOrder actor scope (L2 fallback)', () => {
  it('hydrates from the actor-scoped preference and commits JSON', async () => {
    readPersonalization.mockResolvedValue(JSON.stringify(['topic:a', 'topic:b']));
    await act(async () => {
      root.render(<Harness storageKey="peers.rail.order.v1.tasks" />);
    });
    expect(latest?.order).toEqual(['topic:a', 'topic:b']);
    await act(async () => {
      latest?.commit(['topic:b', 'topic:a']);
    });
    expect(writePersonalization).toHaveBeenCalledWith(
      'peers.rail.order.v1.tasks',
      JSON.stringify(['topic:b', 'topic:a']),
    );
  });

  it('migrates legacy app-global localStorage once into actor scope and removes it', async () => {
    readPersonalization.mockResolvedValue(null);
    window.localStorage.setItem('peers.rail.order.v1.agents', JSON.stringify(['agent:2', 'agent:1']));
    await act(async () => {
      root.render(<Harness storageKey="peers.rail.order.v1.agents" />);
    });
    expect(latest?.order).toEqual(['agent:2', 'agent:1']);
    expect(writePersonalization).toHaveBeenCalledWith(
      'peers.rail.order.v1.agents',
      JSON.stringify(['agent:2', 'agent:1']),
    );
    expect(window.localStorage.getItem('peers.rail.order.v1.agents')).toBeNull();
  });

  it('stays empty without a storage key', async () => {
    await act(async () => {
      root.render(<Harness storageKey={null} />);
    });
    expect(latest?.order).toEqual([]);
    expect(readPersonalization).not.toHaveBeenCalled();
  });
});

describe('useRailManualOrder L1 server sync', () => {
  it('hydrates both perspectives from the authoritative server row', async () => {
    agentRailOrderGet.mockResolvedValue({
      task_keys: ['task:srv-1', 'topic:srv-2'],
      agent_ids: ['agent-srv'],
      revision: 7,
    });
    await act(async () => {
      root.render(<SyncHarness />);
    });
    expect(agentRailOrderGet).toHaveBeenCalledTimes(1);
    expect(syncLatest?.tasks).toEqual(['task:srv-1', 'topic:srv-2']);
    expect(syncLatest?.agents).toEqual(['agent-srv']);
    expect(syncLatest?.revision).toBe(7);
    expect(syncLatest?.phase).toBe('synced');
  });

  it('keeps the local draft when the server has no row (revision 0)', async () => {
    readPersonalization.mockResolvedValue(JSON.stringify(['topic:local']));
    agentRailOrderGet.mockResolvedValue({ task_keys: [], agent_ids: [], revision: 0 });
    await act(async () => {
      root.render(<Harness storageKey="peers.rail.order.v1.tasks" />);
    });
    expect(latest?.order).toEqual(['topic:local']);
  });

  it('debounces a commit and sets the composite order with the known revision', async () => {
    agentRailOrderGet.mockResolvedValue({
      task_keys: ['task:a'],
      agent_ids: ['agent-a'],
      revision: 3,
    });
    agentRailOrderSet.mockResolvedValue({
      task_keys: ['task:b', 'task:a'],
      agent_ids: ['agent-a'],
      revision: 4,
    });
    await act(async () => {
      root.render(<SyncHarness />);
    });
    expect(syncLatest?.revision).toBe(3);

    await act(async () => {
      syncLatest?.commitTask(['task:b', 'task:a']);
    });
    // Optimistic local order applies immediately.
    expect(syncLatest?.tasks).toEqual(['task:b', 'task:a']);
    expect(agentRailOrderSet).not.toHaveBeenCalled();

    await flushDebounce();
    expect(agentRailOrderSet).toHaveBeenCalledTimes(1);
    expect(agentRailOrderSet).toHaveBeenCalledWith(
      ['task:b', 'task:a'],
      ['agent-a'],
      3,
    );
    // The accepted revision replaces the local one.
    expect(syncLatest?.revision).toBe(4);
  });

  it('refetches and overwrites local order after a CAS conflict', async () => {
    agentRailOrderGet
      .mockResolvedValueOnce({ task_keys: ['task:a'], agent_ids: ['agent-a'], revision: 1 })
      .mockResolvedValueOnce({ task_keys: ['task:winner'], agent_ids: ['agent-a'], revision: 2 });
    agentRailOrderSet.mockRejectedValueOnce({ code: 'CONFLICT', message: '409' });

    await act(async () => {
      root.render(<SyncHarness />);
    });
    expect(syncLatest?.tasks).toEqual(['task:a']);

    await act(async () => {
      syncLatest?.commitTask(['task:mine']);
    });
    expect(syncLatest?.tasks).toEqual(['task:mine']);

    await flushDebounce();
    // Initial get + conflict-driven refetch.
    expect(agentRailOrderGet).toHaveBeenCalledTimes(2);
    expect(syncLatest?.tasks).toEqual(['task:winner']);
    expect(syncLatest?.revision).toBe(2);
  });

  it('does not call the server when Station is unavailable and keeps local commits', async () => {
    readPersonalization.mockResolvedValue(null);
    await act(async () => {
      root.render(<Harness storageKey="peers.rail.order.v1.tasks" />);
    });
    expect(syncLatest ?? latest).toBeTruthy();
    await act(async () => {
      latest?.commit(['task:offline']);
    });
    await flushDebounce();
    expect(agentRailOrderSet).not.toHaveBeenCalled();
    expect(latest?.order).toEqual(['task:offline']);
    expect(writePersonalization).toHaveBeenCalledWith(
      'peers.rail.order.v1.tasks',
      JSON.stringify(['task:offline']),
    );
  });
});
