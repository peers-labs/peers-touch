// @vitest-environment jsdom
import { act, type HTMLAttributes, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { create } from '@bufbuild/protobuf';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserArtifactSourceSchema, NativeArtifactSourceSchema, ToolArtifactRole, ToolArtifactSourceSchema } from '../../gen/proto/domain/agent/agent_pb';
import { CapabilityManifestSchema, type CapabilityManifest } from '../../gen/proto/domain/agent/capability_pb';
import type { ChatMessage, ToolCallInfo } from '../../store/chat';
import type { ChatFileArtifact } from '../../store/chatArtifacts';
import type { ToolProjectionState } from '../../runtimes/toolRuntime';
import { emptyTurnReading, type TurnReadingRecord } from '../../store/streaming/orderedTurnReading';

const fixture = vi.hoisted(() => ({
  messages: [] as ChatMessage[],
  artifacts: [] as ChatFileArtifact[],
  reading: undefined as TurnReadingRecord | undefined,
  projections: {} as ToolProjectionState,
  manifests: [] as CapabilityManifest[],
  listeners: new Set<() => void>(),
  operations: {} as Record<string, {
    sessionKey: string; assistantMessageId: string; turnId: string; runState: string;
  }>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('@peers-touch/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@peers-touch/ui')>();
  return {
    ...actual,
    // Inspect the real result composition with disclosure content open. The
    // primitive's motion/state contract has its own tests and Native coverage.
    Collapsible: ({ children, title, className, ...props }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
      title?: ReactNode; 'data-pt-agent-tool-call'?: string; 'data-pt-native-activity'?: string;
    }) => (
      <div className={className} data-pt-agent-tool-call={props['data-pt-agent-tool-call']}
        data-pt-native-activity={props['data-pt-native-activity']}>
        {title}{children}
      </div>
    ),
  };
});
vi.mock('../../store/chat', () => ({
  useChatStore: Object.assign(
    (select: (state: object) => unknown) => select({
      currentSessionKey: 'topic', operations: fixture.operations, messages: fixture.messages,
    }),
    { getState: () => ({ currentSessionKey: 'topic' }) },
  ),
  extractMessageArtifacts: () => [],
  parseDelegationResults: () => [],
  isTerminalChatRunState: () => false,
}));
vi.mock('../../store/chatArtifacts', () => ({
  nativeCaptureKey: (input: unknown) => JSON.stringify(input),
  useChatArtifactStore: (select: (state: object) => unknown) => select({
    byConversationId: { topic: fixture.artifacts },
    nativeCaptures: {},
  }),
}));
vi.mock('../../store/agent', () => ({
  useAgentStore: (select: (state: object) => unknown) => select({
    agents: [], availableModels: [], selectedAgent: '',
  }),
}));
vi.mock('../../store/agentTopics', () => ({
  useAgentTopicStore: (select: (state: object) => unknown) => select({ topicsByAgentId: {} }),
}));
vi.mock('../../store/agentCapabilities', () => ({
  useAgentCapabilityStore: (select: (state: object) => unknown) => select({ manifests: fixture.manifests }),
}));
vi.mock('../../store/session', () => ({
  useSessionStore: (select: (state: object) => unknown) => select({
    sessionEpoch: 1, stationPeerId: 'station', currentUser: { actorPtid: 'actor' },
  }),
}));
vi.mock('../../store/chatTurnReading', () => ({
  turnReadingKey: () => 'reading',
  useChatTurnReadingStore: (select: (state: object) => unknown) => select({
    scope: { epoch: 1, stationPeerId: 'station', actorId: 'actor' },
    records: { reading: fixture.reading },
  }),
}));
vi.mock('../../store/portal', () => ({
  usePortalStore: Object.assign((select: (state: object) => unknown) => select({}), { getState: () => ({}) }),
}));
vi.mock('../../runtimes/toolRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('../../runtimes/toolRuntime')>();
  return {
    resolveToolCallProjection: actual.resolveToolCallProjection,
    toolRuntime: {
      subscribe: (listener: () => void) => {
        fixture.listeners.add(listener);
        return () => fixture.listeners.delete(listener);
      },
      getSnapshot: () => fixture.projections,
      getProjection: (id: string) => fixture.projections[id],
    },
  };
});
vi.mock('../../services/desktop_api', () => ({ api: {}, isAgentContextOverflowError: () => false }));
vi.mock('../../kernel/events', () => ({ EVENT: {}, eventBus: {} }));
vi.mock('../../kernel/identityRuntime', () => ({ identityRuntime: {} }));
vi.mock('../../services/stationDashboard', () => ({ resolveStationDashboardUrl: vi.fn() }));
vi.mock('../../ui/feedback', () => ({ notifySuccess: vi.fn(), notifyError: vi.fn(), notifyWarning: vi.fn() }));
vi.mock('./actions/registry', () => ({ hasUnknownToolSideEffect: () => false }));
vi.mock('./actions/useDocumentArtifactActions', () => ({ useDocumentArtifactActions: () => ({}) }));
vi.mock('../messages', () => ({ MessageActionBar: () => null }));
vi.mock('../LazyMarkdown', () => ({ LazyMarkdown: ({ content }: { content: string }) => <p>{content}</p> }));
vi.mock('../agent/AgentIconTile', () => ({ AgentIconTile: () => null }));
vi.mock('../settings/ProviderIcon', () => ({ ProviderIcon: () => null }));
vi.mock('./ForwardMessageModal', () => ({ ForwardMessageModal: () => null }));
vi.mock('./ClarificationQuestion', () => ({ ClarificationQuestion: () => null }));
vi.mock('./WorkspaceToolReadCard', () => ({ WorkspaceToolReadCard: () => null }));
vi.mock('./TurnAttribution', () => ({ TurnAttribution: () => null }));

