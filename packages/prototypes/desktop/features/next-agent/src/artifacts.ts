import { archiveCurrent, resultName, resultText, type Revision, type Task } from './state';

export type ArtifactFile = {
  path: string; content: string; before?: string; origin: 'agent' | 'human' | 'feedback' | 'import' | 'restore';
  turnId?: string; time: string; restoredFrom?: number;
};
export function artifactFiles(t: Task, revision?: Revision): ArtifactFile[] {
  return revision?.files ?? (!revision ? t.files : undefined) ?? [{
    path: resultName(t), content: revision?.text ?? resultText(t), origin: 'import', time: '',
  }];
}
export function fileProblem(path: string): string | undefined {
  return !path.trim() || path.startsWith('/') || path.includes('\\') || path.split('/').some(p => !p || p === '.' || p === '..')
    ? '填写工作空间内的相对文件名，不能包含空目录、.. 或绝对路径。' : undefined;
}
export function generatedFiles(t: Task, text: string): ArtifactFile[] {
  const old = artifactFiles(t), time = new Date().toISOString();
  const summary: ArtifactFile = { path: resultName(t), content: text,
    before: old.find(f => f.path === resultName(t))?.content, origin: t.revisionReference ? 'feedback' : 'agent', turnId: t.currentTurnId, time };
  if (t.kind !== 'code') return [summary, ...old.filter(f => f.path !== summary.path)];
  const path = 'login-return.ts';
  const content = `export function loginReturn() {\n  const target = readCurrentReturnTarget();\n  clearSavedReturnTarget();\n  return target ?? homeRoute;\n}\n`;
  const code = old.find(f => f.path === path);
  const tests = old.find(f => f.path === 'login-return.test.ts');
  return [summary, code ?? { path, content, before: 'export function loginReturn() {\n  return restoreSavedRoute();\n}\n',
    origin: 'agent', turnId: t.currentTurnId, time },
    tests ?? { path: 'login-return.test.ts', content: `// 模拟测试清单，未执行真实测试\n// 登录返回、无返回目标${t.codeScope === 'return-refresh' ? '、刷新恢复' : ''}\n`,
      origin: 'agent', turnId: t.currentTurnId, time },
    ...old.filter(f => ![summary.path, path, 'login-return.test.ts'].includes(f.path))];
}
export function commitFiles(t: Task, files: ArtifactFile[], note: string): Task {
  const text = files.find(f => f.path === resultName(t))?.content ?? resultText(t);
  return { ...t, versions: archiveCurrent(t), version: t.version + 1, files: structuredClone(files),
    resultText: text, baseText: text, resultEdit: undefined, editBase: undefined, editOriginal: undefined, editPath: undefined,
    editing: false, viewedVersion: undefined, checkedVersion: undefined, acceptedVersion: undefined, humanConfirmed: false, checks: [],
    notes: [...t.notes, note] };
}
export function editFile(t: Task, content: string): Task {
  const path = t.editPath ?? resultName(t);
  return commitFiles(t, artifactFiles(t).map(f => f.path === path ? { ...f, content, before: f.content,
    origin: 'human', turnId: undefined, time: new Date().toISOString() } : f), `人工修订 ${path}，新建版本并保留旧稿。检查与采用需重新确认（模拟）。`);
}
export function restoreFiles(t: Task, version: number): Task {
  const revision = t.versions.find(v => v.version === version);
  if (!revision) return t;
  return commitFiles(t, artifactFiles(t, revision).map(f => ({ ...f, origin: 'restore', time: new Date().toISOString(), restoredFrom: version })),
    `恢复 v${version} 的成果副本，新建版本；保留全部会话和当前稿历史。没有回滚终端、工具、网络或真实磁盘操作（模拟）。`);
}
export function unifiedDiff(path: string, before: string, after: string): string {
  if (before === after) return '文件内容没有变化。';
  const a = before.split('\n'), b = after.split('\n');
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - end - 1] === b[b.length - end - 1]) end++;
  const left = a.slice(start, a.length - end), right = b.slice(start, b.length - end);
  return `--- a/${path}\n+++ b/${path}\n@@ -${start + 1},${left.length} +${start + 1},${right.length} @@\n`
    + [...left.map(s => `-${s}`), ...right.map(s => `+${s}`)].join('\n');
}
