import { describe, expect, it } from 'vitest';
import type { ToolCallInfo } from '../../store/chat';
import { turnFileReferences } from './turnFileReferences';

function tool(name: string, output: object, id = 'call'): ToolCallInfo {
  return { id, name, status: 'success', result: JSON.stringify({ callId: id, toolName: name, output }) };
}

describe('answer file references from original receipts', () => {
  it('includes read and listed files, preserving their original call and full location', () => {
    const refs = turnFileReferences([
      tool('local_file_read', { path: 'wks-a/purchase.txt', content: 'actual receipt', truncated: false, bytesRead: 14 }, 'read'),
      tool('local_workspace_list', { path: 'wks-a', entries: [
        { name: 'folder', path: 'wks-a/folder', kind: 'directory', size: 0 },
        { name: 'purchase.txt', path: 'wks-a/purchase.txt', kind: 'file', size: 14 },
        { name: 'other.txt', path: 'wks-a/other.txt', kind: 'file', size: 7 },
      ] }, 'list'),
    ]);
    expect(refs.map(ref => [ref.name, ref.path, ref.toolCallId])).toEqual([
      ['purchase.txt', 'wks-a/purchase.txt', 'list'],
      ['other.txt', 'wks-a/other.txt', 'list'],
    ]);
    expect(refs[0].href).toContain('workspace/list?path=wks-a%2Fpurchase.txt');
  });

  it('rejects failed/missing, mismatched and argument-only locations', () => {
    const valid = tool('local_file_read', { path: '/x.txt', content: 'x', truncated: false, bytesRead: 1 });
    expect(turnFileReferences([
      { ...valid, status: 'error' }, { ...valid, pending: true },
      { ...valid, id: 'foreign' }, { ...valid, result: undefined, args: '{"path":"/x.txt"}' },
      tool('local_file_read', { path: '/missing.txt', exists: false, error: 'missing' }),
    ])).toEqual([]);
  });

  it('retains separate files with the same basename and only applied patch members', () => {
    const refs = turnFileReferences([
      tool('local_file_patch', { files: [
        { path: '/one/x.txt', status: 'applied' }, { path: '/two/x.txt', status: 'applied' },
        { path: '/failed.txt', status: 'failed' },
      ] }),
    ]);
    expect(refs.map(ref => ref.path)).toEqual(['/one/x.txt', '/two/x.txt']);
    expect(refs[0].href).not.toBe(refs[1].href);
  });

  it('retains applied files from failed or cancelled patches without admitting unapplied files', () => {
    const patch = tool('local_file_patch', { files: [
      { path: '/done.txt', status: 'applied' },
      { path: '/skipped.txt', status: 'not_applied' },
    ] });
    for (const status of ['error', 'cancelled'] as const) {
      const partial = { ...patch, status };
      expect(turnFileReferences([partial]).map(ref => ref.path)).toEqual(['/done.txt']);
      expect(turnFileReferences([{ ...partial, pending: true }])).toEqual([]);
      expect(turnFileReferences([{ ...partial, id: 'foreign' }])).toEqual([]);
    }
    expect(turnFileReferences([{ ...patch, name: 'local_file_write', status: 'error' }])).toEqual([]);
  });
});