import { UIProvider } from '@peers-touch/ui';
import { AssistantMessage } from './AssistantMessage';
import { TurnArtifactBar } from './TurnArtifactBar';

const media = [
  ['json', 'application/json', 'file'],
  ['csv', 'text/csv', 'file'],
  ['png', 'image/png', 'image'],
  ['wav', 'audio/wav', 'file'],
] as const;

function artifact(id: string, kind: 'file' | 'image' = 'file', mimeType = 'text/plain'): ChatFileArtifact {
  return {
    id, name: `${id}.original`, kind, mimeType, size: 8, sha256: 'a'.repeat(64),
    conversationId: 'topic', turnId: 'turn', toolCallId: 'call', localAvailable: true,
    agentId: 'agent', beforeSha256: '', unifiedDiff: '', diffTruncated: false,
    clientLocalRef: id, clientDeviceId: 'device', stationObjectRef: '', createdAt: 1,
    toolSource: create(ToolArtifactSourceSchema, {
      conversationId: 'topic', turnId: 'turn', toolCallId: 'call', attemptId: 'attempt',
      requestId: 'request', deviceId: 'device', capabilitySessionId: 'session', fencingToken: 1n, role: 6,
    }),
  };
}

function message(id = 'assistant', toolCalls: ToolCallInfo[] = []): ChatMessage {
  return { id, role: 'assistant', turnId: 'turn', content: 'Answer', timestamp: 1, toolCalls };
}

function tool(resultCallId = 'call'): ToolCallInfo {
  return {
    id: 'call', name: 'mcp_fixture', status: 'success',
    result: JSON.stringify({
      toolName: 'mcp_fixture', callId: resultCallId,
      output: { contents: { items: [
        { text: 'Original receipt' },
        ...media.map(([id, mime]) => ({ resource: {
          artifact_id: id, name: `${id}.original`, mime_type: mime, size: '8', sha256: 'a'.repeat(64),
        } })),
      ] } },
    }),
  };
}

