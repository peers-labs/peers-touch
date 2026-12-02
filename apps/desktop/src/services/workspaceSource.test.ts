import { describe, expect, it } from 'vitest';
import { workspaceDiffLines, verifyWorkspaceDiffSelection } from './workspaceSource';

const diff = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -12,3 +20,3 @@\n keep\n-old\n+new\n tail\n';

describe('captured diff coordinates', () => {
  it('keeps actual old/new coordinates and never numbers headers', () => {
    expect(workspaceDiffLines(diff)).toEqual([
      { text: 'diff --git a/a.txt b/a.txt' }, { text: '--- a/a.txt' }, { text: '+++ b/a.txt' },
      { text: '@@ -12,3 +20,3 @@' }, { text: ' keep', oldLine: 12, newLine: 20 },
      { text: '-old', oldLine: 13 }, { text: '+new', newLine: 21 },
      { text: ' tail', oldLine: 14, newLine: 22 }, { text: '' },
    ]);
  });
  it('supports creation/deletion and omitted one-line hunk counts', () => {
    expect(workspaceDiffLines('@@ -0,0 +1 @@\n+new\n')[1]).toEqual({ text: '+new', newLine: 1 });
    expect(workspaceDiffLines('@@ -8 +0,0 @@\n-old\n')[1]).toEqual({ text: '-old', oldLine: 8 });
    expect(workspaceDiffLines('@@ -8 +9 @@\n-old\n+new\n\\ No newline at end of file')[3])
      .toEqual({ text: '\\ No newline at end of file' });
  });
  it('checks selected diff rows against the captured side and refuses stale worktree bytes', () => {
    const before = Array(11).fill('other').concat(['keep', 'old', 'tail']).join('\n');
    const after = Array(19).fill('other').concat(['keep', 'new', 'tail']).join('\n');
    expect(() => verifyWorkspaceDiffSelection(diff, before, 'base', { startLine: 13, endLine: 13 })).not.toThrow();
    expect(() => verifyWorkspaceDiffSelection(diff, after, 'worktree', { startLine: 21, endLine: 21 })).not.toThrow();
    expect(() => verifyWorkspaceDiffSelection(diff, after.replace('new', 'changed'), 'worktree',
      { startLine: 21, endLine: 21 })).toThrow('workspaceChanged');
    expect(() => verifyWorkspaceDiffSelection(diff, after, 'base', { startLine: 13, endLine: 13 })).toThrow();
    expect(() => verifyWorkspaceDiffSelection(diff, after, 'worktree', { startLine: 1, endLine: 1 })).toThrow();
  });
});
