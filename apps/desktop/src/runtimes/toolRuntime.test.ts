import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const submitAgentToolDecision = vi.hoisted(() => vi.fn());
const exportAgentTurnDiagnostics = vi.hoisted(() => vi.fn());
const cancelAgentTurn = vi.hoisted(() => vi.fn());
const getAgentConversation = vi.hoisted(() => vi.fn());
const publishEvent = vi.hoisted(() => vi.fn());

vi.mock('../kernel/events/bus', () => ({ eventBus: { publish: publishEvent } }));

vi.mock('../services/desktop_api', () => ({
  api: {
    exportAgentTurnDiagnostics,
    submitAgentToolDecision,
    cancelAgentTurn,
    getAgentConversation,
  },
}));

import {
  ToolCallStatus as AgentToolCallStatus,
  ToolExecutionOwner,
} from '../gen/proto/domain/agent/agent_pb';
import {
  continueAgentWithoutTool,
  reconcileToolProjectionState,
  rejectAgentToolWithReason,
  reduceToolProjection,
  resolveToolCallProjection,
  toolRuntime,
  type ToolProjection,
  type ToolProjectionState,
} from './toolRuntime';
import { EVENT } from '../kernel/events/catalog';

const approvalRequired = {
  event: 'tool_approval_required',
  data: {
    turnId: 'turn-1',
    toolCallId: 'tool-call-1',
    toolName: 'filesystem.read',
    arguments: '{"resource_ref":"opaque-1"}',
    approvalId: 'approval-1',
    decisionRevision: 0,
    expiresAt: '2026-09-16T12:00:00Z',
  },
};

