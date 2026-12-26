// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listUnifiedWorkRemote = vi.fn();
const agentRailOrderGet = vi.fn();
const agentRailOrderSet = vi.fn();
const archiveAgentConversation = vi.fn();
const restoreAgentConversation = vi.fn();
const deleteAgentConversations = vi.fn();
const archiveTask = vi.fn();
const deleteTask = vi.fn();
const restoreTask = vi.fn();
const updateAgentProfile = vi.fn();
const deleteAgent = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../../utils/logger', () => ({ log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('../../../services/desktop_api', () => ({
  api: {
    listUnifiedWorkRemote: (...args: unknown[]) => listUnifiedWorkRemote(...args),
    agentRailOrderGet: (...args: unknown[]) => agentRailOrderGet(...args),
    agentRailOrderSet: (...args: unknown[]) => agentRailOrderSet(...args),
    archiveAgentConversation: (...args: unknown[]) => archiveAgentConversation(...args),
    restoreAgentConversation: (...args: unknown[]) => restoreAgentConversation(...args),
    deleteAgentConversations: (...args: unknown[]) => deleteAgentConversations(...args),
  },
}));
vi.mock('../../../store/agent', async () => {
  const { create } = await import('zustand');
  return {
    useAgentStore: create(() => ({
      agents: [{ id: 'peer', name: '小派', builtinKey: 'peer', pinned: true }],
      updateAgentProfile: (...args: unknown[]) => updateAgentProfile(...args),
      deleteAgent: (...args: unknown[]) => deleteAgent(...args),
    })),
  };
});
vi.mock('../../../store/tasks', async () => {
  const { create } = await import('zustand');
  return {
    useTaskStore: create(() => ({
      archiveTask: (...args: unknown[]) => archiveTask(...args),
      deleteTask: (...args: unknown[]) => deleteTask(...args),
      restoreTask: (...args: unknown[]) => restoreTask(...args),
    })),
  };
});
vi.mock('../../../store/agentTopics', async () => {
  const { create } = await import('zustand');
  return {
    useAgentTopicStore: create<{
      activeAgentId: string;
      topicsByAgentId: Record<string, unknown[]>;
    }>(() => ({ activeAgentId: '', topicsByAgentId: {} })),
  };
});
vi.mock('../../shell/WindowDragRegion', () => ({
  WindowDragRegion: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('../workbench/AgentDeletionDialog', () => ({
  AgentDeletionDialog: () => null,
}));

// Capture the task-rail props so the test can drive the real callbacks.
let taskRailProps: Record<string, unknown> | null = null;
vi.mock('@peers-touch/ui-composite', () => ({
  rankAgents: (agents: unknown[]) => agents,
  applyAgentOrder: (agents: unknown[]) => agents,
  ModuleGantry: () => <div data-testid="header" />,
  UnifiedTaskListRail: (props: Record<string, unknown>) => {
    taskRailProps = props;
    return <div data-testid="task-rail">{(props.items as unknown[]).length}</div>;
  },
  UnifiedAgentWorkRail: () => <div data-testid="agent-rail" />,
  UnifiedManageBar: () => <div data-testid="manage-bar" />,
  UnifiedArchiveDialog: () => null,
}));

import { PeerUnifiedWorkRail } from './PeerUnifiedWorkRail';
import { railOrderCoordinator } from './useRailManualOrder';
import { useAgentTopicStore, type AgentTopic } from '../../../store/agentTopics';

const flushDebounce = () => new Promise(resolve => setTimeout(resolve, 350));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  railOrderCoordinator.resetForTest();
  useAgentTopicStore.setState({ activeAgentId: '', topicsByAgentId: {} });
  agentRailOrderGet.mockResolvedValue({ task_keys: [], agent_ids: [], revision: 0 });
  agentRailOrderSet.mockResolvedValue({ task_keys: [], agent_ids: [], revision: 1 });
  taskRailProps = null;
  listUnifiedWorkRemote.mockImplementation(async (input?: { include_archived?: boolean }) => {
    if (input?.include_archived) {
      return [{
        key: 'topic:gone', kind: 'topic', id: 'gone', agent_id: 'peer',
        title: 'Archived topic', status: 'archived', tone: 'done', rank: 3,
        updated_at: 2, archived: true, version: 7,
      }];
    }
    return [
      {
        key: 'task:t1', kind: 'task', id: 't1', agent_id: 'peer',
        title: 'Water plants', status: 'pending', tone: 'active', rank: 2, updated_at: 100,
      },
      {
        key: 'topic:c1', kind: 'topic', id: 'c1', agent_id: 'peer',
        title: 'Design review', status: 'active', tone: 'active', rank: 2,
        updated_at: 90, version: 3,
      },
    ];
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('PeerUnifiedWorkRail production wiring', () => {
  it('loads the D2-B feed, maps rows, and routes open to task/topic callbacks', async () => {
    const onOpenTopic = vi.fn();
    const onOpenTask = vi.fn();
    await act(async () => {
      root.render(<PeerUnifiedWorkRail onOpenTopic={onOpenTopic} onOpenTask={onOpenTask} />);
    });
    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(2); // active + archived
    expect(host.querySelector('[data-testid="task-rail"]')?.textContent).toBe('2');
    const items = taskRailProps?.items as { key: string; kind: string }[];
    expect(items.map(i => i.key)).toEqual(['task:t1', 'topic:c1']);

    await act(async () => {
      (taskRailProps?.onOpen as (i: unknown) => void)(items[0]);
    });
    expect(onOpenTask).toHaveBeenCalledWith('t1');
    await act(async () => {
      (taskRailProps?.onOpen as (i: unknown) => void)(items[1]);
    });
    expect(onOpenTopic).toHaveBeenCalledWith('peer', 'c1');
  });

  it('archives tasks through the S1 store and topics through CAS conversation API', async () => {
    await act(async () => { root.render(<PeerUnifiedWorkRail />); });
    const items = taskRailProps?.items as { key: string; kind: string; id: string }[];
    await act(async () => {
      await (taskRailProps?.onArchive as (i: unknown) => Promise<void>)(items[0]);
    });
    expect(archiveTask).toHaveBeenCalledWith('t1');
    await act(async () => {
      await (taskRailProps?.onArchive as (i: unknown) => Promise<void>)(items[1]);
    });
    expect(archiveAgentConversation).toHaveBeenCalledWith('c1', 3);
  });

  it('refetches the feed (debounced) when the local topic projection advances', async () => {
    await act(async () => { root.render(<PeerUnifiedWorkRail />); });
    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(2);

    await act(async () => {
      useAgentTopicStore.setState({
        activeAgentId: 'peer',
        topicsByAgentId: {
          peer: [{ key: 'topic:fresh', updated_at: '2026-01-01T00:00:00Z', version: 1 } as AgentTopic],
        },
      });
      await flushDebounce();
    });

    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(4); // active + archived again
  });

  it('refetches the feed when the window regains focus', async () => {
    await act(async () => { root.render(<PeerUnifiedWorkRail />); });
    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(2);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await flushDebounce();
    });

    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(4);
  });

  it('does not refetch on equal topic projection updates', async () => {
    await act(async () => { root.render(<PeerUnifiedWorkRail />); });
    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(2);

    await act(async () => {
      // Equal content reprojected (background reconcile) keeps the signature.
      useAgentTopicStore.setState({ activeAgentId: '', topicsByAgentId: {} });
      await flushDebounce();
    });

    expect(listUnifiedWorkRemote).toHaveBeenCalledTimes(2);
  });
});
