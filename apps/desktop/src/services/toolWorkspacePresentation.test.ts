import { describe, expect, it } from 'vitest';
import { isWorkspaceSearch, readWorkspaceToolPresentation, workspaceRelativeToolPath, workspaceToolSummary } from './toolWorkspacePresentation';

describe('original workspace tool presentations', () => {
  it('retains exact read content, empty files, truncation and missing-file probes', () => {
    const tool = { id: 'read-1', name: 'local_file_read', args: '{"path":"a.txt"}' };
    const content = '\uFEFFfirst\r\n第二行\r\n';
    expect(readWorkspaceToolPresentation({ ...tool, result: JSON.stringify({
      callId: tool.id, toolName: tool.name, output: { path: '/work/a.txt', content, truncated: true, bytesRead: 30 },
    }) })).toEqual({ kind: 'read', path: '/work/a.txt', content, missing: false, error: '', truncated: true, bytesRead: 30 });
    expect(readWorkspaceToolPresentation({ ...tool, result: '{"path":"/work/a.txt","content":"","bytesRead":0,"truncated":false}' })?.kind).toBe('read');
    expect(readWorkspaceToolPresentation({ ...tool, result: '{"path":"/work/a.txt","exists":false,"error":"file not found"}' })).toMatchObject({
      missing: true, error: 'file not found',
    });
  });
  it('never turns unknown or foreign receipts into successful read results', () => {
    for (const result of ['null', '{"output":[]}', '{"path":"a"}', '{"callId":"other","path":"a","content":"","bytesRead":0,"truncated":false}']) {
      expect(readWorkspaceToolPresentation({ id: 'one', name: 'local_file_read', result })).toBeUndefined();
    }
  });
  it('uses actual returned directory entries and preserves their order', () => {
    const entries = [{ name: 'nested', path: '/work/nested', kind: 'directory', size: 4096 },
      { name: 'a.txt', path: '/work/a.txt', kind: 'file', size: 0 }];
    const tool = { id: 'list', name: 'local_workspace_list', result: JSON.stringify({ path: '/work', entries }) };
    expect(readWorkspaceToolPresentation(tool)).toEqual({ kind: 'list', path: '/work', entries });
    expect(readWorkspaceToolPresentation({ ...tool, result: JSON.stringify({ path: '/work', entries: [null] }) })).toBeUndefined();
  });
  it('identifies only actual find/grep/rg executions and keeps the full command summary', () => {
    const tool = { id: 'search', name: 'local_shell_exec', args: '{"command":"/usr/bin/rg","args":["-n","a b","src"]}' };
    expect(isWorkspaceSearch(tool)).toBe(true);
    expect(workspaceToolSummary(tool)).toBe('/usr/bin/rg -n a b src');
    expect(isWorkspaceSearch({ ...tool, args: '{"command":"sh","args":["-c","rg a"]}' })).toBe(false);
    expect(isWorkspaceSearch({ ...tool, name: 'mcp_rg' })).toBe(false);
  });
  it('cannot treat a prefix sibling, relative argument or traversal as workspace authority', () => {
    expect(workspaceRelativeToolPath('/work', '/work/a.txt')).toBe('a.txt');
    expect(workspaceRelativeToolPath('C:\\work', 'C:\\work\\a.txt')).toBe('a.txt');
    for (const path of ['/workspace/a', 'a.txt', '/work/../other', '/work/./a', '/work/a\0']) {
      expect(() => workspaceRelativeToolPath('/work', path)).toThrow();
    }
  });
  it('resolves only the original native current-root resource projection', () => {
    const root = 'wks-' + 'a'.repeat(64);
    expect(workspaceRelativeToolPath('/work', root + '/a.txt', root)).toBe('a.txt');
    expect(workspaceRelativeToolPath('/work', root, root)).toBe('');
    for (const path of [root + '/../../other', root + '/./a', root + '-foreign/a',
      'wks-' + 'b'.repeat(64) + '/a']) {
      expect(() => workspaceRelativeToolPath('/work', path, root)).toThrow();
    }
    expect(() => workspaceRelativeToolPath('/work', root + '/a.txt')).toThrow();
  });
});
