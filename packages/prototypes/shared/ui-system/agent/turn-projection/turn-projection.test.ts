import { describe, expect, it } from 'vitest';
import {
  createEmptyProjection,
  foldTurnEvent,
  type TurnProjectionEvent,
} from './turn-projection';

const base = { turnId: 't', seq: 1, runtime: 'direct_model' as const };

function ev<E extends TurnProjectionEvent>(e: E): E {
  return e;
}

describe('foldTurnEvent — reasoning/text boundary is event driven', () => {
  it('keeps reasoning and answer as separate blocks and never ends thinking on first delta', () => {
    let p = createEmptyProjection('t', 'direct_model');
    p = foldTurnEvent(p, ev({ ...base, seq: 1, type: 'run.started' }));
    p = foldTurnEvent(p, ev({ ...base, seq: 2, type: 'reasoning.started', blockId: 'r1', ordinal: 0 }));
    p = foldTurnEvent(p, ev({ ...base, seq: 3, type: 'reasoning.delta', blockId: 'r1', delta: '分析' }));
    // A text start is the explicit boundary; a stray text delta does not close reasoning.
    p = foldTurnEvent(p, ev({ ...base, seq: 4, type: 'text.started', blockId: 'a1', ordinal: 1 }));
    p = foldTurnEvent(p, ev({ ...base, seq: 5, type: 'text.delta', blockId: 'a1', delta: '答案' }));
    p = foldTurnEvent(p, ev({ ...base, seq: 6, type: 'reasoning.ended', blockId: 'r1', durationMs: 1200 }));
    p = foldTurnEvent(p, ev({ ...base, seq: 7, type: 'text.ended', blockId: 'a1' }));
    p = foldTurnEvent(p, ev({ ...base, seq: 8, type: 'run.completed', followUps: ['继续'] }));

    const reasoning = p.blocks.find(b => b.kind === 'reasoning')!;
    const text = p.blocks.find(b => b.kind === 'text')!;
    expect(reasoning.text).toBe('分析');
    expect(reasoning.status).toBe('done');
    expect((reasoning as { durationMs?: number }).durationMs).toBe(1200);
    expect(text.text).toBe('答案');
    expect(text.status).toBe('done');
    expect(p.status).toBe('completed');
    expect(p.terminal).toBe(true);
    expect(p.followUps).toEqual(['继续']);
  });
});

describe('foldTurnEvent — DM vs CLI tool ownership and state machine', () => {
  it('records host-executed tools for DM and provider-runtime tools for CLI', () => {
    let dm = createEmptyProjection('d', 'direct_model');
    dm = foldTurnEvent(dm, ev({ ...base, turnId: 'd', type: 'tool.started', toolCallId: 'c1', name: 'shell', owner: 'host' }));
    let cli = createEmptyProjection('c', 'external_agent_cli');
    cli = foldTurnEvent(cli, ev({ ...base, turnId: 'c', runtime: 'external_agent_cli', type: 'tool.started', toolCallId: 'x1', name: 'bash', owner: 'provider_runtime', native: { parent_tool_use_id: 'p' } }));
    expect((dm.blocks[0] as { owner: string }).owner).toBe('host');
    const cliTool = cli.blocks[0] as { owner: string; native: unknown };
    expect(cliTool.owner).toBe('provider_runtime');
    expect(cliTool.native).toEqual({ parent_tool_use_id: 'p' });
  });

  it('folds approval pending -> decision -> running -> completed', () => {
    let p = createEmptyProjection('t', 'direct_model');
    p = foldTurnEvent(p, ev({ ...base, type: 'tool.approval_required', approvalId: 'a1', toolCallId: 'c9', toolName: 'shell', arguments: 'rm x' }));
    expect(p.status).toBe('awaiting_approval');
    let tool = p.blocks.find(b => b.kind === 'tool') as { state: string; approval?: unknown };
    expect(tool.state).toBe('awaiting_approval');
    p = foldTurnEvent(p, ev({ ...base, seq: 2, type: 'tool.approval_decision', approvalId: 'a1', toolCallId: 'c9', approved: true }));
    p = foldTurnEvent(p, ev({ ...base, seq: 3, type: 'tool.completed', toolCallId: 'c9', owner: 'host', resultView: { kind: 'shell', exitCode: 0 } }));
    tool = p.blocks.find(b => b.kind === 'tool') as { state: string; result?: { exitCode?: number } };
    expect(tool.state).toBe('completed');
    expect(tool.result?.exitCode).toBe(0);
  });

  it('can create a tool from argument deltas that arrive before tool.started (CLI streaming args)', () => {
    let p = createEmptyProjection('t', 'external_agent_cli');
    p = foldTurnEvent(p, ev({ ...base, runtime: 'external_agent_cli', type: 'tool.input_delta', toolCallId: 'z', delta: '{"cmd":' }));
    p = foldTurnEvent(p, ev({ ...base, seq: 2, runtime: 'external_agent_cli', type: 'tool.input_delta', toolCallId: 'z', delta: '"ls"}' }));
    const tool = p.blocks.find(b => b.kind === 'tool') as { argumentsText: string; state: string };
    expect(tool.argumentsText).toBe('{"cmd":"ls"}');
    expect(tool.state).toBe('input_streaming');
  });
});

describe('foldTurnEvent — ordering, idempotency and snapshots', () => {
  it('ignores older seq and duplicate terminal events', () => {
    let p = createEmptyProjection('t');
    p = foldTurnEvent(p, ev({ ...base, seq: 5, type: 'run.completed' }));
    const terminal = p.terminal;
    p = foldTurnEvent(p, ev({ ...base, seq: 9, type: 'run.failed', error: { message: 'late' } }));
    expect(p.status).toBe('completed');
    expect(p.terminal).toBe(terminal);
    // older seq ignored even if not terminal
    const before = p;
    p = foldTurnEvent(p, ev({ ...base, seq: 2, type: 'notice', text: 'old', tone: 'info' }));
    expect(p).toBe(before);
  });

  it('replaces projection on snapshot and ignores events for other turns', () => {
    const snap = { ...createEmptyProjection('snap'), status: 'running' as const, lastSeq: 40 };
    const p = foldTurnEvent(createEmptyProjection('t'), ev({ ...base, type: 'snapshot', snapshot: snap }));
    expect(p.turnId).toBe('snap');
    expect(p.lastSeq).toBe(40);
    const other = foldTurnEvent(p, ev({ ...base, turnId: 'other', type: 'run.started' }));
    expect(other).toBe(p);
  });

  it('registers and de-duplicates artifacts by id', () => {
    let p = createEmptyProjection('t');
    p = foldTurnEvent(p, ev({ ...base, type: 'artifact.updated', artifact: { id: 'a1', title: 'report.md' } }));
    p = foldTurnEvent(p, ev({ ...base, seq: 2, type: 'artifact.updated', artifact: { id: 'a1', title: 'report.md', path: '/r.md' } }));
    expect(p.artifacts).toHaveLength(1);
    expect(p.artifacts[0].path).toBe('/r.md');
  });
});
