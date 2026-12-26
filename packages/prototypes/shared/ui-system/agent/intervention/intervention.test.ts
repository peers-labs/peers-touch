import { describe, expect, it } from 'vitest';
import {
  buildGrant,
  choiceFromDigit,
  commandFingerprint,
  coverBatchSiblings,
  evaluateIntervention,
  isCoveredByRemember,
  moveChoice,
  supportedModesForAdapter,
  type InterventionRequest,
} from './intervention-model';
import { buildScenario } from './fixtures';

function req(partial: Partial<InterventionRequest> = {}): InterventionRequest {
  return {
    id: 'r1',
    batchId: 'b',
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
    risk: 'normal',
    rememberable: true,
    scopeOptions: ['ONCE', 'SESSION', 'WORKSPACE'],
    ...partial,
  };
}

describe('intervention policy core', () => {
  it('denies blacklist in every mode and never grants remember', () => {
    const black = req({
      id: 'bl', body: 'shell', family: 'shell', capability: 'local_shell_exec',
      command: 'sudo rm -rf / --no-preserve-root', risk: 'blacklist',
    });
    for (const mode of ['ask', 'acceptEdits', 'trustedWorkspace', 'plan'] as const) {
      expect(evaluateIntervention(black, { mode, grants: [] })).toBe('deny');
      expect(isCoveredByRemember(black, buildGrant(black, 'WORKSPACE'))).toBe(false);
    }
  });

  it('hard-denies out-of-root writes but asks once for out-of-root reads', () => {
    const outWrite = req({ path: '~/Documents/x.ts', risk: 'out-of-root' });
    expect(evaluateIntervention(outWrite, { mode: 'trustedWorkspace', grants: [] })).toBe('deny');
    const outRead = req({ body: 'read', capability: 'local_file_read', path: '~/Documents/notes.md', risk: 'out-of-root' });
    expect(evaluateIntervention(outRead, { mode: 'acceptEdits', grants: [] })).toBe('ask');
  });

  it('acceptEdits auto-allows in-root edits but keeps shell asking', () => {
    expect(evaluateIntervention(req(), { mode: 'acceptEdits', grants: [] })).toBe('allow');
    const edit = req({ body: 'edit', capability: 'local_file_edit' });
    expect(evaluateIntervention(edit, { mode: 'acceptEdits', grants: [] })).toBe('allow');
    const shell = req({ body: 'shell', family: 'shell', capability: 'local_shell_exec', command: 'pnpm test' });
    expect(evaluateIntervention(shell, { mode: 'acceptEdits', grants: [] })).toBe('ask');
  });

  it('plan denies writes/commands and allows reads', () => {
    expect(evaluateIntervention(req(), { mode: 'plan', grants: [] })).toBe('deny');
    expect(evaluateIntervention(req({ body: 'read', capability: 'local_file_read' }), { mode: 'plan', grants: [] })).toBe('allow');
    expect(evaluateIntervention(req({ body: 'shell', family: 'shell', command: 'ls' }), { mode: 'plan', grants: [] })).toBe('deny');
  });

  it('workspace grant covers same root but never widens it', () => {
    const remembered = req({ id: 'a', path: '~/code/peers-agent/src/permission/a.ts' });
    const grant = buildGrant(remembered, 'WORKSPACE');
    expect(isCoveredByRemember(req({ id: 'b', path: '~/code/peers-agent/src/other/b.ts' }), grant)).toBe(true);
    expect(isCoveredByRemember(req({ id: 'c', path: '~/code/other/c.ts' }), grant)).toBe(false);
  });

  it('session grant is prefix-scoped to the parent directory', () => {
    const grant = buildGrant(req({ id: 'a', path: '~/code/peers-agent/src/permission/a.ts' }), 'SESSION');
    expect(isCoveredByRemember(req({ id: 'b', path: '~/code/peers-agent/src/permission/b.ts' }), grant)).toBe(true);
    expect(isCoveredByRemember(req({ id: 'c', path: '~/code/peers-agent/src/components/c.ts' }), grant)).toBe(false);
  });

  it('batch sibling coverage is fail-closed', () => {
    const fixture = buildScenario('batch', 'dm', 3);
    const [first, second, third] = fixture.requests;
    const result = coverBatchSiblings(fixture.requests, { requestId: first.id, scope: 'SESSION' });
    expect(result.coveredIds).toContain(second.id);
    expect(result.coveredIds).toContain(third.id);
    expect(result.decisions[second.id]?.coveredByRequestId).toBe(first.id);
  });

  it('shell remember matches argv fingerprint only', () => {
    const shell = req({ body: 'shell', family: 'shell', capability: 'local_shell_exec', command: 'CI=true pnpm vitest run foo' });
    const grant = buildGrant(shell, 'SESSION');
    expect(grant.fingerprint).toBe(commandFingerprint('pnpm vitest run foo'));
    expect(isCoveredByRemember(req({ body: 'shell', family: 'shell', command: 'pnpm vitest run foo --watch' }), grant)).toBe(true);
    expect(isCoveredByRemember(req({ body: 'shell', family: 'shell', command: 'pnpm build' }), grant)).toBe(false);
  });

  it('keyboard model maps digits and moves selection', () => {
    expect(choiceFromDigit('1')).toBe('once');
    expect(choiceFromDigit('2')).toBe('remember');
    expect(choiceFromDigit('3')).toBe('reject');
    expect(moveChoice('once', -1)).toBe('reject');
    expect(moveChoice('reject', 1)).toBe('once');
  });

  it('adapter matrix never promises unsupported modes', () => {
    expect(supportedModesForAdapter('cursor')).toEqual(['ask', 'plan']);
    expect(supportedModesForAdapter('trae')).toContain('acceptEdits');
    expect(supportedModesForAdapter('codex')).not.toContain('trustedWorkspace');
  });
});
