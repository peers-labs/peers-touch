import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  exportDiagnostics: vi.fn(),
  channel: {
    id: 'channel', scope: 'app' as const, install: vi.fn(),
    teardown: vi.fn(), bootstrap: vi.fn(async (_actor: string | null) => {}),
  },
  runtime: (id: string, bootstrap = async (_actor: string | null) => {}) => ({
    id, scope: 'session' as const, install: vi.fn(), teardown: vi.fn(), bootstrap,
  }),
}));

vi.mock('./desktop_api', () => ({ api: { exportAgentTurnDiagnostics: fixture.exportDiagnostics } }));
vi.mock('./identity_event', () => ({ installIdentityChangedBridge: vi.fn(), teardownIdentityChangedBridge: vi.fn() }));
vi.mock('./presence', () => ({ installPresenceBridge: vi.fn(), teardownPresenceBridge: vi.fn() }));
vi.mock('./eventStream', () => ({ installEventStreamBridge: vi.fn(), teardownEventStreamBridge: vi.fn() }));
vi.mock('./sessionKick', () => ({ installSessionKickBridge: vi.fn(), teardownSessionKickBridge: vi.fn() }));
vi.mock('./mediaRuntime', () => ({ installMediaRuntime: vi.fn(), teardownMediaRuntime: vi.fn() }));
vi.mock('../utils/logger', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../store/navigationBadges', () => ({
  installNavigationBadgeProjection: vi.fn(), teardownNavigationBadgeProjection: vi.fn(),
}));
vi.mock('../store/stationConnection', () => ({ initStationConnectionStore: vi.fn() }));
vi.mock('../kernel/hostPolicy', () => ({ getDesktopHostPolicy: () => ({ nativeSocialEnabled: false }) }));
vi.mock('../runtimes/searchRuntime', () => ({ searchRuntime: fixture.runtime('search') }));
vi.mock('../runtimes/settingsRuntime', () => ({ settingsRuntime: fixture.runtime('settings') }));
vi.mock('../runtimes/channelRuntime', () => ({ channelRuntime: fixture.channel }));
vi.mock('../runtimes/deviceLinkRuntime', () => ({ deviceLinkRuntime: fixture.runtime('device-link') }));
vi.mock('../runtimes/loginApprovalRuntime', () => ({ loginApprovalRuntime: fixture.runtime('login-approval') }));
vi.mock('../runtimes/socialRuntime', () => ({ socialRuntime: fixture.runtime('social') }));
vi.mock('../runtimes/federationRuntime', () => ({ federationRuntime: fixture.runtime('federation') }));
vi.mock('../runtimes/homeRuntime', () => ({ homeRuntime: fixture.runtime('home') }));
vi.mock('../runtimes/appletsRuntime', () => ({ appletsRuntime: fixture.runtime('applets') }));
vi.mock('../runtimes/momentsRuntime', () => ({ momentsRuntime: fixture.runtime('moments') }));
vi.mock('../runtimes/agentCapabilityRuntime', () => ({ agentCapabilityRuntime: fixture.runtime('agent-capability') }));
vi.mock('../runtimes/agentTopicRuntime', () => ({ agentTopicRuntime: fixture.runtime('agent-topic') }));
vi.mock('../runtimes/messagingRuntime', () => ({ messagingRuntime: fixture.runtime('messaging') }));
vi.mock('../runtimes/messagingRecoveryRuntime', () => ({ messagingRecoveryRuntime: fixture.runtime('messaging-recovery') }));
vi.mock('../runtimes/evaluationRuntime', () => ({ evaluationRuntime: fixture.runtime('evaluation') }));
vi.mock('../runtimes/callRuntime', () => ({ callRuntime: fixture.runtime('call') }));
vi.mock('../runtimes/chatStorageRuntime', () => ({ chatStorageRuntime: fixture.runtime('chat-storage') }));
vi.mock('../runtimes/xConfigRuntime', () => ({ xConfigRuntime: fixture.runtime('x-config') }));
vi.mock('../runtimes/chatRuntime', () => ({
  chatRuntime: fixture.runtime('agent-chat', async () => {
    const { toolRuntime } = await import('../runtimes/toolRuntime');
    await toolRuntime.reconcileMessages([{
      turnId: 'original-turn',
      toolCalls: [{ id: 'original-call', name: 'ask_user', pending: false }],
    }]);
  }),
}));

import { installIdleRuntimes, tearDownSessionRuntimes } from '../kernel/boot';
import { listRuntimes } from '../kernel/runtime';
import { toolRuntime } from '../runtimes/toolRuntime';
import { ToolCallStatus } from '../gen/proto/domain/agent/agent_pb';
import {
  CRITICAL_SESSION_RUNTIME_IDS, installAuthenticatedCriticalRuntimes,
  installDeferredAppRuntimeProjections, teardownAppRuntime,
} from './appRuntime';

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  tearDownSessionRuntimes();
  teardownAppRuntime();
  // appRuntime keeps its registration flag for the module lifetime. Preserve
  // that same registry between cases while releasing its installed resources.
});

describe('authenticated Agent recovery boot', () => {
  it('installs the channel projection after critical startup and releases it through the app owner', async () => {
    await installAuthenticatedCriticalRuntimes('actor-a');
    expect(listRuntimes('app').map(runtime => runtime.id)).toContain('channel');
    expect(CRITICAL_SESSION_RUNTIME_IDS).not.toContain('channel');
    expect(fixture.channel.install).not.toHaveBeenCalled();
    expect(fixture.channel.bootstrap).not.toHaveBeenCalled();
    await installDeferredAppRuntimeProjections('actor-a');
    await installDeferredAppRuntimeProjections('actor-a');
    expect(fixture.channel.install).toHaveBeenCalledTimes(1);
    expect(fixture.channel.bootstrap).toHaveBeenCalledExactlyOnceWith(null);
    teardownAppRuntime();
    teardownAppRuntime();
    expect(fixture.channel.teardown).toHaveBeenCalledTimes(1);
  });
  it('retains an original waiting approval across critical and idle bootstrap', async () => {
    fixture.exportDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'original-turn',
        toolCalls: [{
          toolCallId: 'original-call', toolName: 'ask_user',
          status: ToolCallStatus.WAITING_APPROVAL,
          approvalId: 'original-approval', decisionRevision: 0n,
        }],
      },
    });
    await installAuthenticatedCriticalRuntimes('actor-a');
    expect(toolRuntime.getProjection('original-call')).toMatchObject({
      status: 'approval_required', approvalId: 'original-approval', decisionRevision: 0,
    });

    // Use the original boot owner and real ToolRuntime: an idle actor bootstrap
    // must not erase the approval already restored by authenticated Chat.
    await installIdleRuntimes('actor-a', CRITICAL_SESSION_RUNTIME_IDS);
    expect(toolRuntime.getProjection('original-call')).toMatchObject({
      status: 'approval_required', approvalId: 'original-approval', decisionRevision: 0,
    });
    expect(fixture.exportDiagnostics).toHaveBeenCalledTimes(1);
  });
});