function render(content: ReactNode) {
  return renderToStaticMarkup(<UIProvider>{content}</UIProvider>);
}

function count(html: string, id: string) {
  return html.split(`data-pt-agent-turn-artifact="${id}"`).length - 1;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
  fixture.projections = {};
  fixture.manifests = [];
  fixture.operations = {};
  fixture.listeners.clear();
  fixture.messages = [];
  fixture.artifacts = media.map(([id, mime, kind]) => artifact(id, kind, mime));
  fixture.reading = { ...emptyTurnReading('attempt'), phase: 'ready', rows: [
    { kind: 'tool_call', callId: 'call', toolName: 'mcp_fixture', sequence: 1, lastSequence: 1 },
    { kind: 'tool_result', callId: 'call', toolName: 'mcp_fixture', sequence: 2, lastSequence: 2 },
  ] };
});

afterEach(() => vi.unstubAllGlobals());

it.each(['local_process_start', 'local_process_read', 'local_process_wait', 'local_process_stop'])(
  'renders the actual %s method under the original shared shell manifest',
  name => {
    fixture.manifests = [create(CapabilityManifestSchema, {
      capabilityId: 'shell.allowlist', version: '2', sourceInstanceId: 'local_shell_exec',
      displayMetadata: { name: 'local_shell_exec' },
    })];
    const call: ToolCallInfo = {
      id: 'call', name, status: 'success', manifestId: 'shell.allowlist', manifestVersion: '2',
    };
    fixture.messages = [message('assistant', [call])];
    fixture.reading = { ...emptyTurnReading('attempt'), phase: 'ready', rows: [
      { kind: 'tool_call', callId: 'call', toolName: name, sequence: 1, lastSequence: 1 },
    ] };
    const container = document.createElement('div');
    container.innerHTML = render(<AssistantMessage message={fixture.messages[0]} />);
    expect(container.querySelector('.ptc-agent-tool-call-name')?.textContent).toBe(name);
  },
);

it('places native After files at the tail and native Output at exactly its original item without a ToolCall', () => {
  const native = (id: string, role: ToolArtifactRole, item = 'native-item', attempt = 'attempt'): ChatFileArtifact => ({
    ...artifact(id), toolCallId: '', toolSource: undefined, localAvailable: false,
    nativeSource: create(NativeArtifactSourceSchema, {
      conversationId: 'topic', turnId: 'turn', attemptId: attempt, nativeThreadId: 'native-session',
      nativeTurnId: '', nativeItemId: item, originalEventSeq: 3n, role, outputReference: id,
    }),
  });
  fixture.artifacts = [
    native('native-after', ToolArtifactRole.AFTER),
    native('native-output', ToolArtifactRole.OUTPUT),
    native('native-other-item', ToolArtifactRole.OUTPUT, 'other'),
    native('native-other-attempt', ToolArtifactRole.OUTPUT, 'native-item', 'other'),
    native('native-before', ToolArtifactRole.BEFORE),
  ];
  fixture.messages = [message('assistant')];
  fixture.reading = { ...emptyTurnReading('attempt'), phase: 'ready', terminal: true, rows: [
    { kind: 'external_activity', itemId: 'native-item', attemptId: 'attempt',
      activityKind: 'command_execution', title: 'Command', status: 'completed',
      capturePending: true, originalEventSeq: 3, sequence: 1, lastSequence: 3 },
    { kind: 'text', text: 'Original answer', sequence: 4, lastSequence: 4 },
  ] };
  const html = render(<AssistantMessage message={fixture.messages[0]} />);
  expect(count(html, 'native-after')).toBe(1);
  expect(count(html, 'native-output')).toBe(1);
  for (const id of ['native-other-item', 'native-other-attempt', 'native-before']) expect(count(html, id)).toBe(0);
  expect(html).toContain('data-pt-native-activity="native-item"');
  expect(html).toContain('native-output.retry.native-item');
  expect(html).not.toContain('data-pt-agent-tool-call=');
  expect(html).toContain('Original answer');
});