describe('toolRuntime projection authority', () => {
  it('preserves full uint64 approval CAS through original decision submission and native ACK', async () => {
    const revision = '9007199254740993';
    toolRuntime.consume({ ...approvalRequired, data: {
      ...approvalRequired.data, decisionRevision: revision,
      approvalContext: 'Original large revision approval',
    } });
    submitAgentToolDecision.mockResolvedValue({
      accepted: true, approval_id: 'approval-1', tool_call_id: 'tool-call-1',
      decision_id: 'decision-generated-1', approved: true,
      idempotency_key: 'decision-generated-1', payload_hash: 'original',
      decision_revision: 9007199254740994,
      decision_revision_decimal: '9007199254740994',
    });
    await toolRuntime.submitDecision('tool-call-1', true);
    expect(submitAgentToolDecision).toHaveBeenCalledWith(expect.objectContaining({
      approval_id: 'approval-1', expected_revision: revision,
    }));
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      decisionRevision: '9007199254740994', status: 'approved',
      approvalContext: 'Original large revision approval',
    });
  });

  it('rejects rounded or noncanonical approval revisions and compares exact decimal versions numerically', () => {
    const original = reduceToolProjection({}, { ...approvalRequired, data: {
      ...approvalRequired.data, decisionRevision: '9007199254740993',
    } });
    for (const revision of [9007199254740992, '09007199254740993', '18446744073709551616', '-1']) {
      expect(reduceToolProjection(original, { ...approvalRequired, data: {
        ...approvalRequired.data, decisionRevision: revision,
      } })).toBe(original);
    }
    const newer = reduceToolProjection(original, { ...approvalRequired, data: {
      ...approvalRequired.data, decisionRevision: '10000000000000000',
    } });
    expect(newer['tool-call-1'].decisionRevision).toBe('10000000000000000');
    expect(reduceToolProjection(newer, { ...approvalRequired, data: {
      ...approvalRequired.data, decisionRevision: '9007199254740993',
    } })).toBe(newer);
  });

  it('resolves newer cross-width decimal revisions and refuses an older presentation', () => {
    const source = {
      id: 'tool-call-1', name: 'filesystem.read', args: '{}',
      status: 'approval_required' as const, pending: true,
      decisionRevision: '9007199254740993',
    };
    const projection: ToolProjection = {
      toolCallId: source.id, toolName: source.name, turnId: 'turn-1',
      arguments: source.args, status: 'approved', pending: false,
      decisionRevision: '10000000000000000',
    };
    const resolved = resolveToolCallProjection(source, projection);
    expect(resolved).toMatchObject({
      id: source.id, name: source.name, status: 'approved',
      decisionRevision: '10000000000000000',
    });
    expect(resolveToolCallProjection(resolved, {
      ...projection, status: 'approval_required', pending: true,
      decisionRevision: source.decisionRevision,
    })).toBe(resolved);
  });

  it('fills the original terminal device across decimal widths without replacing receipt bytes', () => {
    const source = {
      id: 'file-call', name: 'local_file_edit', args: '{"path":"summary.md"}',
      result: '{"path":"summary.md","bytes":"original"}',
      status: 'success' as const, pending: false,
      decisionRevision: '9007199254740993',
    };
    const projection: ToolProjection = {
      toolCallId: source.id, toolName: source.name, turnId: 'turn-1',
      arguments: '{"path":"[REDACTED]"}', result: '{"bytes":"diagnostic"}',
      status: 'success', pending: false, decisionRevision: '10000000000000000',
      executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY, targetDeviceId: 'device-1',
    };
    expect(resolveToolCallProjection(source, projection)).toEqual({
      ...source, executionOwner: projection.executionOwner, targetDeviceId: 'device-1',
    });
    const newer = { ...source, decisionRevision: projection.decisionRevision };
    expect(resolveToolCallProjection(newer, {
      ...projection, decisionRevision: source.decisionRevision,
    })).toBe(newer);
  });

  it('refuses cached approval with a missing or rounded revision until authoritative diagnostics restore it', async () => {
    for (const revision of [undefined, 9007199254740992, '09007199254740993']) {
      toolRuntime.reset();
      const source = {
        id: 'tool-call-1', name: 'filesystem.read', args: '{}',
        status: 'approval_required' as const, pending: true,
        approvalId: 'approval-1', decisionRevision: revision,
      };
      toolRuntime.reduceToolCalls([source], {
        event: 'progress',
        data: { turnId: 'turn-1', toolCallId: source.id },
      });
      expect(toolRuntime.getProjection(source.id)).toBeUndefined();
      await expect(toolRuntime.submitDecision(source.id, true))
        .rejects.toThrow('agent.toolDecisionUnavailable');
      expect(submitAgentToolDecision).not.toHaveBeenCalled();
    }
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1', toolName: 'filesystem.read',
          status: AgentToolCallStatus.WAITING_APPROVAL,
          approvalId: 'approval-1', decisionRevision: 18446744073709551615n,
        }],
      },
    });
    await toolRuntime.reconcileMessages([{
      turnId: 'turn-1', toolCalls: [{
        id: 'tool-call-1', name: 'filesystem.read', status: 'approval_required',
        pending: true, approvalId: 'approval-1',
      }],
    }]);
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'approval_required', decisionRevision: '18446744073709551615',
    });
  });

  it('keeps signed execution counters on their original tool and rejects stale progress', () => {
    let state: ToolProjectionState = {};
    for (const id of ['call-1', 'call-2']) {
      state = reduceToolProjection(state, {
        event: 'tool_call',
        data: { turnId: 'turn-1', toolCallId: id, toolName: 'local_shell_exec', arguments: '{}' },
      });
    }
    const payload = {
      request_id: 'request-1', tool_call_id: 'call-1', fencing_token: '3',
      dispatch_sequence: '7', payload_hash: 'original', stdout_total_bytes: '9007199254740993',
      stderr_total_bytes: '11',
    };
    const event = {
      event: 'progress',
      data: { turnId: 'turn-1', toolCallId: 'call-1', execution_progress: payload },
    };
    const updated = reduceToolProjection(state, event);
    expect(updated['call-1'].executionProgress).toBe(JSON.stringify(payload));
    expect(updated['call-2']).toBe(state['call-2']);
    expect(resolveToolCallProjection({ id: 'call-1', name: 'local_shell_exec' }, updated['call-1'])
      .executionProgress).toBe(JSON.stringify(payload));
    for (const changed of [
      { ...payload, stdout_total_bytes: '3' },
      { ...payload, request_id: 'foreign' },
      { ...payload, tool_call_id: 'foreign' },
      { ...payload, fencing_token: '4' },
      { ...payload, payload_hash: 'changed' },
    ]) {
      expect(reduceToolProjection(updated, { ...event,
        data: { ...event.data, execution_progress: changed } })).toBe(updated);
    }
    const cancelled = reduceToolProjection(updated, {
      event: 'cancelled', data: { turnId: 'turn-1' },
    });
    expect(reduceToolProjection(cancelled, event)).toBe(cancelled);
  });
  it('projects the original device failure even when a replay lacks a separate error field', () => {
    const pending = reduceToolProjection({}, {
      event: 'tool_call',
      data: { turnId: 'turn-1', toolCallId: 'call-1', toolName: 'local_file_write', arguments: '{}' },
    });
    const result = JSON.stringify({
      ok: false, toolName: 'local_file_write', callId: 'call-1',
      failure: {
        code: 'CLIENT_CAPABILITY_EXECUTION_FAILED',
        message: "parent 'docs' is a file",
        recovery_hint: 'Choose another workspace directory.',
      },
    });
    const settled = reduceToolProjection(pending, {
      event: 'tool_result', data: { toolCallId: 'call-1', result },
    });
    expect(settled['call-1']).toMatchObject({
      status: 'error', pending: false, error: 'CLIENT_CAPABILITY_EXECUTION_FAILED', result,
    });
  });
  beforeEach(async () => {
    exportAgentTurnDiagnostics.mockReset();
    submitAgentToolDecision.mockReset();
    cancelAgentTurn.mockReset();
    getAgentConversation.mockReset();
    publishEvent.mockReset();
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('crypto', { randomUUID: () => 'decision-generated-1' });
    await toolRuntime.bootstrap(null);
    toolRuntime.reset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('projects Station proposals without invoking command or execution APIs', () => {
    toolRuntime.consume({
      event: 'tool_call',
      data: {
        turnId: 'turn-1',
        toolCallId: 'tool-call-1',
        toolName: 'filesystem.read',
        arguments: '{"resource_ref":"opaque-1"}',
      },
    });

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'pending',
      pending: true,
    });
    expect(submitAgentToolDecision).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();

    toolRuntime.consume(approvalRequired);
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'approval_required',
      approvalId: 'approval-1',
      decisionRevision: 0,
      expiresAt: '2026-09-16T12:00:00Z',
    });
  });

  it('retains an unresolved answer through proposal replay and clears it only at settlement', async () => {
    const identity = {
      actor: 'actor', station: 'station', epoch: 1, topic: 'topic',
      toolCall: 'tool-call-1', revision: 0, payloadHash: 'question',
    };
    const draft = { answer: 'unfinished answer', other: true };
    toolRuntime.questionDrafts.save(identity, draft);
    toolRuntime.consume({
      event: 'tool_call',
      data: { turnId: 'turn-1', toolCallId: identity.toolCall, toolName: 'ask_user', arguments: '{}' },
    });
    expect(await toolRuntime.questionDrafts.load(identity)).toEqual(draft);
    toolRuntime.consume(approvalRequired);
    expect(await toolRuntime.questionDrafts.load(identity)).toEqual(draft);
    toolRuntime.consume({
      event: 'tool_result',
      data: { turnId: 'turn-1', toolCallId: identity.toolCall, result: 'answered' },
    });
    expect(await toolRuntime.questionDrafts.load(identity)).toBeNull();
  });

  it('does not infer ToolCall success from the terminal turn event', () => {
    const pending = reduceToolProjection({}, {
      event: 'tool_call',
      data: {
        turnId: 'turn-1',
        toolCallId: 'tool-call-1',
        toolName: 'filesystem.read',
        arguments: '{}',
      },
    });

    const afterDone = reduceToolProjection(pending, {
      event: 'done',
      data: { turnId: 'turn-1' },
    });

    expect(afterDone).toBe(pending);
    expect(afterDone['tool-call-1']).toMatchObject({
      status: 'pending',
      pending: true,
    });
  });

  it('reconciles a missed approval event from authoritative Turn diagnostics', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{"resource_ref":"opaque-1"}',
          status: AgentToolCallStatus.WAITING_APPROVAL,
          approvalId: 'approval-1',
          decisionId: '',
          decisionRevision: 0n,
          errorCode: '',
          executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
          approvalPolicy: 'manual',
          approvalContext: 'Original native PermissionRequest context',
          manifestId: 'filesystem.read',
          manifestVersion: '1',
          bindingId: 'binding-1',
          bindingRevision: 3n,
          readinessSnapshotId: 'readiness-1',
          targetDeviceId: 'device-1',
        }],
      },
    });

    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1',
      toolCalls: [{
        id: 'tool-call-1',
        name: 'filesystem.read',
        args: '{"resource_ref":"opaque-1"}',
        pending: true,
        status: 'approval_required',
        approvalId: 'approval-1',
        decisionRevision: 0,
        payloadHash: 'payload-1',
      }],
    }])).resolves.toBe(true);

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      turnId: 'turn-1',
      status: 'approval_required',
      pending: true,
      approvalId: 'approval-1',
      decisionRevision: 0,
      payloadHash: 'payload-1',
      executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
      approvalPolicy: 'manual',
      approvalContext: 'Original native PermissionRequest context',
      manifestId: 'filesystem.read',
      manifestVersion: '1',
      bindingId: 'binding-1',
      bindingRevision: 3,
      readinessSnapshotId: 'readiness-1',
      targetDeviceId: 'device-1',
    });
  });

  it('retains the original approval context through decision and settlement without borrowing another approval', () => {
    const waiting = reduceToolProjection({}, { ...approvalRequired, data: {
      ...approvalRequired.data, approvalContext: 'Original permission explanation',
    } });
    expect(resolveToolCallProjection({ id: 'tool-call-1', name: 'filesystem.read' },
      waiting['tool-call-1']).approvalContext).toBe('Original permission explanation');
    const approved = reduceToolProjection(waiting, { event: 'tool_approval_decision', data: {
      toolCallId: 'tool-call-1', decisionId: 'decision-1', decisionRevision: 1, approved: true,
    } });
    const completed = reduceToolProjection(approved, { event: 'tool_result', data: {
      toolCallId: 'tool-call-1', content: 'original result',
    } });
    expect(completed['tool-call-1'].approvalContext).toBe('Original permission explanation');
    const replacement = reduceToolProjection(waiting, { ...approvalRequired, data: {
      ...approvalRequired.data, approvalId: 'another-approval', decisionRevision: 2,
    } });
    expect(replacement['tool-call-1'].approvalContext).toBeUndefined();
  });

  it('retains equal approval rows but publishes newly recovered original context', () => {
    const state = reduceToolProjection({}, approvalRequired);
    const prior = state['tool-call-1'];
    expect(reconcileToolProjectionState(state, [{ ...prior }])).toBe(state);
    const recovered = reconcileToolProjectionState(state, [{ ...prior, approvalContext: 'Recovered explanation' }]);
    expect(recovered).not.toBe(state);
    expect(recovered['tool-call-1'].approvalContext).toBe('Recovered explanation');
    expect(reconcileToolProjectionState(recovered, [{ ...recovered['tool-call-1'] }])).toBe(recovered);
  });

  it('hydrates a live approval proposal from authoritative Turn diagnostics', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{"resource_ref":"opaque-1"}',
          status: AgentToolCallStatus.WAITING_APPROVAL,
          approvalId: 'approval-1',
          decisionId: '',
          decisionRevision: 0n,
          errorCode: '',
          executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
          approvalPolicy: 'manual',
          manifestId: 'filesystem.read',
          manifestVersion: '1',
          bindingId: 'binding-1',
          bindingRevision: 3n,
          readinessSnapshotId: 'readiness-1',
          targetDeviceId: 'device-1',
        }],
      },
    });

    toolRuntime.consume(approvalRequired);

    await vi.waitFor(() => {
      expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
        status: 'approval_required',
        pending: true,
        approvalId: 'approval-1',
        executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
        approvalPolicy: 'manual',
        manifestId: 'filesystem.read',
        manifestVersion: '1',
        bindingId: 'binding-1',
        bindingRevision: 3,
        readinessSnapshotId: 'readiness-1',
        targetDeviceId: 'device-1',
      });
    });
    expect(exportAgentTurnDiagnostics).toHaveBeenCalledOnce();
    expect(exportAgentTurnDiagnostics).toHaveBeenCalledWith('turn-1');
  });

  it('hydrates the original device after a live file receipt has already completed', async () => {
    const source = {
      id: 'file-call', name: 'local_file_edit', args: '{"path":"summary.md"}',
      result: '{"callId":"file-call","toolName":"local_file_edit","output":{"path":"summary.md"}}',
      status: 'success' as const, pending: false,
    };
    toolRuntime.consume({
      event: 'tool_call',
      data: { turnId: 'turn-1', toolCallId: source.id, toolName: source.name, arguments: source.args },
    });
    toolRuntime.consume({
      event: 'tool_result',
      data: { turnId: 'turn-1', toolCallId: source.id, result: source.result },
    });
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: { turnId: 'turn-1', toolCalls: [{
        toolCallId: source.id, toolName: source.name,
        status: AgentToolCallStatus.SUCCEEDED, decisionRevision: 1n,
        executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY, targetDeviceId: 'device-1',
        redactedArguments: '{"path":"[REDACTED]"}', result: source.result,
      }] },
    });
    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1', toolCalls: [source],
    }], { requireDevice: true })).resolves.toBe(true);
    expect(resolveToolCallProjection(source, toolRuntime.getProjection(source.id))).toMatchObject({
      ...source, targetDeviceId: 'device-1', executionOwner: ToolExecutionOwner.CLIENT_CAPABILITY,
    });
    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1', toolCalls: [source],
    }], { requireDevice: true })).resolves.toBe(false);
    expect(exportAgentTurnDiagnostics).toHaveBeenCalledOnce();
  });

  it('does not regress a newer event projection with stale Turn diagnostics', async () => {
    toolRuntime.consume(approvalRequired);
    toolRuntime.consume({
      event: 'tool_approval_decision',
      data: {
        toolCallId: 'tool-call-1',
        decisionId: 'decision-1',
        decisionRevision: 1,
        approved: true,
        payloadHash: 'decision-hash-1',
      },
    });
    const current = toolRuntime.getSnapshot();
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{}',
          status: AgentToolCallStatus.WAITING_APPROVAL,
          approvalId: 'approval-1',
          decisionId: '',
          decisionRevision: 0n,
          errorCode: '',
        }],
      },
    });

    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1',
      toolCalls: [{
        id: 'tool-call-1',
        name: 'filesystem.read',
        pending: true,
        status: 'approval_required',
        approvalId: 'approval-1',
        decisionRevision: 0,
      }],
    }])).resolves.toBe(false);
    expect(toolRuntime.getSnapshot()).toBe(current);
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'approved',
      decisionRevision: 1,
    });
  });

  it('keeps a classified terminal projection immutable at the same revision', () => {
    const expired: ToolProjection = {
      toolCallId: 'tool-call-1',
      turnId: 'turn-1',
      toolName: 'filesystem.read',
      arguments: '{}',
      status: 'expired',
      pending: false,
      error: 'agent.errors.toolApprovalExpired',
      decisionRevision: 0,
      decisionErrorCode: 'TOOL_APPROVAL_EXPIRED',
    };
    const current = { [expired.toolCallId]: expired };
    const reconciled = reconcileToolProjectionState(current, [{
      ...expired,
      status: 'denied',
      error: 'agent.errors.toolApprovalDenied',
      decisionErrorCode: 'TOOL_APPROVAL_DENIED',
    }]);

    expect(reconciled).toBe(current);
  });

  it('ignores late live decision and result events after expiry', () => {
    const expired: ToolProjection = {
      toolCallId: 'tool-call-1',
      turnId: 'turn-1',
      toolName: 'filesystem.read',
      arguments: '{}',
      status: 'expired',
      pending: false,
      error: 'agent.errors.toolApprovalExpired',
      decisionRevision: 0,
      decisionErrorCode: 'TOOL_APPROVAL_EXPIRED',
    };
    const current = { [expired.toolCallId]: expired };

    expect(reduceToolProjection(current, {
      event: 'tool_approval_decision',
      data: {
        toolCallId: 'tool-call-1',
        decisionId: 'late-decision',
        decisionRevision: 1,
        approved: true,
      },
    })).toBe(current);
    expect(reduceToolProjection(current, {
      event: 'tool_result',
      data: {
        toolCallId: 'tool-call-1',
        content: 'late result',
      },
    })).toBe(current);
  });

  it('does not refine an unclassified terminal error to a nonterminal state', () => {
    const failed: ToolProjection = {
      toolCallId: 'tool-call-1',
      turnId: 'turn-1',
      toolName: 'filesystem.read',
      arguments: '{}',
      status: 'error',
      pending: false,
      error: 'agent.errors.providerFailed',
      decisionRevision: 0,
    };
    const current = { [failed.toolCallId]: failed };
    const reconciled = reconcileToolProjectionState(current, [{
      ...failed,
      status: 'approval_required',
      pending: true,
      approvalId: 'approval-1',
      error: undefined,
    }]);

    expect(reconciled).toBe(current);
  });

  it('refines an unclassified terminal message error from Station truth', () => {
    const projected = resolveToolCallProjection({
      id: 'tool-call-1',
      name: 'filesystem.read',
      pending: false,
      status: 'error',
      decisionRevision: 0,
    }, {
      toolCallId: 'tool-call-1',
      turnId: 'turn-1',
      toolName: 'filesystem.read',
      arguments: '{}',
      status: 'expired',
      pending: false,
      error: 'agent.errors.toolApprovalExpired',
      decisionRevision: 0,
      decisionErrorCode: 'TOOL_APPROVAL_EXPIRED',
    });

    expect(projected).toMatchObject({
      status: 'expired',
      error: 'agent.errors.toolApprovalExpired',
    });
  });

  it('projects Station approval expiry as a localized terminal error', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{}',
          status: AgentToolCallStatus.EXPIRED,
          approvalId: 'approval-1',
          decisionId: '',
          decisionRevision: 0n,
          errorCode: 'TOOL_APPROVAL_EXPIRED',
        }],
      },
    });

    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1',
      toolCalls: [{
        id: 'tool-call-1',
        name: 'filesystem.read',
        pending: true,
        status: 'approval_required',
        approvalId: 'approval-1',
        decisionRevision: 0,
      }],
    }])).resolves.toBe(true);

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'expired',
      pending: false,
      error: 'agent.errors.toolApprovalExpired',
      approvalId: 'approval-1',
      decisionRevision: 0,
    });
  });

  it('restores pending approval after seeding a completed assistant tool-call leg', async () => {
    const source = {
      id: 'tool-call-1', name: 'ask_user', args: '{"prompt":"Original question"}',
      pending: false,
    };
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: source.id, toolName: source.name, redactedArguments: source.args,
          status: AgentToolCallStatus.WAITING_APPROVAL,
          approvalId: 'approval-1', decisionRevision: 0n,
        }],
      },
    });
    toolRuntime.reduceToolCalls([source], {
      event: 'tool_call',
      data: { turnId: 'turn-1', toolCallId: source.id, toolName: source.name },
    });
    await toolRuntime.reconcileMessages([{ turnId: 'turn-1', toolCalls: [source] }]);
    expect(toolRuntime.getProjection(source.id)).toMatchObject({
      status: 'approval_required', pending: true,
      approvalId: 'approval-1', decisionRevision: 0,
    });
    expect(resolveToolCallProjection(source, toolRuntime.getProjection(source.id)))
      .toMatchObject({ status: 'approval_required', approvalId: 'approval-1' });
  });

  it('preserves a persisted execution receipt against a late approval replay', async () => {
    const source = {
      id: 'tool-call-1', name: 'ask_user', args: '{}',
      status: 'success' as const, pending: false, result: 'Original answer',
    };
    toolRuntime.reduceToolCalls([source], approvalRequired);
    await toolRuntime.reconcileMessages([{ turnId: 'turn-1', toolCalls: [source] }]);
    expect(toolRuntime.getProjection(source.id)).toMatchObject({
      status: 'success', pending: false, result: source.result,
      approvalId: undefined,
    });
    expect(exportAgentTurnDiagnostics).not.toHaveBeenCalled();
  });

  it('projects Station approval denial as a localized terminal error', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{}',
          status: AgentToolCallStatus.DENIED,
          approvalId: 'approval-1',
          decisionId: 'decision-1',
          decisionRevision: 1n,
          errorCode: 'TOOL_APPROVAL_DENIED',
        }],
      },
    });

    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-1',
      toolCalls: [{
        id: 'tool-call-1',
        name: 'filesystem.read',
        pending: false,
        status: 'denied',
        approvalId: 'approval-1',
        decisionId: 'decision-1',
        decisionRevision: 1,
      }],
    }])).resolves.toBe(true);

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'denied',
      pending: false,
      error: 'agent.errors.toolApprovalDenied',
      decisionErrorCode: 'TOOL_APPROVAL_DENIED',
      approvalId: 'approval-1',
      decisionId: 'decision-1',
      decisionRevision: 1,
    });
  });

  it('projects Connector terminal errors to typed localized recovery', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-connector',
        toolCalls: [{
          toolCallId: 'tool-call-connector',
          toolName: 'connector_resource_1234567890abcdef12345678',
          redactedArguments: '{}',
          status: AgentToolCallStatus.FAILED,
          decisionRevision: 1n,
          errorCode: 'CONNECTOR_REVOCATION_UNCONFIRMED',
        }],
      },
    });

    await expect(toolRuntime.reconcileMessages([{
      turnId: 'turn-connector',
      toolCalls: [{
        id: 'tool-call-connector',
        name: 'connector_resource_1234567890abcdef12345678',
        pending: true,
        status: 'pending',
      }],
    }])).resolves.toBe(true);

    expect(toolRuntime.getProjection('tool-call-connector')).toMatchObject({
      status: 'error',
      pending: false,
      error: 'agent.errors.connectorRevocationUnconfirmed',
    });
  });

  it('reconciles an unknown side effect as a distinct fail-closed state', async () => {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1',
          toolName: 'filesystem.read',
          redactedArguments: '{}',
          status: AgentToolCallStatus.UNKNOWN_SIDE_EFFECT,
          approvalId: 'approval-1',
          decisionId: 'decision-1',
          decisionRevision: 1n,
          errorCode: 'TOOL_EXECUTION_UNKNOWN_SIDE_EFFECT',
        }],
      },
    });
    toolRuntime.consume({
      event: 'tool_call',
      data: {
        turnId: 'turn-1',
        toolCallId: 'tool-call-1',
        toolName: 'filesystem.read',
        arguments: '{}',
      },
    });

    await toolRuntime.reconcile('periodic');

    expect(exportAgentTurnDiagnostics).toHaveBeenCalledWith('turn-1');
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'unknown_side_effect',
      pending: false,
      error: 'agent.errors.toolUnknownSideEffect',
      decisionErrorCode: 'TOOL_EXECUTION_UNKNOWN_SIDE_EFFECT',
      decisionId: 'decision-1',
      decisionRevision: 1,
    });
  });

  it('deduplicates decision projections by identity and revision', () => {
    let state: ToolProjectionState = reduceToolProjection({}, approvalRequired);
    state = reduceToolProjection(state, {
      event: 'tool_approval_decision',
      data: {
        toolCallId: 'tool-call-1',
        decisionId: 'decision-1',
        decisionRevision: 1,
        approved: true,
        payloadHash: 'decision-hash-1',
      },
    });
    const accepted = state['tool-call-1'];

    state = reduceToolProjection(state, {
      event: 'tool_approval_decision',
      data: {
        toolCallId: 'tool-call-1',
        decisionId: 'decision-stale',
        decisionRevision: 0,
        approved: false,
        payloadHash: 'decision-hash-stale',
      },
    });
    expect(state['tool-call-1']).toBe(accepted);

    state = reduceToolProjection(state, {
      event: 'tool_approval_decision',
      data: {
        toolCallId: 'tool-call-1',
        decisionId: 'decision-conflict',
        decisionRevision: 1,
        approved: false,
        payloadHash: 'decision-hash-conflict',
      },
    });
    expect(state['tool-call-1']).toBe(accepted);
    expect(state['tool-call-1']).toMatchObject({
      status: 'approved',
      decisionRevision: 1,
    });
  });

  it('retains an explicit unknown receipt disposition across stale readback', async () => {
    toolRuntime.consume({ event: 'tool_call', data: {
      turnId: 'turn-1', toolCallId: 'tool-call-1', toolName: 'local_file_write', arguments: '{}',
    } });
    const fact = {
      toolCallId: 'tool-call-1', toolName: 'local_file_write',
      status: AgentToolCallStatus.UNKNOWN_SIDE_EFFECT, decisionRevision: 1n,
      unknownReceiptAbandonedAt: { seconds: 1n, nanos: 0 },
    };
    exportAgentTurnDiagnostics.mockResolvedValue({ replay: { turnId: 'turn-1', toolCalls: [fact] } });
    cancelAgentTurn.mockResolvedValue({ turn_id: 'turn-1', status: 'unknown_receipt_abandoned' });
    await toolRuntime.abandonUnknownReceipts('turn-1');
    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      unknownReceiptAbandoned: true, status: 'unknown_side_effect', pending: false,
    });
    exportAgentTurnDiagnostics.mockResolvedValue({ replay: {
      turnId: 'turn-1', toolCalls: [{ ...fact, unknownReceiptAbandonedAt: undefined }],
    } });
    await toolRuntime.reconcile('stale-readback');
    expect(toolRuntime.getProjection('tool-call-1')?.unknownReceiptAbandoned).toBe(true);
    expect(submitAgentToolDecision).not.toHaveBeenCalled();
  });

  it('rejects an unconfirmed or retired-session receipt decision', async () => {
    cancelAgentTurn.mockResolvedValue({ turn_id: 'turn-other', status: 'unknown_receipt_abandoned' });
    await expect(toolRuntime.abandonUnknownReceipts('turn-1')).rejects.toThrow('Station did not confirm');
    let acknowledge!: (value: { turn_id: string; status: string }) => void;
    cancelAgentTurn.mockReturnValue(new Promise((resolve) => { acknowledge = resolve; }));
    const command = toolRuntime.abandonUnknownReceipts('turn-1');
    await toolRuntime.bootstrap('another-actor');
    acknowledge({ turn_id: 'turn-1', status: 'unknown_receipt_abandoned' });
    await expect(command).rejects.toThrow('session changed');
    expect(exportAgentTurnDiagnostics).not.toHaveBeenCalled();
  });

  it('submits one complete CAS intent for concurrent duplicate actions', async () => {
    let resolveRequest: ((value: {
      accepted: boolean;
      decision_revision: number;
      approval_id: string;
      tool_call_id: string;
      decision_id: string;
      approved: boolean;
      idempotency_key: string;
      payload_hash: string;
      error_code: string;
    }) => void) | undefined;
    submitAgentToolDecision.mockImplementation(() => new Promise((resolve) => {
      resolveRequest = resolve;
    }));
    toolRuntime.consume(approvalRequired);

    const first = toolRuntime.submitDecision('tool-call-1', true);
    const duplicate = toolRuntime.submitDecision('tool-call-1', true);

    expect(duplicate).toBe(first);
    expect(submitAgentToolDecision).toHaveBeenCalledTimes(1);
    expect(submitAgentToolDecision).toHaveBeenCalledWith({
      approval_id: 'approval-1',
      tool_call_id: 'tool-call-1',
      decision_id: 'decision-generated-1',
      expected_revision: 0,
      approved: true,
      idempotency_key: 'decision-generated-1',
    });

    resolveRequest?.({
      accepted: true,
      decision_revision: 1,
      approval_id: 'approval-1',
      tool_call_id: 'tool-call-1',
      decision_id: 'decision-generated-1',
      approved: true,
      idempotency_key: 'decision-generated-1',
      payload_hash: 'decision-hash-1',
      error_code: 'TOOL_APPROVAL_DECISION_ERROR_CODE_UNSPECIFIED',
    });
    await first;

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'approved',
      decisionRevision: 1,
      payloadHash: 'decision-hash-1',
    });
  });

  const recoveryIntent = {
    conversation_id: 'conversation-1', turn_id: 'turn-1',
    source_attempt_id: 'attempt-1', expected_conversation_version: 7,
  };
  const recoveryResponse = {
    accepted: true, approved: false, decision_revision: 1,
    approval_id: 'approval-1', tool_call_id: 'tool-call-1', decision_id: 'decision-generated-1',
    idempotency_key: 'decision-generated-1', payload_hash: 'recovery-hash',
    error_code: 'TOOL_APPROVAL_DECISION_ERROR_CODE_UNSPECIFIED',
    recovery: {
      agent_id: 'agent-1',
      conversation_id: 'conversation-1', turn_id: 'turn-1', source_attempt_id: 'attempt-1',
      attempt_id: 'attempt-2', continuation_id: 'continuation-1', conversation_version: 8,
    },
  };

  function prepareRecoverySource() {
    exportAgentTurnDiagnostics.mockResolvedValue({
      replay: {
        conversationId: 'conversation-1', turnId: 'turn-1',
        toolCalls: [{
          toolCallId: 'tool-call-1', attemptId: 'attempt-1', approvalId: 'approval-1',
          decisionRevision: 0n, status: AgentToolCallStatus.WAITING_APPROVAL,
        }],
      },
    });
    getAgentConversation.mockResolvedValue({ conversation_id: 'conversation-1', version: 7 });
    toolRuntime.consume(approvalRequired);
  }

  it('submits rejection and recovery in one command after reading original source', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    const first = toolRuntime.submitDecision('tool-call-1', false, undefined, true);
    expect(toolRuntime.submitDecision('tool-call-1', false, undefined, true)).toBe(first);
    await first;
    expect(submitAgentToolDecision).toHaveBeenCalledTimes(1);
    expect(submitAgentToolDecision).toHaveBeenCalledWith(expect.objectContaining({
      approved: false, recovery: recoveryIntent,
    }));
    expect(cancelAgentTurn).not.toHaveBeenCalled();
    expect(toolRuntime.getProjection('tool-call-1')?.status).toBe('denied');
    expect(publishEvent).toHaveBeenCalledWith(EVENT.AGENT_TURN_ADMITTED, {
      conversationId: 'conversation-1', agentId: 'agent-1', turnId: 'turn-1', attemptId: 'attempt-2',
    });
  });

  it('submits a reasoned rejection through recovery with the answer field', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    const first = toolRuntime.submitDecision('tool-call-1', false, 'only edit src', true);
    expect(toolRuntime.submitDecision('tool-call-1', false, 'only edit src', true)).toBe(first);
    await first;
    expect(submitAgentToolDecision).toHaveBeenCalledTimes(1);
    expect(submitAgentToolDecision).toHaveBeenCalledWith(expect.objectContaining({
      approved: false,
      answer: 'only edit src',
      recovery: recoveryIntent,
    }));
    expect(toolRuntime.getProjection('tool-call-1')?.status).toBe('denied');
  });

  it('trims surrounding whitespace from the reason', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    await toolRuntime.submitDecision('tool-call-1', false, '  use platform_file  ', true);
    const input = submitAgentToolDecision.mock.calls[0][0];
    expect(input).toMatchObject({ approved: false, answer: 'use platform_file' });
    expect(input.recovery).toEqual(recoveryIntent);
  });

  it('treats a whitespace-only reason as absent and keeps the legacy payload', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    await toolRuntime.submitDecision('tool-call-1', false, '   ', true);
    const input = submitAgentToolDecision.mock.calls[0][0];
    expect(input).toMatchObject({ approved: false, recovery: recoveryIntent });
    expect(input).not.toHaveProperty('answer');
  });

  it('keeps the plain recovery wrapper free of an answer payload', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    await continueAgentWithoutTool('tool-call-1');
    expect(submitAgentToolDecision).toHaveBeenCalledWith(expect.objectContaining({
      approved: false, recovery: recoveryIntent,
    }));
    expect(submitAgentToolDecision.mock.calls[0][0]).not.toHaveProperty('answer');
  });

  it('routes the named reason wrapper through the real decision intent', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue(recoveryResponse);
    await rejectAgentToolWithReason('tool-call-1', 'do not write outside src');
    expect(submitAgentToolDecision).toHaveBeenCalledWith(expect.objectContaining({
      approved: false,
      answer: 'do not write outside src',
      recovery: recoveryIntent,
    }));
  });

  it('keeps approval out of the continue-without-tool recovery guard', async () => {
    toolRuntime.consume(approvalRequired);
    await expect(
      toolRuntime.submitDecision('tool-call-1', true, undefined, true),
    ).rejects.toThrow('agent.toolDecisionInvalid');
    await expect(
      toolRuntime.submitDecision('tool-call-1', true, 'reason', true),
    ).rejects.toThrow('agent.toolDecisionInvalid');
    expect(submitAgentToolDecision).not.toHaveBeenCalled();
    expect(toolRuntime.getProjection('tool-call-1')?.status).toBe('approval_required');
  });

  it('replays the exact reasoned recovery intent after a lost acknowledgement', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce(recoveryResponse);
    await expect(
      toolRuntime.submitDecision('tool-call-1', false, 'only edit src', true),
    ).rejects.toThrow('connection lost');
    const firstInput = submitAgentToolDecision.mock.calls[0][0];
    expect(firstInput).toMatchObject({ answer: 'only edit src', recovery: recoveryIntent });
    getAgentConversation.mockResolvedValue({ conversation_id: 'conversation-1', version: 99 });
    await toolRuntime.submitDecision('tool-call-1', false, 'only edit src', true);
    expect(submitAgentToolDecision.mock.calls[1][0]).toEqual(firstInput);
  });

  it('replays the exact recovery intent after a lost acknowledgement', async () => {
    prepareRecoverySource();
    submitAgentToolDecision.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce(recoveryResponse);
    await expect(toolRuntime.submitDecision('tool-call-1', false, undefined, true)).rejects.toThrow('connection lost');
    const firstInput = submitAgentToolDecision.mock.calls[0][0];
    getAgentConversation.mockResolvedValue({ version: 99 });
    const reads = getAgentConversation.mock.calls.length;
    await toolRuntime.submitDecision('tool-call-1', false, undefined, true);
    expect(submitAgentToolDecision.mock.calls[1][0]).toEqual(firstInput);
    expect(getAgentConversation).toHaveBeenCalledTimes(reads);
  });

  it.each([
    null,
    { ...recoveryResponse.recovery, attempt_id: 'attempt-1' },
    { ...recoveryResponse.recovery, source_attempt_id: 'foreign' },
    { ...recoveryResponse.recovery, conversation_version: 7 },
  ])('rejects missing or contradictory recovery acknowledgement %s', async (recovery) => {
    prepareRecoverySource();
    submitAgentToolDecision.mockResolvedValue({ ...recoveryResponse, recovery });
    await expect(toolRuntime.submitDecision('tool-call-1', false, undefined, true))
      .rejects.toThrow('agent.toolDecisionResponseMismatch');
    expect(toolRuntime.getProjection('tool-call-1')?.status).toBe('approval_required');
  });

  it('does not submit recovery when its actor scope changes during source lookup', async () => {
    prepareRecoverySource();
    let resolveConversation: ((value: { version: number }) => void) | undefined;
    getAgentConversation.mockImplementation(() => new Promise((resolve) => { resolveConversation = resolve; }));
    const command = toolRuntime.submitDecision('tool-call-1', false, undefined, true);
    await vi.waitFor(() => expect(getAgentConversation).toHaveBeenCalledTimes(1));
    toolRuntime.reset();
    resolveConversation?.({ version: 7 });
    await expect(command).rejects.toThrow('agent.toolDecisionUnavailable');
    expect(submitAgentToolDecision).not.toHaveBeenCalled();
  });

  it('binds clarification answers to the decision and deduplicates identical submits', async () => {
    submitAgentToolDecision.mockImplementation(() => new Promise(() => {}));
    toolRuntime.consume({
      ...approvalRequired,
      data: { ...approvalRequired.data, toolName: 'ask_user' },
    });
    const first = toolRuntime.submitDecision('tool-call-1', true, 'Custom answer');
    expect(toolRuntime.submitDecision('tool-call-1', true, 'Custom answer')).toBe(first);
    expect(submitAgentToolDecision).toHaveBeenCalledTimes(1);
    expect(submitAgentToolDecision.mock.calls[0][0]).toMatchObject({
      tool_call_id: 'tool-call-1',
      answer: 'Custom answer',
      approved: true,
    });
  });

  it('retains the typed denial outcome in the terminal projection', async () => {
    submitAgentToolDecision.mockResolvedValue({
      accepted: true,
      decision_revision: 1,
      approval_id: 'approval-1',
      tool_call_id: 'tool-call-1',
      decision_id: 'decision-generated-1',
      approved: false,
      idempotency_key: 'decision-generated-1',
      payload_hash: 'decision-hash-1',
      error_code: 'TOOL_APPROVAL_DECISION_ERROR_CODE_UNSPECIFIED',
      outcome_error: {
        error: 'agent.errors.toolApprovalDenied',
        error_type: 'TOOL_APPROVAL_DENIED',
        locale_key: 'agent.errors.toolApprovalDenied',
        retryable: false,
        terminal: true,
        details: {
          tool_call_id: 'tool-call-1',
          decision_id: 'decision-generated-1',
        },
      },
    });
    toolRuntime.consume(approvalRequired);

    await toolRuntime.submitDecision('tool-call-1', false);

    const projection = toolRuntime.getProjection('tool-call-1');
    expect(projection).toMatchObject({
      status: 'denied',
      pending: false,
      error: 'agent.errors.toolApprovalDenied',
      decisionId: 'decision-generated-1',
      decisionRevision: 1,
      decisionErrorCode: 'agent.errors.toolApprovalDenied',
      decisionOutcome: {
        error_type: 'TOOL_APPROVAL_DENIED',
        locale_key: 'agent.errors.toolApprovalDenied',
        retryable: false,
        terminal: true,
        details: {
          tool_call_id: 'tool-call-1',
          decision_id: 'decision-generated-1',
        },
      },
    });
    expect(resolveToolCallProjection({
      id: 'tool-call-1',
      name: 'filesystem.read',
      pending: false,
      status: 'success',
      decisionId: 'decision-generated-1',
      decisionRevision: 1,
    }, projection)).toMatchObject({
      status: 'denied',
      error: 'agent.errors.toolApprovalDenied',
    });
  });

  it('projects a rejected expired decision as a typed terminal error', async () => {
    submitAgentToolDecision.mockResolvedValue({
      accepted: false,
      decision_revision: 0,
      approval_id: 'approval-1',
      tool_call_id: 'tool-call-1',
      decision_id: 'decision-generated-1',
      approved: true,
      idempotency_key: 'decision-generated-1',
      payload_hash: 'decision-hash-1',
      error_code: 'TOOL_APPROVAL_DECISION_ERROR_CODE_EXPIRED',
      outcome_error: {
        error: 'agent.errors.toolApprovalExpired',
        error_type: 'TOOL_APPROVAL_EXPIRED',
        locale_key: 'agent.errors.toolApprovalExpired',
        retryable: true,
        terminal: true,
        details: {
          decision_id: 'decision-generated-1',
          expires_at: '2026-09-04T22:00:00Z',
        },
      },
    });
    toolRuntime.consume(approvalRequired);

    await toolRuntime.submitDecision('tool-call-1', true);

    expect(toolRuntime.getProjection('tool-call-1')).toMatchObject({
      status: 'expired',
      pending: false,
      decisionRevision: 0,
      decisionErrorCode: 'agent.errors.toolApprovalExpired',
      decisionOutcome: {
        error_type: 'TOOL_APPROVAL_EXPIRED',
        locale_key: 'agent.errors.toolApprovalExpired',
        retryable: true,
        terminal: true,
        details: {
          decision_id: 'decision-generated-1',
          expires_at: '2026-09-04T22:00:00Z',
        },
      },
    });
  });

  it('projects result and terminal events without Web execution authority', () => {
    let state = reduceToolProjection({}, approvalRequired);
    state = reduceToolProjection(state, {
      event: 'tool_result',
      data: {
        turnId: 'turn-1',
        toolCallId: 'tool-call-1',
        result: '{"ok":true}',
      },
    });

    expect(state['tool-call-1']).toMatchObject({
      status: 'success',
      pending: false,
      result: '{"ok":true}',
    });
    expect(submitAgentToolDecision).not.toHaveBeenCalled();
  });
});
