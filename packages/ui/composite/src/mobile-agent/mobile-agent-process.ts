import type { MobileAgentProcessRecord } from './mobile-agent.types';

export const mobileAgentProcessStatus = {
  running: '进行中', waiting: '等待处理', complete: '已完成', failed: '失败', stopped: '已停止',
};
export function mobileAgentProcessDuration(durationMs: number) {
  return durationMs < 1000 ? `${durationMs} ms` : `${Number((durationMs / 1000).toFixed(1))} 秒`;
}
/** Resolve within the selected original turn, including only owner-recorded children. */
export function mobileAgentProcessPath(records: readonly MobileAgentProcessRecord[], id: string): MobileAgentProcessRecord[] {
  for (const entry of records) {
    if (entry.id === id) return [entry];
    if (entry.kind === 'tool' && entry.children) {
      const childPath = mobileAgentProcessPath(entry.children, id);
      if (childPath.length) return [entry, ...childPath];
    }
  }
  return [];
}
export function mobileAgentProcessSummary(records: readonly MobileAgentProcessRecord[]) {
  const counts = { shell: 0, 'file-read': 0, 'file-write': 0, browser: 0, terminal: 0, tool: 0 };
  const visit = (entries: readonly MobileAgentProcessRecord[]) => entries.forEach(entry => {
    if (entry.kind !== 'note') counts[entry.kind]++;
    if (entry.kind === 'tool' && entry.children) visit(entry.children);
  });
  visit(records);
  return [
    counts.shell && `${counts.shell} 次命令`,
    counts['file-read'] && `${counts['file-read']} 次读取`,
    counts['file-write'] && `${counts['file-write']} 次写入`,
    counts.browser && `${counts.browser} 次网页操作`,
    counts.terminal && `${counts.terminal} 次终端操作`,
    counts.tool && `${counts.tool} 次工具调用`,
  ].filter(Boolean).join(' · ') || `${records.length} 条记录`;
}

/** One ordered projection for both the conversation and full-turn export. */
export function mobileAgentProcessMarkdown(records: readonly MobileAgentProcessRecord[], level = 3): string {
  const fence = (text: string, language = 'text') => {
    const runs = text.match(/`+/g) ?? [];
    const marker = '`'.repeat(Math.max(3, ...runs.map(run => run.length + 1)));
    return `${marker}${language}\n${text}\n${marker}`;
  };
  return records.map((entry, index) => {
    const meta = [mobileAgentProcessStatus[entry.status],
      entry.durationMs !== undefined && mobileAgentProcessDuration(entry.durationMs), entry.batchLabel]
      .filter(Boolean).join(' · ');
    const parts = [`${'#'.repeat(level)} ${index + 1}. ${entry.title}\n\n${meta}`];
    switch (entry.kind) {
      case 'note': parts.push(entry.text); break;
      case 'shell':
        if (entry.cwd) parts.push(`工作目录：${entry.cwd}`);
        parts.push(fence(entry.command, 'sh'));
        if (entry.exitCode !== undefined) parts.push(`退出码：${entry.exitCode}`);
        parts.push(entry.lines.length ? fence(entry.lines.map(line => `[${line.stream}] ${line.text}`).join('\n'))
          : entry.status === 'running' ? '尚无输出。' : '未提供输出。');
        break;
      case 'file-read':
        parts.push(`文件：${entry.path}`, entry.content !== undefined ? fence(entry.content, entry.language) : '未提供文件快照。');
        break;
      case 'file-write':
        parts.push(`文件：${entry.path}`);
        if (entry.diffStats) parts.push(`+${entry.diffStats.added} / −${entry.diffStats.deleted}`);
        if (entry.unifiedDiff !== undefined) parts.push(`原文件差异\n\n${fence(entry.unifiedDiff, 'diff')}`);
        if (entry.before !== undefined) parts.push(`修改前\n\n${fence(entry.before)}`);
        if (entry.after !== undefined) parts.push(`修改后\n\n${fence(entry.after)}`);
        if (entry.unifiedDiff === undefined && entry.before === undefined && entry.after === undefined) parts.push('未提供文件差异。');
        break;
      case 'browser':
        parts.push(`浏览器会话：${entry.sessionId}`);
        if (entry.url) parts.push(`页面：${entry.url}`);
        if (entry.pageTitle) parts.push(entry.pageTitle);
        if (entry.text !== undefined) parts.push(`已记录的页面快照\n\n${fence(entry.text)}`);
        else parts.push('未提供页面快照。');
        break;
      case 'terminal':
        parts.push(`终端会话：${entry.sessionId}`);
        if (entry.exitCode !== undefined) parts.push(`退出码：${entry.exitCode}`);
        parts.push(entry.text !== undefined ? fence(entry.text) : '未提供终端输出。');
        break;
      case 'tool':
        parts.push(`工具：${entry.name}`);
        if (entry.arguments !== undefined) parts.push(`参数\n\n${fence(entry.arguments, 'json')}`);
        parts.push(entry.result !== undefined ? `结果\n\n${fence(entry.result)}`
          : entry.status === 'running' || entry.status === 'waiting' ? '尚无结果。' : '未提供结果。');
        if (entry.children?.length) parts.push(mobileAgentProcessMarkdown(entry.children, level + 1));
        break;
    }
    if (entry.truncation) parts.push(entry.truncation);
    if (entry.reason) parts.push(entry.reason);
    return parts.join('\n\n');
  }).join('\n\n');
}