it('preserves a human-readable custom manifest label for an executed method', () => {
  fixture.manifests = [create(CapabilityManifestSchema, {
    capabilityId: 'shell.allowlist', version: '2', sourceInstanceId: 'local_shell_exec',
    displayMetadata: { name: 'Workspace command' },
  })];
  const call: ToolCallInfo = {
    id: 'call', name: 'local_process_start', status: 'success',
    manifestId: 'shell.allowlist', manifestVersion: '2',
  };
  fixture.messages = [message('assistant', [call])];
  fixture.reading = { ...emptyTurnReading('attempt'), phase: 'ready', rows: [
    { kind: 'tool_call', callId: 'call', toolName: call.name, sequence: 1, lastSequence: 1 },
  ] };
  const container = document.createElement('div');
  container.innerHTML = render(<AssistantMessage message={fixture.messages[0]} />);
  expect(container.querySelector('.ptc-agent-tool-call-name')?.textContent).toBe('Workspace command');
});

describe('original ToolCall resource presentation', () => {
  it.each(['ordered', 'legacy'] as const)(
    'places workspace files and tool originals once in %s reading',
    mode => {
      const calls: ToolCallInfo[] = [
        { id: 'call', name: 'local_file_write', status: 'success' },
        { id: 'logs', name: 'local_shell_exec', status: 'success' },
        { id: 'browser', name: 'browser_screenshot', status: 'success' },
      ];
      const original = message('assistant', calls);
      fixture.messages = [original];
      fixture.reading = { ...emptyTurnReading('attempt'), phase: mode === 'legacy' ? 'legacy' : 'ready',
        rows: calls.flatMap((call, index) => [
          { kind: 'tool_call' as const, callId: call.id, toolName: call.name,
            sequence: index * 2 + 1, lastSequence: index * 2 + 1 },
          { kind: 'tool_result' as const, callId: call.id, toolName: call.name,
            sequence: index * 2 + 2, lastSequence: index * 2 + 2 },
        ]),
      };
      fixture.artifacts = [
        ...[ToolArtifactRole.BEFORE, ToolArtifactRole.AFTER].map(role => ({
          ...artifact(`role-${role}`), toolSource: { ...artifact('source').toolSource!, role },
        })),
        ...[ToolArtifactRole.STDOUT, ToolArtifactRole.STDERR, ToolArtifactRole.OUTPUT].map(role => ({
          ...artifact(`role-${role}`, role === ToolArtifactRole.OUTPUT ? 'image' : 'file'),
          toolCallId: 'logs', toolSource: { ...artifact('source').toolSource!, toolCallId: 'logs', role },
        })),
        { ...artifact('legacy-file'), toolSource: undefined },
        { ...artifact('legacy-image', 'image'), toolSource: undefined },
        { ...artifact('browser-image', 'image'), toolCallId: 'browser', toolSource: undefined,
          browserSource: create(BrowserArtifactSourceSchema, {
            conversationId: 'topic', turnId: 'turn', toolCallId: 'browser', attemptId: 'attempt',
          }) },
      ];
      const host = document.createElement('div');
      host.innerHTML = render(<AssistantMessage message={original} />);
      for (const item of fixture.artifacts) {
        expect(count(host.innerHTML, item.id), item.id)
          .toBe(item.toolSource?.role === ToolArtifactRole.BEFORE ? 0 : 1);
      }
      for (const id of ['role-5', 'legacy-file', 'legacy-image']) {
        expect(host.querySelector(`[data-pt-agent-turn-artifact="${id}"]`)
          ?.closest('[data-pt-agent-tool-call]'), id).toBeNull();
      }
      for (const id of ['role-1', 'role-2', 'role-3', 'browser-image']) {
        expect(host.querySelector(`[data-pt-agent-turn-artifact="${id}"]`)
          ?.closest('[data-pt-agent-tool-call]'), id).not.toBeNull();
      }
    },
  );

  it('does not repeat ordinary files or logs from an earlier legacy assistant at the turn tail', () => {
    fixture.reading!.phase = 'legacy';
    const original = message('first', [{ id: 'call', name: 'local_shell_exec', status: 'success' }]);
    const tail = message('last');
    fixture.messages = [original, tail];
    fixture.artifacts = [
      { ...artifact('after'), toolSource: { ...artifact('source').toolSource!, role: ToolArtifactRole.AFTER } },
      { ...artifact('stdout'), toolSource: { ...artifact('source').toolSource!, role: ToolArtifactRole.STDOUT } },
      { ...artifact('legacy'), toolSource: undefined },
    ];
    const html = render(<><AssistantMessage message={original} /><AssistantMessage message={tail} /></>);
    for (const id of ['after', 'stdout', 'legacy']) expect(count(html, id), id).toBe(1);
  });

  it('keeps inspection snapshots out of produced files without deleting their source records', () => {
    const roles = [
      ToolArtifactRole.OUTPUT, ToolArtifactRole.STDOUT, ToolArtifactRole.STDERR,
      ToolArtifactRole.BEFORE, ToolArtifactRole.AFTER, ToolArtifactRole.MCP_RESOURCE,
    ];
    fixture.artifacts = roles.map(role => {
      const original = artifact(`role-${role}`);
      return { ...original, toolSource: { ...original.toolSource!, role } };
    });
    fixture.artifacts.push({ ...artifact('legacy'), toolSource: undefined });
    const html = render(<TurnArtifactBar turnId="turn" kind="all" />);
    for (const role of roles) {
      expect(count(html, `role-${role}`)).toBe(role === ToolArtifactRole.BEFORE ? 0 : 1);
    }
    expect(count(html, 'legacy')).toBe(1);
    expect(fixture.artifacts.find(item => item.toolSource?.role === ToolArtifactRole.BEFORE)).toBeDefined();
  });

  it('preserves result scope filters while excluding before snapshots', () => {
    fixture.artifacts.push(
      { ...artifact('other-turn'), turnId: 'other' },
      { ...artifact('other-call'), toolCallId: 'other' },
      { ...artifact('other-attempt'), toolSource: { ...artifact('source').toolSource!, attemptId: 'other' } },
      { ...artifact('before'), toolSource: { ...artifact('source').toolSource!, role: ToolArtifactRole.BEFORE } },
    );
    const html = render(<TurnArtifactBar
      turnId="turn" toolCallId="call" attemptId="attempt" kind="file"
      artifactIds={fixture.artifacts.map(item => item.id)} excludeArtifactIds={['wav']}
    />);
    expect(count(html, 'json')).toBe(1);
    expect(count(html, 'csv')).toBe(1);
    for (const id of ['png', 'wav', 'other-turn', 'other-call', 'other-attempt', 'before']) {
      expect(count(html, id), id).toBe(0);
    }
  });

  it.each(['ordered', 'legacy'] as const)('renders each typed resource once in %s reading', mode => {
    const original = message('assistant', [tool()]);
    fixture.messages = [original];
    if (mode === 'legacy') fixture.reading!.phase = 'legacy';
    const html = render(<AssistantMessage message={original} />);
    expect(html).toContain('data-pt-tool-contents="call"');
    for (const [id] of media) expect(count(html, id), id).toBe(1);
  });

  it('does not repeat resources from an earlier assistant node at the turn tail', () => {
    fixture.reading!.phase = 'legacy';
    const original = message('first', [tool()]);
    const tail = message('last');
    fixture.messages = [original, tail];
    const html = render(<><AssistantMessage message={original} /><AssistantMessage message={tail} /></>);
    for (const [id] of media) expect(count(html, id), id).toBe(1);
  });

  it('keeps untyped files, browser images and unknown results addressable', () => {
    const original = message('assistant', [tool('foreign-call')]);
    fixture.messages = [original];
    fixture.artifacts.push(artifact('workspace'), artifact('browser', 'image', 'image/png'));
    const html = render(<AssistantMessage message={original} />);
    expect(html).not.toContain('data-pt-tool-contents="call"');
    for (const [id] of media) expect(count(html, id), id).toBeGreaterThan(0);
    expect(count(html, 'workspace')).toBeGreaterThan(0);
    expect(count(html, 'browser')).toBeGreaterThan(0);
  });

  it('keeps a missing original at its typed result and excludes other turns', () => {
    const original = message('assistant', [tool()]);
    fixture.messages = [original];
    fixture.artifacts = fixture.artifacts.filter(item => item.id !== 'json');
    fixture.artifacts.push({ ...artifact('other-turn'), turnId: 'other' });
    const html = render(<AssistantMessage message={original} />);
    expect(html).toContain('data-pt-tool-resource-unavailable="json"');
    expect(count(html, 'json')).toBe(0);
    expect(count(html, 'other-turn')).toBe(0);
  });

  it.each(['ordered', 'legacy'] as const)(
    'keeps runtime-first resources unique before message cache catchup in %s reading',
    async mode => {
      const receipt = tool();
      const pending = message('assistant', [{ ...receipt, status: 'pending', result: undefined }]);
      fixture.messages = [pending];
      if (mode === 'legacy') fixture.reading!.phase = 'legacy';
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      try {
        await act(async () => root.render(<UIProvider><AssistantMessage message={pending} /></UIProvider>));
        await act(async () => {
          fixture.projections = { call: {
            toolCallId: 'call', turnId: 'turn', toolName: receipt.name, arguments: '{}',
            status: 'success', pending: false, decisionRevision: 0, result: receipt.result,
          } };
          for (const listener of fixture.listeners) listener();
        });
        expect(host.querySelector('[data-pt-tool-contents="call"]')).not.toBeNull();
        for (const [id] of media) expect(count(host.innerHTML, id), id).toBe(1);

        // The eventual cache write must not create or move a second resource.
        const caughtUp = message('assistant', [receipt]);
        fixture.messages = [caughtUp];
        await act(async () => root.render(<UIProvider><AssistantMessage message={caughtUp} /></UIProvider>));
        for (const [id] of media) expect(count(host.innerHTML, id), id).toBe(1);
      } finally {
        await act(async () => root.unmount());
        host.remove();
      }
    },
  );
});

