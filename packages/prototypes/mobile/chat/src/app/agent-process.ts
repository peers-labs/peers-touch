import type { MobileAgentProcessRecord, MobileAgentTurn } from '@peers-touch/ui-composite';
import { prototypeAgentId } from './agent-identity';

/** Fixture records only. Native events must be projected by their original owner. */
export function sampleProcessNote(title: string, text = title, status: MobileAgentProcessRecord['status'] = 'complete'): MobileAgentProcessRecord {
  return { id: prototypeAgentId('process'), kind: 'note', title, text, status };
}
export function settleSampleProcess(records: MobileAgentProcessRecord[], status: 'complete' | 'stopped' | 'failed') {
  return records.map(entry => entry.status === 'waiting' || entry.status === 'running' ? { ...entry, status } : entry);
}
export function sampleResearchProcess(turnId: string, phase: MobileAgentTurn['phase'], before: string, after: string): MobileAgentProcessRecord[] {
  let sequence = 0;
  const id = () => `${turnId}-process-${++sequence}`;
  const command = (title: string, cmd: string, output: string, durationMs: number, exitCode = 0): MobileAgentProcessRecord => ({
    id: id(), kind: 'shell', title, command: cmd, cwd: '/workspace/peers-touch',
    status: exitCode ? 'failed' : 'complete', durationMs, exitCode,
    lines: output.split('\n').map((text, index) => ({ id: `${sequence}-line-${index}`,
      stream: exitCode ? 'stderr' : 'stdout', text })),
  });
  const read = (title: string, path: string, content: string): MobileAgentProcessRecord => ({
    id: id(), kind: 'file-read', title, path, content, language: 'markdown', status: 'complete', durationMs: 38,
  });
  const records: MobileAgentProcessRecord[] = [
    { id: id(), kind: 'note', title: '开始核对移动端与桌面端的工作线', status: 'complete',
      text: '我会先读现行合同与页面结构，再核对审批、队列和成果的衔接。' },
    command('查看当前分支与改动范围', 'git status --short && git branch --show-current',
      'feat/peers-agent\n M docs/architecture/platform/client/mobile/agent-capability-design.md', 124),
    command('定位 Agent 对话与工具记录', 'rg --files packages/ui/composite/src/mobile-agent packages/prototypes/shared/ui-system/agent/conversation',
      'packages/ui/composite/src/mobile-agent/MobileAgentSurface.tsx\npackages/prototypes/shared/ui-system/agent/conversation/TurnTimeline.tsx\npackages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx', 86),
    read('阅读 Mobile Agent 合同', 'docs/architecture/platform/client/mobile/agent-capability-design.md',
      '# Mobile Agent\n\n手机延续原 Conversation、TaskRun 与 Turn。\n自然输入按当前话题 FIFO 排队。\n停止本轮后接续首条；停止全部后保留并暂停队列。\n审批、成果与工具执行沿用原 Owner。'),
    read('阅读桌面端工具调用展示', 'packages/prototypes/shared/ui-system/agent/conversation/ToolCallView.tsx',
      '// ToolCallView composes public Collapsible, TerminalSurface and CodeDiff.\n// Tool records retain command, cwd, exit code, output lines and file snapshots.'),
    command('核对输入与停止入口', 'rg -n "stop|send|queue" packages/ui/composite/src/mobile-agent/MobileAgentSurface.tsx',
      'stop choice captures topic and turn identity\nsend captures request and materials\nqueued requests retain FIFO order', 102),
    { id: id(), kind: 'tool', name: 'ask_user', title: '确认摘要的目标读者',
      status: phase === 'clarification' ? 'waiting' : 'complete',
      arguments: JSON.stringify({ question: '这份摘要主要给谁看？', options: ['产品与设计同事', '技术团队'] }, null, 2),
      ...(phase !== 'clarification' ? { result: '产品与设计同事；保留技术边界，避免把样例当成生产能力。' } : {}) },
  ];
  if (phase === 'clarification') return records;
  records.push(
    { id: id(), kind: 'note', title: '核对恢复路径与输出内容', status: 'complete',
      text: '需要分别验证等待、停止与恢复；文件必须绑定确切版本，正文中的路径不能自动成为成果。' },
    command('检查受影响的 TypeScript 类型', 'pnpm --filter @peers-touch/ui-composite --filter @peers-touch/prototype-mobile-chat run check',
      '> @peers-touch/ui-composite check\n> tsc --noEmit\n> @peers-touch/prototype-mobile-chat check\n> tsc --noEmit', 2360),
    command('运行第一轮交互回归', 'pnpm --dir packages/prototypes/mobile/chat exec vitest run src/app/agent-stop.test.ts',
      'FAIL: stop acknowledgement must preserve the original turn\nExpected retained output; received an empty output snapshot\nExit code: 1', 1850, 1),
    read('核对停止回执与队列规则', 'docs/architecture/platform/client/mobile/agent-capability-design.md',
      '匹配 commandId、topicId、turnId、actorId 与 generation 后才能结算。\n迟到回执不能影响下一轮。\n停止确认期间不允许插队；原输出、材料与草稿保留。'),
    command('核对回归覆盖与既有输出', 'rg -n "ack|readback|output|draft" packages/prototypes/mobile/chat/src/app/agent-stop.test.ts',
      'current-stop preserves output and draft\nall-stop retains and pauses the queue\nstale acknowledgement cannot settle another turn', 94),
    command('重试停止与队列回归', 'pnpm --dir packages/prototypes/mobile/chat exec vitest run src/app/agent-stop.test.ts src/app/agent-queue.test.ts',
      '✓ current-stop continues FIFO\n✓ all-stop pauses retained requests\n✓ duplicate acknowledgement is ignored\nTest Files passed\nTests passed', 2140),
    command('验证已提交材料与回答操作', 'pnpm --dir packages/prototypes/mobile/chat exec vitest run src/app/agent-message-actions.test.ts src/app/agent-management.test.ts',
      '✓ submitted material snapshot is preserved\n✓ answer copy excludes process output\n✓ rejected change keeps the original object\nTest Files passed', 1940),
    command('构建 Mobile Web 原型', 'pnpm --filter @peers-touch/prototype-mobile-chat run build',
      'vite building for production...\ntransforming modules...\nrendering chunks...\n✓ build completed', 7380),
    { ...command('检查长输出与窄屏恢复', 'node tooling/scripts/ui-system/evaluate-specimens.mjs --suite tooling/scripts/ui-system/suites/north-star.suite.json',
      Array.from({ length: 45 }, (_, index) => `check ${index + 1}: ${['reading position retained', 'draft retained', 'tool output bounded'][index % 3]}`).join('\n'), 3240),
      truncation: '这里只保留前 45 行输出；其余输出未提供。' },
    { id: id(), kind: 'tool', name: 'request_approval', title: '请求允许写入调研摘要',
      status: phase === 'complete' ? 'complete' : 'waiting',
      arguments: JSON.stringify({ action: 'write_file', path: '移动端 Agent 调研摘要.md', version: 1 }, null, 2),
      ...(phase === 'complete' ? { result: '用户允许本次文件写入。' } : {}) },
  );
  if (phase === 'complete') records.push(
    { id: id(), kind: 'file-write', title: '创建调研摘要 · 第 1 版', status: 'complete', durationMs: 152,
      path: '移动端 Agent 调研摘要.md', before: '', after: before },
    { id: id(), kind: 'note', title: '补充跨设备成果与权限边界', status: 'complete',
      text: '第一版已生成。再把手机读取文件的条件和原生待验证项补进交付摘要。' },
    { id: id(), kind: 'file-write', title: '更新调研摘要 · 第 2 版', status: 'complete', durationMs: 118,
      path: '移动端 Agent 调研摘要.md', before, after },
  );
  return records;
}
