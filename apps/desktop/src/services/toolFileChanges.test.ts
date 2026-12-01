import { describe, expect, it } from 'vitest';
import { readToolFileChanges } from './toolFileChanges';
import type { ToolCallInfo } from '../store/chat';

const receipt = (diff_stats: unknown, extra = {}): ToolCallInfo => ({
  id: 'edit', name: 'local_file_edit', args: '{"path":"src/agent.ts"}',
  status: 'success', result: JSON.stringify({ output: { diff_stats, ...extra } }),
});

describe('file change receipt projection', () => {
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