describe('original tool decision progress', () => {
  it.each(['ordered', 'legacy'] as const)(
    'animates an executing file in an earlier assistant iteration in %s reading',
    async mode => {
      const original = { ...message('earlier', [{
        id: 'call', name: 'local_file_edit', args: '{"path":"summary.md"}',
        pending: true, status: 'approval_required', approvalId: 'approval',
      }]), loading: false };
      // The folded Turn renders its first-leg identity while the operation's
      // latest assistant identity is different.
      fixture.messages = [original];
      fixture.artifacts = [];
      fixture.operations = { topic: {
        sessionKey: 'topic', assistantMessageId: 'later', turnId: 'turn', runState: 'streaming',
      } };
      fixture.reading!.phase = mode === 'legacy' ? 'legacy' : 'ready';
      fixture.reading!.rows = [
        { kind: 'tool_call', callId: 'call', toolName: 'local_file_edit', sequence: 1, lastSequence: 1 },
      ];
      const animate = vi.fn(() => ({ cancel: vi.fn() }));
      const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
      Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      try {
        await act(async () => root.render(<UIProvider><AssistantMessage message={original} /></UIProvider>));
        expect(host.querySelector('[data-shimmer="on"]')).toBeNull();
        await act(async () => {
          fixture.projections = { call: {
            toolCallId: 'call', turnId: 'turn', toolName: 'local_file_edit',
            arguments: '{"path":"summary.md"}', status: 'approved', pending: true,
            decisionRevision: 1, approvalId: 'approval',
          } };
          for (const listener of fixture.listeners) listener();
        });
        expect(host.querySelector('.ptc-agent-tool-call-name[data-shimmer="on"]')).not.toBeNull();
        await act(async () => {
          fixture.projections = { call: {
            ...fixture.projections.call, status: 'success', pending: false,
            result: '{"output":{"diff_stats":{"added":1,"deleted":1}}}',
          } };
          for (const listener of fixture.listeners) listener();
        });
        expect(host.querySelector('[data-pt-tool-diff-stats]')?.textContent).toBe('+1−1');
        expect(host.querySelector('[data-shimmer="on"]')).toBeNull();
        expect(animate).toHaveBeenCalledTimes(2);
        await act(async () => {
          fixture.projections = { call: { ...fixture.projections.call } };
          for (const listener of fixture.listeners) listener();
        });
        expect(animate).toHaveBeenCalledTimes(2);
      } finally {
        await act(async () => root.unmount());
        host.remove();
        if (descriptor) Object.defineProperty(HTMLElement.prototype, 'animate', descriptor);
        else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      }
    },
  );

  it.each(['reconnecting', 'completed', 'foreign-turn'] as const)(
    'keeps file motion inactive for %s operations',
    runState => {
      const original = { ...message('earlier', [{
        id: 'call', name: 'local_file_edit', pending: true, status: 'approved',
      }]), loading: false };
      fixture.messages = [original];
      fixture.reading!.phase = 'legacy';
      fixture.operations = { topic: {
        sessionKey: 'topic', assistantMessageId: 'later',
        turnId: runState === 'foreign-turn' ? 'other' : 'turn',
        runState: runState === 'foreign-turn' ? 'streaming' : runState,
      } };
      expect(render(<AssistantMessage message={original} />)).not.toContain('data-shimmer="on"');
    },
  );

  it.each(['ordered', 'legacy'] as const)(
    'updates a restored single tool from proposal to approval in %s reading',
    async mode => {
      const original = message('assistant', [{
        id: 'call', name: 'ask_user', args: '{"prompt":"Choose a destination."}',
        pending: false,
      }]);
      fixture.messages = [original];
      if (mode === 'legacy') fixture.reading!.phase = 'legacy';
      const host = document.createElement('div');
      document.body.append(host);
      const root = createRoot(host);
      try {
        await act(async () => root.render(<UIProvider><AssistantMessage message={original} /></UIProvider>));
        await act(async () => {
          fixture.projections = { call: {
            toolCallId: 'call', turnId: 'turn', toolName: 'ask_user',
            arguments: '{"prompt":"Choose a destination."}',
            status: 'approval_required', pending: true, decisionRevision: 0,
            approvalId: 'original-approval',
          } };
          for (const listener of fixture.listeners) listener();
        });
        const card = host.querySelector('[data-pt-agent-tool-call="call"]');
        expect(card?.textContent).toContain('chat.message.toolCall.status.approval_required');
        expect(card?.textContent).not.toContain('chat.message.toolCall.status.success');
      } finally {
        await act(async () => root.unmount());
        host.remove();
      }
    },
  );

  it.each(['approval_required', 'approved'] as const)('renders the %s tool phase consistently', status => {
    const original = {
      ...message('assistant', [{ ...tool(), status, approvalId: 'approval' }]),
      loading: true,
    };
    fixture.messages = [original];
    const html = render(<AssistantMessage message={original} />);
    expect(html).toContain(`chat.message.toolCall.status.${status}`);
    if (status === 'approval_required') {
      expect(html).not.toContain('class="sc-thinking-indicator"');
    } else {
      expect(html).toContain('class="sc-thinking-indicator"');
    }
  });
});
