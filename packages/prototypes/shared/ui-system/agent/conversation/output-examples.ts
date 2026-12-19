import type { ConversationMessage, OutputView, ToolCallView, TurnPartView } from './types';

export const OUTPUT_EXAMPLE_TITLE = '执行与产出表达示例';
const photo = 'https://copilot-cn.bytedance.net/api/ide/v1/text_to_image?prompt='
  + encodeURIComponent('Editorial product photography, a quiet modern workspace with a pine green notebook, warm ivory desk, a small glass of water and natural window light, realistic materials, clean composition, no text, no logos, high detail')
  + '&image_size=landscape_16_9';

/** Valid minimal PDF with byte offsets, rather than a renamed plain text file. */
function demoPdf() {
  const content = 'BT /F1 18 Tf 50 760 Td (Peers - Turn output demonstration) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let text = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(text.length); text += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = text.length;
  return text + `xref\n0 6\n0000000000 65535 f \n`
    + offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

function file(id: string, path: string, mime: string, presentation: OutputView['presentation'],
  body?: string, source?: string): OutputView {
  const name = path.split('/').pop()!;
  return { id, name, path, mime, presentation, body, sizeLabel: body === undefined ? '媒体示例' : `${new TextEncoder().encode(body).length} B`,
    resource: { resourceId: id, name, state: 'available', source } };
}

const report = `# 发布前检查

已整理执行过程、产出和下一步。

## 完成的内容

- 执行过程按先后顺序展开。
- 文件与媒体放在同一份成果集合。
- 不支持预览的类型仍可下载。

> [!NOTE]
> 本文是原型样例；没有执行真实模型或生产工具。
`;

const outputs: OutputView[] = [
  file('out-text', 'delivery/summary.txt', 'text/plain', 'text', '结论：正文先说结果，过程按需展开。\n待办：接入真实 Turn 事件，再接资源读取。'),
  file('out-markdown', 'delivery/docs/review.md', 'text/markdown', 'markdown', report),
  file('out-code', 'delivery/src/project-turn.ts', 'text/typescript', 'code', 'export const order = ["read", "explain", "edit", "answer"] as const;\n'),
  file('out-json', 'delivery/data/result.json', 'application/json', 'data', '{\n  "status": "demo",\n  "outputs": ["text", "file", "media"],\n  "productionVerified": false\n}\n'),
  file('out-csv', 'delivery/data/checks.csv', 'text/csv', 'data', 'category,state\ntext,demo\nfile,demo\nmedia,demo\n'),
  file('out-diagram', 'delivery/docs/flow.mmd', 'text/vnd.mermaid', 'diagram', 'flowchart LR\n  A["用户任务"] --> B["有序过程"]\n  B --> C["回答"]\n  C --> D["文件与媒体"]'),
  file('out-photo', 'delivery/media/workspace.png', 'image/png', 'image', undefined, photo),
  file('out-audio', 'delivery/media/tone.wav', 'audio/wav', 'audio', undefined,
    new URL('./output-tone.wav', import.meta.url).href),
  file('out-video', 'delivery/media/motion.webm', 'video/webm', 'video', undefined,
    new URL('./output-signal.webm', import.meta.url).href),
  { ...file('out-html', 'delivery/site/index.html', 'text/html', 'html',
    '<link rel="stylesheet" href="theme.css"><h1>Captured preview</h1><p>Original version with local CSS.</p>'),
    originalBundleId: 'html-v1' },
  file('out-pdf', 'delivery/docs/brief.pdf', 'application/pdf', 'download', demoPdf()),
  file('out-binary', 'delivery/archive/result.bin', 'application/octet-stream', 'download', 'PEERS-DEMO\u0000\u0001\u0002'),
];

const read: ToolCallView = { id: 'ex-read', kind: 'file-read', title: '读取 · main.tsx',
  path: 'apps/desktop/src/main.tsx', status: 'completed',
  readContent: "import { render } from 'react-dom';\n\nrender(<App />, document.getElementById('root'));\n",
  bytesRead: new TextEncoder().encode("import { render } from 'react-dom';\n\nrender(<App />, document.getElementById('root'));\n").length,
  readTruncated: true };
const search: ToolCallView = { id: 'ex-search', kind: 'web-fetch', title: '搜索 · 3 处产出入口',
  path: '源码内的产物引用与资源读取入口（示例）', status: 'completed' };
const edit: ToolCallView = { id: 'ex-edit', kind: 'file-write', title: '编辑 · project-turn.ts',
  path: 'delivery/src/project-turn.ts', status: 'completed', changeType: 'modified',
  diffBefore: 'export const order = ["tools", "answer"] as const;\n',
  diffAfter: 'export const order = ["read", "explain", "edit", "answer"] as const;\n' };
const shell: ToolCallView = { id: 'ex-shell', kind: 'shell', title: '运行 · 输出示例检查',
  command: 'demo-check --outputs', status: 'completed', exitCode: 0, durationMs: 1200,
  lines: [{ id: 'demo-stdout', stream: 'stdout', text: '示例检查回执。此命令没有在生产环境运行。' }] };
const delegation: ToolCallView = {
  id: 'ex-delegation', kind: 'delegation', title: '委派 · 核对产出入口', status: 'completed',
  delegationSummary: '子执行已读取入口并返回结论。',
  childExecution: { conversationId: 'ex-child-conversation', turnId: 'ex-child-turn',
    toolset: ['read_file'], iterations: 1, messages: [
      { id: 'ex-child-user', turnId: 'ex-child-turn', role: 'user', status: 'completed', timestamp: '示例',
        content: '核对 main.tsx 的启动入口。' },
      { id: 'ex-child-answer', turnId: 'ex-child-turn', role: 'assistant', status: 'completed', timestamp: '示例',
        content: '已核对入口：当前版本使用 createRoot，并调用 bootstrap。此处是绑定子执行的本地样例。',
        tools: [{ ...read, id: 'ex-child-read', readTruncated: false,
          readContent: "import { bootstrap } from './runtime';\nimport { createRoot } from 'react-dom/client';\n",
          bytesRead: new TextEncoder().encode("import { bootstrap } from './runtime';\nimport { createRoot } from 'react-dom/client';\n").length }] },
    ] },
};
const mcp: ToolCallView = {
  id: 'ex-mcp', kind: 'mcp', title: 'MCP · 读取交付资源', status: 'completed',
  resultText: '工具返回文本、嵌入资源与资源链接。资源预览和下载共用已有产出组件。',
  resources: outputs.filter(output => ['out-markdown', 'out-photo', 'out-audio'].includes(output.id))
    .map(output => ({ ...output, id: `mcp-${output.id}`,
      resource: { ...output.resource, resourceId: `mcp-${output.id}` } })),
};

const final = `已整理好这一轮的交付内容，**可以先读结论，再查看具体文件**。

### 做了什么

1. 阅读现有入口，在过程里保留每一步解释。
2. 将文件变化和最终回答关联；点击底部文件行可查看差异。
3. 整理文本、代码、目录、图片、音频、视频与可下载文件。

### 产出一览

| 内容 | 表达 | 用户动作 |
| --- | --- | --- |
| 说明与代码 | 正文 / 代码预览 | 阅读、复制、下载 |
| 图片、音频、视频 | 文件预览 | 放大、播放、下载 |
| PDF、未知二进制 | 文件入口 | 下载后查看 |

示例配置使用 \`result.presentation\`。进度可写作 $p = n / N$，数据和文件各自保留来源。[^demo]

> [!NOTE]
> 这是交互样例，执行回执为模拟。音视频文件可实际播放。

### 下一步

- 先接真实有序事件与已有 diff 字段。
- 再接工具结果内容类型和资源读取。
- 最后验证模型读取、重新连接和跨设备使用。

[^demo]: 本轮目录只包含相关产出，不代表整个工作区。`;

const parts: TurnPartView[] = [
  { id: 'permission-context-example', kind: 'tool', tool: {
    id: 'permission-context-call', kind: 'mcp', title: '原始工具 · 待批准', status: 'approval_required',
    approvalId: 'original-permission', decisionRevision: '9007199254740993',
    approvalContext: '该命令将读取已授权目录并上传摘要。请核对目标后批准；跳过会保留已有结果并继续回答。',
    expiresAtLabel: '2026-12-05 12:00', resultText: '{"resource_ref":"original-workspace"}',
  } },
  { id: 'native-command-example', kind: 'native', title: 'CLI · 命令', status: '已完成',
    detail: '原生命令的原始输出；此记录没有 Peers 工具调用。',
    outputs: [file('native-command-log', 'execution/command.txt', 'text/plain', 'text', 'Native output example\n')] },
  { id: 'native-files-example', kind: 'native', title: 'CLI · 文件变更', status: '已完成',
    detail: '文件终态归入本轮产出；这里保留原始变更记录，不重复列出文件。' },
  { id: 'native-pending-example', kind: 'native', title: 'CLI · 命令', status: '已完成', pending: true,
    detail: '执行结果与文件回收分别显示。重新获取只读取原事件明确报告的文件。',
    outputs: [file('native-retrieved-log', 'execution/capture.txt', 'text/plain', 'text', 'Original output recovered\n')] },
  { id: 'native-declined-example', kind: 'native', title: 'CLI · 命令', status: '未执行',
    detail: 'CLI 拒绝执行；不显示执行成功或失败回执。' },
  { id: 'native-failed-example', kind: 'native', title: 'CLI · 命令', status: '执行失败',
    detail: '命令已执行并返回非零退出码。已收到的原始输出仍然保留。' },
  { id: 'native-unknown-example', kind: 'native', title: 'CLI · 命令', status: '结果未确认',
    detail: '原生协议没有报告结果，不能推断已经完成。' },
  { id: 'ex-references', kind: 'references', entries: [
    { id: 'ex-ref-1', kind: 'attachment', label: 'README.md', state: 'included' },
    { id: 'ex-ref-2', kind: 'knowledge', label: '产出表达约定', state: 'included' },
  ] },
  { id: 'ex-thought', kind: 'thought', done: true, text: '先阅读，再定位产物来源；文件修改后回读，最后整理交付。此处为示例思考摘要。' },
  { id: 'ex-text-1', kind: 'text', phase: 'progress', text: '我先看看现有的目录和输出入口。' },
  { id: 'ex-part-read', kind: 'tool', tool: read },
  { id: 'ex-text-2', kind: 'text', phase: 'progress', text: '文件入口已经有了，接下来核对结果如何关联到回答。' },
  { id: 'ex-part-search', kind: 'tool', tool: search },
  { id: 'ex-text-3', kind: 'text', phase: 'progress', text: '这里需要保留顺序。改动范围只涉及示例投影，并保留修改前后的内容。' },
  { id: 'ex-part-edit', kind: 'tool', tool: edit },
  { id: 'ex-part-shell', kind: 'tool', tool: shell },
  { id: 'ex-part-delegation', kind: 'tool', tool: delegation },
  { id: 'ex-part-mcp', kind: 'tool', tool: mcp },
  { id: 'ex-final', kind: 'text', phase: 'answer', text: final },
];

export const OUTPUT_EXAMPLES: readonly ConversationMessage[] = [
  { id: 'ex-user', turnId: 'ex-turn', role: 'user', status: 'completed', timestamp: '示例',
    content: '整理这一轮的执行过程和产出，给我可以阅读、查看、播放和下载的结果。' },
  { id: 'ex-answer', turnId: 'ex-turn', role: 'assistant', status: 'completed', timestamp: '示例',
    model: '原型模拟', turnDurationMs: 426000, content: final, parts, outputs },
  { id: 'ex-user-recovery', turnId: 'ex-recovery', role: 'user', status: 'completed', timestamp: '示例',
    content: '文件正在加载或暂时失效时，保留回答，也保留重新获取的入口。' },
  { id: 'ex-recovery', turnId: 'ex-recovery', role: 'assistant', status: 'cancelled', timestamp: '示例',
    model: '原型模拟', content: '当前执行已停止。已有总结仍可阅读；资源加载与执行状态分别显示。',
    parts: [
      { id: 'recovery-thought', kind: 'thought', done: true, text: '示例已经保留输出；停止不会删除已有产出。' },
      { id: 'recovery-shell', kind: 'tool', tool: { id: 'ex-cancel', kind: 'shell', status: 'cancelled',
        title: '运行 · 文件上传已停止', command: 'demo-upload', lines: [
          { id: 'upload-partial', stream: 'stdout', text: '部分文件已上传。后续上传未执行。' },
        ] } },
      { id: 'recovery-answer', kind: 'text', phase: 'answer', text: '当前执行已停止。**已完成的总结仍可阅读**；下面两个文件可以分别重新获取。' },
    ],
    outputs: [
      { ...file('out-loading', 'delivery/docs/loading.txt', 'text/plain', 'text'),
        resource: { resourceId: 'out-loading', name: 'loading.txt', state: 'loading', failureReason: '文件仍在加载' },
        recoveryBody: '已重新获取加载中的示例文件。' },
      { ...file('out-unavailable', 'delivery/docs/expired.md', 'text/markdown', 'markdown'),
        resource: { resourceId: 'out-unavailable', name: 'expired.md', state: 'unavailable', failureReason: '示例访问链接已过期' },
        recoveryBody: '# 已重新获取\n\n原回答和文件名均被保留。' },
    ] },
  { id: 'ex-user-fail', turnId: 'ex-fail', role: 'user', status: 'completed', timestamp: '示例',
    content: '读取失败与等待用户选择，也要能在过程里直接找到原因和入口。' },
  { id: 'ex-fail', turnId: 'ex-fail', role: 'assistant', status: 'failed', timestamp: '示例',
    content: '读取失败。已有结果没有删除，重试需要明确的用户动作。',
    parts: [
      { id: 'failed-read', kind: 'tool', tool: { id: 'ex-denied', kind: 'file-read', status: 'failed',
        title: '读取 · archive.bin · 无访问权限', path: 'archive.bin', readMissing: true, errorType: 'ACCESS_DENIED',
        errorTitle: '此文件不在授权目录内',
        errorText: '此文件不在本次授权目录内。示例不会自动扩大授权范围。' } },
      { id: 'failed-text', kind: 'text', phase: 'answer', text: '文件读取失败。已有结果没有删除；选定目录后再决定是否重新执行。' },
    ],
    typedError: { errorType: 'DEMO_ACCESS_DENIED', text: '示例文件读取失败，原请求仍然保留。', resolutionLabel: '重新执行' } },
  { id: 'ex-user-media', turnId: 'ex-media', role: 'user', status: 'completed', timestamp: '示例',
    content: '当前模型不能读取图片时，保留资源并给我能继续的动作。' },
  { id: 'ex-media-answer', turnId: 'ex-media', role: 'assistant', status: 'failed', timestamp: '示例',
    content: '图片没有交给不支持视觉的模型。原资源仍可查看、下载；你可以选择视觉模型重新执行，或仅使用文本继续。',
    parts: [
      { id: 'media-tool', kind: 'tool', tool: { id: 'ex-media-denied', kind: 'mcp', title: 'MCP · 图片读取被拒绝',
        status: 'failed', errorType: 'TOOL_MEDIA_UNSUPPORTED', errorTitle: '当前模型无法读取图片',
        errorText: '当前模型不支持图片输入。图片与工具返回的文本仍然保留。',
        resultText: '文本摘要：交付文件已整理。',
        resources: mcp.resources?.filter(resource => resource.presentation === 'image')
          .map(resource => ({ ...resource, id: `denied-${resource.id}` })),
        resolutionLabel: '只使用文本继续', recoveryPrompt: '请只使用交付资源中的文本继续，不读取图片。' } },
      { id: 'media-answer', kind: 'text', phase: 'answer',
        text: '图片没有交给不支持视觉的模型。原资源仍可查看、下载；你可以选择视觉模型重新执行，或仅使用文本继续。' },
    ] },
  { id: 'ex-user-question', turnId: 'ex-question', role: 'user', status: 'completed', timestamp: '示例',
    content: '从两种交付格式里选择一种。' },
  { id: 'ex-question', turnId: 'ex-question', role: 'assistant', status: 'completed', timestamp: '示例',
    turnDurationMs: 487000,
    content: '请选定交付格式。',
    parts: [
      { id: 'question-text', kind: 'text', phase: 'progress', text: '两种格式都可以交付，请选择本次使用的格式。' },
      { id: 'question-tool', kind: 'tool', tool: { id: 'ex-ask', kind: 'clarification', status: 'approval_required',
        title: '选择 · 交付格式', clarification: { prompt: '本次使用哪种交付格式？', choices: ['Markdown 文件', '纯文本文件'] } } },
    ] },
];
