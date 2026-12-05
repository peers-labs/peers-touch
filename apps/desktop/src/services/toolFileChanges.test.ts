import { describe, expect, it } from 'vitest';
import { readToolFileChanges, readToolFileLocations } from './toolFileChanges';
import type { ToolCallInfo } from '../store/chat';

const receipt = (diff_stats: unknown, extra = {}): ToolCallInfo => ({
  id: 'edit', name: 'local_file_edit', args: '{"path":"src/agent.ts"}',
  status: 'success', result: JSON.stringify({ output: { diff_stats, ...extra } }),
});

describe('file change receipt projection', () => {
  it('opens exact applied paths and refuses a substituted receipt', () => {
    const tool = receipt({ added: 1, deleted: 0 }, { path: '/root/a.ts' });
    expect(readToolFileLocations(tool)).toEqual(['/root/a.ts']);
    expect(readToolFileLocations({ ...tool, pending: true })).toEqual([]);
    expect(readToolFileLocations({ ...tool, result: JSON.stringify({ callId: 'foreign', output: { path: '/root/a.ts' } }) })).toEqual([]);
    expect(readToolFileLocations({ ...tool, result: JSON.stringify({ toolName: 'foreign', path: '/root/a.ts' }) })).toEqual([]);
    expect(readToolFileLocations({ ...tool, name: 'local_file_patch', status: 'error',
      result: JSON.stringify({ output: { files: [
        { path: '/root/a.ts', status: 'applied' }, { path: '/root/b.ts', status: 'not_applied' },
      ] } }) })).toEqual(['/root/a.ts']);
  });
  it('counts only applied members of a partial multi-file patch', () => {
    const tool: ToolCallInfo = {
      id: 'patch', name: 'local_file_patch', status: 'error',
      args: JSON.stringify({ files: [{ path: 'one.ts' }, { path: 'two.ts' }] }),
      result: JSON.stringify({ ok: false, output: { files: [
        { path: 'one.ts', status: 'applied', diff_stats: { added: 2, deleted: 1 } },
        { path: 'two.ts', status: 'not_applied', diff_stats: { added: 99, deleted: 99 } },
      ] } }),
    };
    expect(readToolFileChanges(tool)).toEqual({ path: 'one.ts, two.ts', added: 2, deleted: 1 });
    expect(readToolFileChanges({ ...tool, pending: true })).toEqual({ path: 'one.ts, two.ts' });
    expect(readToolFileChanges({ ...tool, result: JSON.stringify({ output: { files: [
      { path: 'one.ts', status: 'applied', diff_stats: { added: '2', deleted: 1 } },
    ] } }) })).toEqual({ path: 'one.ts' });
  });
  it('uses complete worker counts even when the preview is truncated', () => {
    expect(readToolFileChanges(receipt({ added: 31, deleted: 63 },
      { unified_diff: '+only one preview line', diff_truncated: true })))
      .toEqual({ path: 'src/agent.ts', added: 31, deleted: 63 });
    expect(readToolFileChanges(receipt({ added: 0, deleted: 0 })))
      .toEqual({ path: 'src/agent.ts', added: 0, deleted: 0 });
  });
  it('does not invent counts from arguments, legacy previews, or failed writes', () => {
    for (const stats of [null, {}, { added: -1, deleted: 0 }, { added: '31', deleted: 63 }]) {
      expect(readToolFileChanges(receipt(stats))).toEqual({ path: 'src/agent.ts' });
    }
    for (const status of ['pending', 'denied', 'error', 'cancelled', 'approval_required'] as const) {
      expect(readToolFileChanges({ ...receipt({ added: 31, deleted: 63 }), status }))
        .toEqual({ path: 'src/agent.ts' });
    }
  });
  it('retains exact numbers on duplicate replay and tolerates malformed payloads', () => {
    const tool = receipt({ added: 31, deleted: 63 });
    expect(readToolFileChanges(tool)).toEqual(readToolFileChanges(tool));
    for (const raw of ['null', '[]', '"text"', '{partial']) {
      expect(readToolFileChanges({ ...tool, args: raw, result: raw })).toEqual({ path: '' });
    }
  });
});
