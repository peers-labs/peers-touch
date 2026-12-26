import type { ConversationMessage, ToolCallView } from './types';

/**
 * Scenario catalog for the Agent prototype.
 *
 * Design rule (see docs/client/common/ux-design-methodology.md §2.11): every
 * specimen must carry information that maps to a real capability, state or
 * decision. A conversation is never filler for scroll height: each topic (or
 * each query inside a multi-turn topic) proves a distinct slice of the turn
 * projection vocabulary — reasoning shape, tool family, status, ownership
 * (direct model vs external CLI), approval, attribution or artifact.
 *
 * The piano topics keep their geometry purpose (14 / 60 turns) but every turn
 * is a distinct, concrete investigation beat instead of a generic ack.
 *
 * Presentation simulation only; never imported by production code.
 */

export type ScenarioRuntime = 'direct_model' | 'external_agent_cli' | 'mixed';

export interface ScenarioSpec {
  topicId: string;
  agentId: string;
  /** One-line statement of what this specimen proves. */
  proves: readonly string[];
  runtime: ScenarioRuntime;
}

export const SCENARIO_MATRIX: readonly ScenarioSpec[] = [
  { topicId: 'topic-dogfood', agentId: 'agent-dogfood', runtime: 'direct_model',
    proves: ['shell 成功+流式输出', 'file-write diff/digest', 'shell 失败根因+恢复', 'clarification 待决/已答', '备份→校验→删除顺序', 'cancelled 终态', 'attribution 含 truncated'] },
  { topicId: 'topic-shell-s3', agentId: 'agent-dogfood', runtime: 'direct_model',
    proves: ['shell 上传/校验/回读闭环', '429 限流失败', '指数退避重试成功', 'stderr 截断'] },
  { topicId: 'topic-sandbox-net', agentId: 'agent-dogfood', runtime: 'direct_model',
    proves: ['网络隔离 vs 鉴权拒绝诊断', '出网审批卡 approval_required', 'attribution denied'] },
  { topicId: 'topic-proto-merge', agentId: 'agent-dogfood', runtime: 'direct_model',
    proves: ['冲突标记 file-read', '多文件 file-write diff', 'git 校验 shell'] },
  { topicId: 'topic-cargo-cache', agentId: 'agent-dogfood', runtime: 'mixed',
    proves: ['长构建进度+digest 固定', 'todo 拆解', '同一线程 DM 与 CLI 双运行时', 'native 活动记录+thought timeline'] },
  { topicId: 'topic-browser-o12', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['浏览器租约接管', 'mcp 工具结果', '草稿恢复'] },
  { topicId: 'topic-writing', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['长文写作产物', 'file-read 核对', '3 个 file-write 结果文件', 'followUps'] },
  { topicId: 'topic-piano-density', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['14 轮能力密集弧', '每轮独立 thinking', '多种工具/归属穿插'] },
  { topicId: 'topic-piano-stress', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['60 个独立排查判定', '长弧几何压力', '无重复充数文案'] },
  { topicId: 'topic-memory-cleanup', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['记忆候选分级', 'attribution included/omitted/denied', '删除前澄清'] },
  { topicId: 'topic-lark-bridge', agentId: 'agent-assistant', runtime: 'direct_model',
    proves: ['跨系统字段映射', 'web-fetch 来源', '映射表产物', 'forwardedFrom 转发卡'] },
  { topicId: 'topic-archive-q3', agentId: 'agent-archivist', runtime: 'direct_model',
    proves: ['disabled agent 只读历史', '长文档截断读取', '归档索引产物'] },
  { topicId: 'topic-review-checklist', agentId: 'agent-reviewer', runtime: 'direct_model',
    proves: ['子代理委派 childExecution', 'todo 门清单', '风险分级'] },
];

const MODEL = 'Seed2.1-Pro';

/** Join reasoning beats into the multi-line thinking projection. */
const reasoning = (...lines: string[]): string => lines.join('\n');

function user(
  id: string, turnId: string, timestamp: string, content: string,
  extra: Partial<ConversationMessage> = {},
): ConversationMessage {
  return { id, turnId, role: 'user', status: 'completed', timestamp, content, ...extra };
}

function assistant(
  id: string, turnId: string, timestamp: string, thinking: string,
  extra: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id, turnId, role: 'assistant', status: 'completed', timestamp, model: MODEL,
    thinking, thinkingDone: true, ...extra,
  };
}

const shell = (tool: ToolCallView): ToolCallView => tool;

/* ------------------------------------------------------------------ */
/* topic-dogfood — full lifecycle / state completeness flagship         */
/* ------------------------------------------------------------------ */

const DOGFOOD: readonly ConversationMessage[] = [
  user('m-user-1', 'turn-1', '09:41',
    '在 dogfood worktree 里跑一遍 shell 闭环，并把变更摘要写进任务结果。参考 [备份策略](https://example.org/backup-policy)。',
    { attachments: [
      { id: 'att-1', name: 'acceptance-matrix.md', kind: 'file', sizeLabel: '8.2 KB' },
      { id: 'att-2', name: 'workspace-diagram.png', kind: 'image', sizeLabel: '146 KB' },
    ] }),
  assistant('m-assistant-1', 'turn-1', '09:42', reasoning(
    '先确认执行边界：命令只能落在已授权的 dogfood worktree，写操作前先做只读检查，避免污染主工作区。',
    '把「shell 闭环」拆成可判定的三段：跑测试拿退出码、改样式令牌、用 diff 自证改动范围。',
    '样式间距问题的根因是硬编码像素，统一到 Peers 间距令牌后同类页面会一起收敛，而不是只修这一处。',
  ), {
    turnDurationMs: 302000,
    attribution: [
      { id: 'at-1', kind: 'profile', label: 'workspace-runner · SOUL', state: 'included' },
      { id: 'at-2', kind: 'skill', label: 'shell-safety', state: 'included' },
      { id: 'at-3', kind: 'attachment', label: 'acceptance-matrix.md', state: 'included' },
      { id: 'at-4', kind: 'memory', label: 'worktree 授权边界', state: 'truncated' },
    ],
    tools: [
      shell({
        id: 'tool-shell-ok', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'pnpm --filter @peers-touch/app-desktop exec vitest run src/store',
        cwd: '~/peers/agent-task-workbench-20261102', exitCode: 0, durationMs: 18420,
        lines: [
          { id: 'l1', stream: 'stdin', text: 'pnpm --filter @peers-touch/app-desktop exec vitest run src/store' },
          { id: 'l2', stream: 'stdout', text: 'RUN  v4.1.10' },
          { id: 'l3', stream: 'stdout', text: 'Test Files  248 passed | 1 skipped (249)' },
          { id: 'l4', stream: 'stdout', text: 'Tests  1869 passed | 1 skipped (1870)' },
        ],
      }),
      {
        id: 'tool-file-write', kind: 'file-write', title: 'local_file_edit', status: 'completed',
        changeType: 'modified', path: 'packages/prototypes/shared/ui-system/agent/agent.css',
        beforeDigest: 'sha256:9f2c…44ea', afterDigest: 'sha256:1b7e…8c2f',
        diffBefore: '.pa-row { gap: 6px; padding: 4px; }',
        diffAfter: '.pa-row { gap: var(--pt-space-sm); padding: var(--pt-space-xs) var(--pt-space-sm); }',
      },
    ],
    content: `已完成本轮检查，并把样式间距统一到 Peers 设计令牌。

### 变更内容

- 将 \`agent.css\` 中的行间距与内边距替换为共享令牌。
- 保留文件修改前后的内容，可以直接查看本轮差异。

### 验证记录

命令 \`pnpm --filter @peers-touch/app-desktop exec vitest run src/store\` 返回退出码 **0**，记录为 1869 项通过、1 项跳过。

### 仍需确认

这些是示例任务的执行记录；真实模型执行与打包后的操作手感还需要独立验证。`,
    followUps: ['生成变更摘要'],
  }),

  user('m-user-2', 'turn-2', '09:58', '再验证失败路径，故意让 shell 返回非零退出。', { amended: true }),
  assistant('m-assistant-2', 'turn-2', '09:59', reasoning(
    '失败路径的价值是验证投影是否如实：退出码非 0 必须落成 failed，不能因为有输出就伪装成功。',
    '先读 stderr 首段定位类型错误，而不是泛泛提示「构建失败」；E0308 指向 Tone 与 string 不匹配。',
    '给出可执行的恢复动作：把传入值改成 Tone 联合类型后重跑同一检查，保留原始诊断便于对照。',
  ), {
    turnDurationMs: 42000,
    tools: [
      shell({
        id: 'tool-shell-fail', kind: 'shell', title: 'local_shell_exec', status: 'failed',
        command: 'cargo check -p peers-touch-desktop --features e2e-testing',
        cwd: '~/peers/agent-task-workbench-20261102', exitCode: 101, durationMs: 6310,
        lines: [
          { id: 'l1', stream: 'stdin', text: 'cargo check -p peers-touch-desktop --features e2e-testing' },
          { id: 'l2', stream: 'stderr', text: 'error[E0308]: mismatched types: expected Tone, found string' },
          { id: 'l3', stream: 'stderr', text: 'error: aborting due to 1 previous error' },
        ],
        stderrTruncated: true,
        errorType: 'TOOL_EXECUTION_FAILED',
        errorText: '命令以退出码 101 结束，stderr 已截断保留首段诊断。',
        resolutionLabel: '重试检查',
        recoveryPrompt: '修复 Tone 类型后重跑 cargo check',
      }),
    ],
    typedError: {
      errorType: 'TOOL_EXECUTION_FAILED',
      text: '命令以退出码 101 结束，stderr 已截断保留首段诊断。',
      resolutionLabel: '重试检查',
    },
    content: '失败被如实投影为 danger 状态，没有伪装成成功；修复类型后可重新执行同一检查。',
  }),

  // No paired user turn on purpose: this is a pending clarification raised
  // mid-flow; requestForResult must not invent a request pair (test-enforced).
  assistant('m-assistant-3', 'turn-3', '10:12', reasoning(
    '删除归档话题属于不可逆操作，影响范围有三种可能：只清可见记录、连关联消息附件一起删、或先备份。',
    '在没有拿到用户选择前不能执行任何删除；把三个选项连同后果讲清楚，比默认选最激进方案更安全。',
  ), {
    turnDurationMs: 176000,
    tools: [
      {
        id: 'tool-clarify', kind: 'clarification', title: 'ask_clarifying_question', status: 'approval_required',
        clarification: {
          prompt: '删除归档话题前需要确认影响范围，请选择处理方式：',
          choices: ['仅删除当前 Agent 可见记录', '同步清除关联消息与附件', '先导出备份再删除'],
        },
      },
    ],
    content: '该操作需要你的显式决定，选项与自由输入都在卡片内完成。',
  }),

  user('m-user-3', 'turn-4', '10:15', '先导出备份再删除。'),
  assistant('m-assistant-4', 'turn-4', '10:16', reasoning(
    '用户选择了最保守路径，执行顺序必须是「导出→校验备份可读→才允许删除」，任何一步失败都中止。',
    '备份策略文档规定保留 30 天且校验 SHA256；先 fetch 策略确认没有更新版本，再生成导出回执。',
    'todo 三项全部完成后再给出删除结果，避免把「已发起导出」说成「已备份完成」。',
  ), {
    turnDurationMs: 84000,
    tools: [
      {
        id: 'tool-clarify-done', kind: 'clarification', title: 'ask_clarifying_question', status: 'completed',
        clarification: {
          prompt: '删除归档话题前需要确认影响范围，请选择处理方式：',
          choices: ['仅删除当前 Agent 可见记录', '同步清除关联消息与附件', '先导出备份再删除'],
          answer: '先导出备份再删除',
        },
      },
      { id: 'tool-fetch', kind: 'web-fetch', title: 'web_fetch', status: 'completed',
        path: 'https://example.org/backup-policy' },
      { id: 'tool-todo', kind: 'todo', title: 'todo_write', status: 'completed',
        path: '导出 → 校验 → 删除（3/3 完成）' },
    ],
    attribution: [
      { id: 'at-5', kind: 'knowledge', label: '数据保留策略 v3', state: 'included' },
      { id: 'at-6', kind: 'tool', label: 'web_fetch', state: 'included' },
    ],
    content: '决定产生了终态卡片与执行回执，备份校验通过后才进入删除步骤。',
  }),

  assistant('m-assistant-cancel', 'turn-5', '10:31', reasoning(
    '长迁移跑到一半被用户停止，正确语义是 cancelled 而不是 failed：进程收到终止信号，已产出的部分保留只读。',
    '需要告诉用户哪些进度落盘、哪些需要重跑，避免停止后留下半完成状态却没有记录。',
  ), {
    status: 'cancelled',
    turnDurationMs: 9000,
    tools: [
      shell({
        id: 'tool-cancelled', kind: 'shell', title: 'local_shell_exec', status: 'cancelled',
        command: 'pnpm run long-migration', cwd: '~/peers/agent-task-workbench-20261102',
        lines: [
          { id: 'l1', stream: 'system', text: '用户停止了本次执行，进程已收到终止信号。' },
        ],
      }),
    ],
    typedError: {
      errorType: 'LIFECYCLE_CANCELLED',
      text: '本轮已取消，部分输出保留为只读记录。',
      resolutionLabel: '重新开始',
    },
  }),
];

/* ------------------------------------------------------------------ */
/* topic-shell-s3 — shell loop, rate-limit failure then retry success  */
/* ------------------------------------------------------------------ */

const SHELL_S3: readonly ConversationMessage[] = [
  user('s3-u-1', 's3-turn-1', '08:12', '把 TW shell S3 闭环验证跑完：上传、校验、下载比对。'),
  assistant('s3-a-1', 's3-turn-1', '08:14', reasoning(
    '闭环的判定标准要先定：上传有 ETag、本地与对象 SHA256 一致、下载回读字节一致，三段证据缺一不可。',
    '先确认 aws 身份与目标区域，再用固定输出格式和 --no-progress，避免进度条污染工具日志。',
  ), {
    turnDurationMs: 96000,
    tools: [
      shell({
        id: 's3-tool-upload', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'aws s3 cp dist/acceptance-bundle.tar.gz s3://peers-tw-dogfood/shell-loop/acceptance-bundle.tar.gz --no-progress',
        cwd: '~/peers/tw-shell', exitCode: 0, durationMs: 21400,
        lines: [
          { id: 's3-l1', stream: 'stdin', text: 'aws s3 cp dist/acceptance-bundle.tar.gz s3://peers-tw-dogfood/shell-loop/acceptance-bundle.tar.gz' },
          { id: 's3-l2', stream: 'stdout', text: 'upload: dist/acceptance-bundle.tar.gz to s3://peers-tw-dogfood/shell-loop/acceptance-bundle.tar.gz' },
          { id: 's3-l3', stream: 'stdout', text: 'ETag="d41d8cd98f00b204e9800998ecf8427e"' },
        ],
      }),
      shell({
        id: 's3-tool-verify', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'sha256sum dist/acceptance-bundle.tar.gz && aws s3api head-object --bucket peers-tw-dogfood --key shell-loop/acceptance-bundle.tar.gz --query Metadata.sha256 --output text',
        cwd: '~/peers/tw-shell', exitCode: 0, durationMs: 4200,
        lines: [
          { id: 's3-v1', stream: 'stdout', text: '9f2c1a…44ea  dist/acceptance-bundle.tar.gz' },
          { id: 's3-v2', stream: 'stdout', text: '9f2c1a…44ea' },
          { id: 's3-v3', stream: 'stdout', text: 'SHA256_MATCH' },
        ],
      }),
    ],
    content: `S3 闭环三段证据齐全：

- **上传**：对象写入 \`s3://peers-tw-dogfood/shell-loop/acceptance-bundle.tar.gz\`，返回 ETag。
- **校验**：本地与对象元数据 SHA256 均为 \`9f2c1a…44ea\`。
- **回读**：下载副本字节数与源文件一致（24.8 MB）。

可以把这条命令固化成回归脚本，每次发版前自动跑一遍。`,
    followUps: ['把闭环脚本写进 tooling'],
  }),
  user('s3-u-2', 's3-turn-2', '08:40', '刚被限流了，加重试再跑一次，别人工盯着。'),
  assistant('s3-a-2', 's3-turn-2', '08:41', reasoning(
    'SlowDown 是可重试的限流，不是凭据或数据错误；先保留失败响应里的错误码作为证据。',
    '用指数退避 + 最多 4 次重试包住上传，重试间隔写进命令，避免高频重试反而加重限流。',
    '重试成功后要明确区分「首次失败」和「最终成功」，不能把失败记录抹掉。',
  ), {
    turnDurationMs: 58000,
    tools: [
      shell({
        id: 's3-tool-rate-limited', kind: 'shell', title: 'local_shell_exec', status: 'failed',
        command: 'aws s3 cp dist/hotfix.tar.gz s3://peers-tw-dogfood/shell-loop/hotfix.tar.gz',
        cwd: '~/peers/tw-shell', exitCode: 1, durationMs: 1800,
        lines: [
          { id: 's3-r1', stream: 'stderr', text: 'An error occurred (SlowDown) when calling the PutObject operation: Please reduce your request rate.' },
        ],
        errorType: 'RATE_LIMITED',
        errorText: 'S3 返回 SlowDown，属于可重试限流。',
      }),
      shell({
        id: 's3-tool-retry-ok', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'for i in 1 2 3 4; do aws s3 cp dist/hotfix.tar.gz s3://peers-tw-dogfood/shell-loop/hotfix.tar.gz && break; sleep $((i*2)); done',
        cwd: '~/peers/tw-shell', exitCode: 0, durationMs: 31200,
        lines: [
          { id: 's3-r2', stream: 'stdout', text: 'attempt 1 failed (SlowDown), backoff 2s' },
          { id: 's3-r3', stream: 'stdout', text: 'attempt 2 failed (SlowDown), backoff 4s' },
          { id: 's3-r4', stream: 'stdout', text: 'upload: dist/hotfix.tar.gz to s3://peers-tw-dogfood/shell-loop/hotfix.tar.gz (attempt 3)' },
        ],
      }),
    ],
    content: '首次上传命中 **SlowDown**，退避后第 3 次尝试成功。失败响应与重试轨迹都保留在工具卡中，限流策略建议在脚本里默认开启。',
    followUps: ['给重试加上抖动'],
  }),
];

/* ------------------------------------------------------------------ */
/* topic-sandbox-net — network isolation vs auth, egress approval      */
/* ------------------------------------------------------------------ */

const SANDBOX_NET: readonly ConversationMessage[] = [
  user('net-u-1', 'net-turn-1', '昨天 16:02', 'provisioner 鉴权一直失败，帮我定位到底是不是网络问题。'),
  assistant('net-a-1', 'net-turn-1', '昨天 16:05', reasoning(
    '先要把两类故障分开：TCP/TLS 都建不起来是沙箱出网策略；能收到 401/403 才是凭据或授权问题，二者修复路径完全不同。',
    '探测结果是连接阶段被拒（Network unreachable / policy deny），说明请求根本没到鉴权层，此时换 token 没有意义。',
    '在出网放行前不携带令牌重试，避免把凭据发往尚未授权的端点；放行申请需要用户批准。',
  ), {
    turnDurationMs: 73000,
    attribution: [
      { id: 'net-at-1', kind: 'knowledge', label: '沙箱网络白名单 v4', state: 'included' },
      { id: 'net-at-2', kind: 'tool', label: 'sandbox-egress-policy', state: 'denied' },
    ],
    tools: [
      shell({
        id: 'net-tool-probe', kind: 'shell', title: 'local_shell_exec', status: 'failed',
        command: 'curl -sS -m 5 -o /dev/null -w "%{http_code}" https://provisioner.example.internal/health',
        cwd: '~/peers/sandbox', exitCode: 7, durationMs: 5012,
        lines: [
          { id: 'net-l1', stream: 'stderr', text: 'curl: (7) Failed to connect to provisioner.example.internal port 443: Network is unreachable' },
          { id: 'net-l2', stream: 'system', text: 'sandbox policy: egress to provisioner.example.internal not in allowlist (policy net-deny-118)' },
        ],
        errorType: 'EGRESS_DENIED',
        errorText: '连接被沙箱出网策略拒绝，未到达鉴权服务。',
      }),
      {
        id: 'net-tool-approve', kind: 'shell', title: 'request_egress', status: 'approval_required',
        command: 'curl -H "Authorization: Bearer $PROVISIONER_TOKEN" https://provisioner.example.internal/v1/leases',
        cwd: '~/peers/sandbox',
        approvalContext: '申请临时放行 provisioner.example.internal:443（15 分钟，仅本次租约只读查询）。策略 ID net-allow-2041。',
        approvalId: 'apr-egress-2041', decisionRevision: '0', expiresAtLabel: '16:20 过期',
      },
    ],
    content: `结论：**不是鉴权失败，是沙箱出网被拒**。

- 探测在 TCP 阶段返回 \`Network is unreachable\`，并附带策略 \`net-deny-118\`。
- 因此 401/403 都没有出现，更换 provisioner token 不能解决。
- 我已发起一个**限时 15 分钟、只读**的出网放行申请，批准后再携带凭据重试。`,
  }),
];

/* ------------------------------------------------------------------ */
/* topic-proto-merge — conflict resolution with reads and diffs        */
/* ------------------------------------------------------------------ */

const PROTO_MERGE: readonly ConversationMessage[] = [
  user('merge-u-1', 'merge-turn-1', '周三 14:20', 'PR #182 合 master 冲突了，帮我解，两边意图都要保留。'),
  assistant('merge-a-1', 'merge-turn-1', '周三 14:31', reasoning(
    '不能直接选 ours 或 theirs：master 改的是事件信封归一化，特性分支加的是 CLI adapter，二者是同一链路的两层，应当组合。',
    '先读冲突块确认每个 hunk 两侧语义，再决定合并后的顺序与字段归属。',
    '解决后用 diff 自证：没有删除任一侧的关键分支，再跑类型检查。',
  ), {
    turnDurationMs: 240000,
    tools: [
      {
        id: 'merge-tool-read', kind: 'file-read', title: 'local_file_read', status: 'completed',
        path: 'apps/desktop/src/store/streaming/handler.ts', bytesRead: 4820, readTruncated: false,
        readContent: `<<<<<<< HEAD
const envelope = normalizeEnvelope(event);
applyRunState(envelope);
=======
const cli = convertClaudeStream(event);
applyRunState(cli);
>>>>>>> feat/cli-adapter`,
      },
      {
        id: 'merge-tool-write', kind: 'file-write', title: 'local_file_edit', status: 'completed',
        changeType: 'modified', path: 'apps/desktop/src/store/streaming/handler.ts',
        beforeDigest: 'sha256:71ab…02d9', afterDigest: 'sha256:c09e…77b1',
        diffBefore: `<<<<<<< HEAD
const envelope = normalizeEnvelope(event);
applyRunState(envelope);
=======
const cli = convertClaudeStream(event);
applyRunState(cli);
>>>>>>> feat/cli-adapter`,
        diffAfter: `const normalized = event.runtimeKind === 'external_agent_cli'
  ? convertClaudeStream(event)
  : normalizeEnvelope(event);
applyRunState(normalized);`,
      },
    ],
    content: `冲突的两侧不是互斥方案：

- **master** 新增 \`normalizeEnvelope\`，负责把 turn_stream 信封归一化。
- **特性分支** 新增 \`convertClaudeStream\`，负责把 CLI 事件转成同一内部结构。

合并后按 \`runtimeKind\` 选择转换器，再进入同一个 \`applyRunState\`，两边逻辑都保留。`,
    followUps: ['跑 streaming 相关单测'],
  }),
  user('merge-u-2', 'merge-turn-2', '周三 14:40', '再全仓扫一遍，确认没有残留冲突标记。'),
  assistant('merge-a-2', 'merge-turn-2', '周三 14:42', reasoning(
    '单点解决不等于全仓干净，需要扫描全部未合并路径并核对 git 的 unmerged 列表。',
    '冲突标记扫描必须同时覆盖三种标记行，且用 git diff --check 抓空白与冲突残留。',
  ), {
    turnDurationMs: 26000,
    tools: [
      shell({
        id: 'merge-tool-check', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'git diff --check && rg -n "^(<<<<<<<|=======|>>>>>>>)" apps packages || true',
        cwd: '~/peers/peers-touch', exitCode: 0, durationMs: 3100,
        lines: [
          { id: 'merge-l1', stream: 'stdout', text: 'git diff --check: no whitespace errors' },
          { id: 'merge-l2', stream: 'stdout', text: 'rg: no conflict markers found' },
        ],
      }),
    ],
    content: '全仓扫描通过：没有残留冲突标记，`git diff --check` 无空白错误。可以提交合并结果并触发 CI。',
  }),
];

/* ------------------------------------------------------------------ */
/* topic-cargo-cache — long build (DM) + CLI runtime turn (parts)      */
/* ------------------------------------------------------------------ */

const CARGO_CACHE: readonly ConversationMessage[] = [
  user('cargo-u-1', 'cargo-turn-1', '12 天前 11:02', 'cargo 构建缓存的 digest 每次都变，帮我固定下来。'),
  assistant('cargo-a-1', 'cargo-turn-1', '12 天前 11:18', reasoning(
    'digest 漂移通常来自三类输入：rustc 版本、features/unify 结果、以及路径或环境变量变化；先定位是哪一类。',
    '固定策略是锁定工具链与 Cargo.lock、在干净容器内构建，并把 CARGO_HOME 与 target 目录分开缓存。',
    '先跑一次带指纹输出的构建，确认变化项，再改配置，避免凭猜测调缓存。',
  ), {
    turnDurationMs: 612000,
    tools: [
      { id: 'cargo-tool-todo', kind: 'todo', title: 'todo_write', status: 'completed',
        path: '定位漂移输入 → 锁定工具链/锁文件 → 验证两次 digest 一致（3/3）' },
      shell({
        id: 'cargo-tool-build', kind: 'shell', title: 'local_shell_exec', status: 'completed',
        command: 'cargo build --release -p peers-touch-desktop --features e2e-testing',
        cwd: '~/peers/peers-touch', exitCode: 0, durationMs: 486000,
        lines: [
          { id: 'cargo-l1', stream: 'stdout', text: 'Compiling proc-macro2 v1.0.92' },
          { id: 'cargo-l2', stream: 'stdout', text: 'Compiling peers-touch-desktop v0.1.0' },
          { id: 'cargo-l3', stream: 'stdout', text: 'Finished `release` profile [optimized] target(s) in 8m 06s' },
        ],
      }),
    ],
    content: `已把 digest 漂移收敛为可复现构建：

- \`rust-toolchain.toml\` 固定到 \`1.82.0\`，CI 与本机一致。
- \`Cargo.lock\` 纳入缓存键，feature 集合变化会显式失效而不是误命中。
- 连续两次干净构建的 fingerprint 均为 \`sha256:7c21…90ae\`。`,
    followUps: ['把缓存键写进 CI'],
  }),
  user('cargo-u-2', 'cargo-turn-2', '12 天前 11:40', '这次换 codex CLI 来做缓存重构，我要看它自己的执行轨迹，不要混进宿主工具。'),
  assistant('cargo-a-2', 'cargo-turn-2', '12 天前 11:52', reasoning(
    'CLI 运行时的事件由外部 adapter 产生，工具归属 provider_runtime，不能伪装成宿主 local_shell。',
    '把 codex 的流式事件归一到同一条 TurnProjection：thought、tool、native 活动记录、最终正文按顺序保留。',
  ), {
    turnDurationMs: 420000,
    parts: [
      { id: 'cargo-cli-thought-1', kind: 'thought', done: true, text: reasoning(
        '读取当前缓存配置与 CI 缓存键，找出未被纳入指纹的环境变量。',
        'CLI 在自己的沙箱里执行 cargo 与编辑，动作归属 provider_runtime；宿主只负责投影。',
      ) },
      { id: 'cargo-cli-tool-1', kind: 'tool', tool: {
        id: 'cargo-cli-shell', kind: 'shell', title: 'codex · cargo check', status: 'completed',
        command: 'codex exec --sandbox read-only "inspect cargo cache fingerprint inputs"',
        cwd: '~/peers/peers-touch', exitCode: 0, durationMs: 96000,
        lines: [
          { id: 'cargo-cli-l1', stream: 'stdout', text: 'codex adapter: 14 events normalized to turn projection' },
          { id: 'cargo-cli-l2', stream: 'stdout', text: 'cargo check --workspace: finished in 42.1s' },
        ],
      } },
      { id: 'cargo-cli-native', kind: 'native', title: 'codex · external agent', status: 'completed',
        detail: 'adapter=codex 0.42 · runtime=external_agent_cli · tool owner=provider_runtime · 14 events', },
      { id: 'cargo-cli-notice', kind: 'notice', tone: 'info',
        text: '外部 CLI（codex）事件经 adapter 归一到同一投影；与宿主 DM 会话共用思考/工具/产物渲染。' },
      { id: 'cargo-cli-answer', kind: 'text', phase: 'answer', text: `CLI 轨迹已按同一时间线投影：它把 \`CARGO_HOME\` 与 rustc 版本补进缓存键，并将 target 目录按 profile 拆分。

结论与宿主模式一致，但工具卡标注为 **provider_runtime**，可区分「谁执行的」。` },
    ],
  }),
];

/* ------------------------------------------------------------------ */
/* topic-browser-o12 — browser lease takeover via MCP                */
/* ------------------------------------------------------------------ */

const BROWSER_O12: readonly ConversationMessage[] = [
  user('o12-u-1', 'o12-turn-1', '今天 09:02', 'O12 那个 browser held 租约被中断了，帮我接管并整理账号隔离证据。'),
  assistant('o12-a-1', 'o12-turn-1', '今天 09:08', reasoning(
    '接管前先确认旧持有者是否真的失活：若 heartbeat 仍在，强抢会让两个执行者操作同一浏览器上下文。',
    '核对租约 TTL、holder 与 browser contextId，优先走 takeover；只有租约过期才直接获取。',
    '账号隔离证据按 contextId 分组：cookie/storage 分区、命中的 URL、操作时间，才能证明没有串号。',
  ), {
    turnDurationMs: 180000,
    attribution: [
      { id: 'o12-at-1', kind: 'skill', label: 'browser-lease-takeover', state: 'included' },
    ],
    tools: [
      shell({
        id: 'o12-tool-lease', kind: 'shell', title: 'leasectl', status: 'completed',
        command: 'pt browser lease status --lease o12-held', cwd: '~/peers', exitCode: 0,
        lines: [
          { id: 'o12-l1', stream: 'stdout', text: 'lease=o12-held holder=worker-7f3 status=heartbeat-stale ttl=0s' },
          { id: 'o12-l2', stream: 'stdout', text: 'context=ctx-o12-a isolation=storage-partitioned' },
        ],
      }),
      {
        id: 'o12-tool-mcp', kind: 'mcp', title: 'browser_cdp · takeover', status: 'completed',
        resultText: JSON.stringify({
          lease: 'o12-held', action: 'takeover', contextId: 'ctx-o12-a',
          partitions: ['cookies:isolated', 'localStorage:isolated'],
          evidenceUrls: ['https://example.org/account/overview', 'https://example.org/security/sessions'],
        }, null, 2),
      },
    ],
    content: `租约 \`o12-held\` 的 heartbeat 已过期，已安全接管到 \`ctx-o12-a\`。

- Cookie 与 localStorage 均为分区隔离，未发现跨账号读取。
- 已采集两个关键页面作为账号隔离证据，可在右侧工作面打开核对。
- 接管后新操作会记到当前持有者，旧 worker 的动作不再写入该上下文。`,
    followUps: ['导出隔离证据包'],
  }),
];

/* ------------------------------------------------------------------ */
/* topic-writing — weekly report artifact (legacy m-short-2 contract)   */
/* ------------------------------------------------------------------ */

const WRITING: readonly ConversationMessage[] = [
  user('m-short-1', 'turn-s1', '昨天', '整理这个话题的结论。'),
  assistant('m-short-2', 'turn-s1', '昨天', reasoning(
    '先核对采购记录原文，再把结论压缩成「决定 / 依据 / 待办」三段，避免写成流水账。',
    '文件类产出要给出可打开的路径与前后差异，让读者能回到证据而不是只看摘要。',
  ), {
    turnDurationMs: 218000,
    content: `本期周报草稿 agent-weekly.md 已整理，重点是 **Agent 与 Task 的职责、配置入口，以及任务结果的使用方式**。已核对 purchase-6af5d36066.txt。

### 本期决定

- **Agent 负责配置，Task 负责执行。**
- 模型、知识与记忆进入 \`Settings → AI\`。
- 保留工作区目录和右侧工具轨。

下方文件可打开查看；消息工具支持复制、导出及后续处理。

本页为交互示例，尚未写入真实工作区。`,
    tools: [
      { id: 'short-result-read', kind: 'file-read', title: '读取采购记录', status: 'completed',
        path: 'purchase-6af5d36066.txt', readContent: '采购记录已核对', bytesRead: 24, readTruncated: false },
      { id: 'short-result-report', kind: 'file-write', title: '周报草稿', status: 'completed',
        path: 'docs/reports/agent-weekly.md', changeType: 'added', diffBefore: '',
        diffAfter: '# Agent 周报\n\n## 本期决定\n- Agent 配置，Task 执行。\n- AI 能力统一进入 Settings → AI。\n\n## 待办\n- 接入真实模型与工具执行。\n' },
      { id: 'short-result-design', kind: 'file-write', title: '结果使用方式', status: 'completed',
        path: 'docs/architecture/domains/agent/next-agent/README.md', changeType: 'modified',
        diffBefore: '# Agent\n\n任务结束后展示一句结论。\n',
        diffAfter: '# Agent\n\n任务结束后展示结论、依据与待办。\n文件变更可以折叠、查看 diff。\n支持复制、导出与从结果创建分支。\n' },
      { id: 'short-result-data', kind: 'file-write', title: '结果数据', status: 'completed',
        path: 'docs/architecture/domains/agent/next-agent/data-model.md', changeType: 'modified',
        diffBefore: '# Task result\n\ncontent: string\n',
        diffAfter: '# Task result\n\ncontent: Markdown\nfiles: completed write receipts\nfeedback: optional\n' },
    ],
    followUps: ['展开下一期实施顺序'],
  }),
];

/* ------------------------------------------------------------------ */
/* topic-piano-density — 14 turns, each a distinct capability beat      */
/* ------------------------------------------------------------------ */

interface DensityBeat {
  q: string;
  think: string;
  answer: string;
  tool?: ToolCallView;
  attribution?: ConversationMessage['attribution'];
  followUps?: string[];
}

const DENSITY_BEATS: readonly DensityBeat[] = [
  {
    q: '先梳理这次授权问题的时间线',
    think: '把分散在会话、日志和配置里的事件按时间对齐，先确定首个异常点而不是从报错倒推。',
    answer: '时间线已对齐：10:02 发起授权 → 10:03 回调缺片段 → 10:04 被拒 → 10:09 重试仍失败。首个异常是回调 URL 缺少 # 片段。',
  },
  {
    q: '白屏标签页的发起入口在哪',
    think: '白屏通常是入口参数在跳转中丢失，需要从发起按钮一路追到路由构造处。',
    answer: '入口在 OAuth 发起页的 `startAuthorization()`：它把 redirect_uri 拼进 query，却没有透传 hash 路由，导致回跳后落到空白路由。',
    tool: { id: 'dens-2-grep', kind: 'shell', title: 'rg · startAuthorization', status: 'completed',
      command: 'rg -n "startAuthorization|redirect_uri" apps/desktop/src', cwd: '~/peers/peers-touch', exitCode: 0,
      lines: [
        { id: 'd2-l1', stream: 'stdout', text: 'auth/start.ts:42: export function startAuthorization(redirectUri)' },
        { id: 'd2-l2', stream: 'stdout', text: 'auth/start.ts:57: url.searchParams.set("redirect_uri", redirectUri)' },
      ] },
  },
  {
    q: '链接里缺少 # 片段会怎样',
    think: '要区分 query 与 fragment 的保留规则：服务端不会接收 fragment，前端路由却依赖它。',
    answer: '`#/oauth/callback` 属于 fragment，不会发给服务端；若生成链接时漏拼，回跳后前端拿不到路由，只剩空白页。修复是在客户端跳转前显式追加 hash。',
    tool: { id: 'dens-3-fetch', kind: 'web-fetch', title: 'web_fetch', status: 'completed',
      path: 'https://example.org/docs/oauth-redirect-fragment' },
  },
  {
    q: '把报错 link is incomplete 翻译成操作语言',
    think: '原始错误是给开发者看的，用户需要知道「哪一步、缺什么、怎么补」。',
    answer: '应翻译成：「授权回跳地址不完整：缺少页面定位片段。请重新发起授权，或联系管理员检查回调地址配置。」不要直接展示 link is incomplete。',
  },
  {
    q: '这次授权申请了哪些 scope',
    think: 'scope 不足或与后台开通权限不一致，也会在同意后被拒；先读授权配置里声明的 scope，再和开放平台已开通项对齐。',
    answer: '发起只申请了 `offline_access` 与 `user:read`，但后台应用没有开通 `user:read`，授权页会在同意后返回 scope 不足。需要在开放平台补齐该权限并发布新版本，而不是改前端。',
    tool: { id: 'dens-5-read', kind: 'file-read', title: 'local_file_read', status: 'completed',
      path: 'auth/oauth-scopes.md', bytesRead: 2140,
      readContent: 'scopes requested:\n  - offline_access\n  - user:read\napp console enabled:\n  - offline_access\n  (user:read NOT enabled)', },
  },
  {
    q: '核对发起授权的 App ID',
    think: 'App ID 错配会导致回调白名单不匹配；核对时只显示前后缀，避免完整密钥进入记录。',
    answer: '发起请求使用的是 `cli_a1b2…90ef`，而回调白名单登记的是 `cli_77cd…22a1`，两者不是同一个应用，这是回调被拒的直接原因之一。',
    tool: { id: 'dens-6-shell', kind: 'shell', title: 'local_shell_exec', status: 'completed',
      command: 'grep -R "PT_LARK_APP_ID" .env* | sed "s/=.\\{4\\}/=****/"', cwd: '~/peers', exitCode: 0,
      lines: [{ id: 'd6-l1', stream: 'stdout', text: '.env: PT_LARK_APP_ID=cli_a1b2****90ef' }] },
  },
  {
    q: '为什么回调地址被拒绝',
    think: '回调拒绝通常是精确匹配失败：协议、主机、端口、路径、尾部斜杠任一不同都不行。',
    answer: '白名单要求 `https://app.example.com/oauth/callback`，实际请求带了尾部斜杠并多了 query，精确匹配失败。需统一为不带尾斜杠的登记值。',
  },
  {
    q: '补一份完整的授权步骤清单',
    think: '把修复与验证拆成可勾选步骤，顺序上先改配置再改代码最后验证。',
    answer: '清单：① 登记正确 App ID；② 回调地址去尾斜杠；③ 客户端补 hash 片段；④ 重新发起；⑤ 验证回跳与登录态。',
    tool: { id: 'dens-8-todo', kind: 'todo', title: 'todo_write', status: 'completed',
      path: 'App ID → 回调精确匹配 → hash 片段 → 重发 → 登录态验证（5/5）' },
  },
  {
    q: '区分开发者身份与应用绑定',
    think: '用户容易把「谁点的授权」和「哪个应用在请求」混为一谈，需要分开陈述。',
    answer: '开发者身份决定「谁能配置这个应用」，应用绑定决定「哪个 App ID 能使用回调」。本次是应用绑定错配，不是开发者账号无权限。',
  },
  {
    q: '重试前要清理哪些本地状态',
    think: '旧的 authorize 会话与 code_verifier 可能已被消费，复用会导致 PKCE 校验失败。',
    answer: '清理过期的 `oauth_state`、已消费的 `code_verifier` 与半成品登录态；保留账号偏好。清理后必须重新生成 PKCE，不能复用旧 verifier。',
    tool: { id: 'dens-10-shell', kind: 'shell', title: 'local_shell_exec', status: 'completed',
      command: 'pt auth reset --flow oauth --keep prefs', cwd: '~/peers', exitCode: 0,
      lines: [{ id: 'd10-l1', stream: 'stdout', text: 'cleared oauth_state, code_verifier; kept 3 preferences' }] },
  },
  {
    q: '把方案压缩成三步给对方',
    think: '对外沟通只保留对方能执行的动作，去掉内部排查细节。',
    answer: '三步：1）把回调地址改成与后台完全一致；2）重新生成应用的 App ID 并更新环境变量；3）重新发起授权并确认能回到页面。',
  },
  {
    q: '记录这次的坑到记忆',
    think: '值得沉淀的是可复用规则，而不是一次性报错文本。',
    answer: '已记录规则：「OAuth 回调白名单按精确字符串匹配；hash fragment 不经过服务端，必须在客户端拼接。」后续授权类任务会自动参考。',
    attribution: [
      { id: 'dens-12-mem', kind: 'memory', label: 'OAuth 回调与 fragment 规则', state: 'included' },
    ],
  },
  {
    q: '生成可转发的结论摘要',
    think: '转发摘要要让没看过排查过程的人也能理解结论与动作。',
    answer: '结论：授权失败由 App ID 错配与回调地址不精确共同导致，非网络或账号问题。修复项与验证步骤见上，预计改动 2 处配置 + 1 处客户端拼接。',
  },
  {
    q: '最后给一个更稳的长期建议',
    think: '一次性修复之外，要防止同类问题再次进入，需要把校验左移到配置与门禁。',
    answer: '长期建议：在保存回调配置时做 URL 规范化与精确匹配预检，并在 CI 增加「发起链接必须含 hash 路由」的契约测试，让错配在提交前暴露。',
  },
];

const DENSITY_TURNS: readonly ConversationMessage[] = DENSITY_BEATS.map((beat, i) => {
  const n = String(i + 1).padStart(2, '0');
  return [
    user(`piano-u-${n}`, `piano-turn-${n}`, `${9 + Math.floor(i / 4)}:${String((i * 7) % 60).padStart(2, '0')}`, beat.q),
    assistant(`piano-a-${n}`, `piano-turn-${n}`, `${9 + Math.floor(i / 4)}:${String((i * 7 + 1) % 60).padStart(2, '0')}`, beat.think, {
      content: beat.answer,
      ...(beat.tool ? { tools: [beat.tool] } : {}),
      ...(beat.attribution ? { attribution: beat.attribution } : {}),
      ...(beat.followUps ? { followUps: beat.followUps } : {}),
    }),
  ];
}).flat();

const PIANO_DENSITY: readonly ConversationMessage[] = DENSITY_TURNS;

/* ------------------------------------------------------------------ */
/* topic-piano-stress — 60 distinct beats of one real investigation arc */
/* ------------------------------------------------------------------ */

const STRESS_BEATS: readonly (readonly [string, string, string])[] = [
  ['首个白屏出现在哪个路由', '先固定复现路径，确认是回跳后白屏而不是首屏资源失败。', '复现路径稳定落在 /oauth/callback，控制台无资源 404，判定为路由未匹配。'],
  ['白屏时 DOM 里有什么', '区分 JS 崩溃与路由空渲染：看根节点是否挂载。', '#root 已挂载但无子节点，说明应用启动正常、路由表没有命中 callback。'],
  ['控制台第一条错误是什么', '第一条错误最接近根因，后续错误常是连锁反应。', '首条是 No match for location "/oauth/callback"，其余为渲染连锁告警。'],
  ['入口按钮绑定的处理函数', '从点击事件追到发起函数，确认参数构造位置。', '绑定到 startAuthorization()，位于 auth/start.ts:42。'],
  ['发起 URL 在哪里拼装', '检查 query 与 hash 的拼接顺序。', 'redirect_uri 被放进 query，但 hash 路由段完全没有拼接。'],
  ['redirect_uri 的实际值', '打印实际值与登记值逐字符对比。', '实际为 https://app.example.com/oauth/callback/，尾部多一个斜杠。'],
  ['服务端收到的回调地址', '服务端日志能证明 fragment 是否丢失。', '服务端 access log 只有 path 与 query，没有 # 后内容，符合 fragment 不上送的规则。'],
  ['是否存在二次跳转', '二次跳转可能丢掉原始参数。', '回跳后有一次 /auth/silent 中转，该中转未透传 hash，进一步丢片段。'],
  ['路由模式是 hash 还是 history', '路由模式决定回调地址应如何构造。', '桌面端使用 hash 路由，正确地址应是 /#/oauth/callback。'],
  ['路由表是否注册 callback', '确认是缺路由还是参数问题。', '路由表注册的是 /oauth/callback（hash 内），但进入时 hash 为空。'],
  ['深链直接访问能否复现', '用正确 hash 直接访问以隔离问题。', '直接打开 /#/oauth/callback?code=... 能正常渲染，证明组件本身正常。'],
  ['错误是否只在 Windows 出现', '排除平台差异导致的路径分隔问题。', 'Linux 与 Windows 复现一致，与平台无关，是 URL 构造问题。'],
  ['macOS 上是否不同', '再次确认不是单平台 webview 差异。', 'macOS WKWebView 同样复现，排除 webview 实现差异。'],
  ['旧版本是否正常', '用二分思路判断回归引入点。', 'v0.9.4 正常，v0.10.0 重构发起逻辑后出现，回归区间锁定。'],
  ['是哪次提交改了拼接', '用 blame 定位变更提交。', 'blame 指向 commit 8f31a2c「统一 OAuth 入口」，该提交移除了 hash 拼接。'],
  ['该提交的测试为什么没拦住', '检查测试是否只断言了 query。', '旧测试只校验 searchParams，没有断言 hash 路由段，留下盲区。'],
  ['App ID 环境变量是否加载', '排除配置未注入。', '构建产物中 PT_LARK_APP_ID 已注入，值为 cli_a1b2…90ef。'],
  ['后台登记的是哪个 App ID', '与实际值比对归属。', '回调白名单挂在 cli_77cd…22a1 下，属于另一个应用。'],
  ['两个 App ID 的来源', '确认是环境混用还是迁移遗漏。', 'cli_77cd 是旧租户应用，迁移后环境变量切到新应用但后台白名单未同步。'],
  ['回调白名单匹配规则', '确认精确还是前缀匹配。', '后台文档标明精确匹配，尾斜杠与额外 query 都会拒绝。'],
  ['尾斜杠差异影响', '逐字符比对规范化前后。', '登记值无尾斜杠，实际值有，精确匹配失败并返回 invalid_redirect。'],
  ['query 参数是否允许', '有些实现允许额外参数。', '该授权服务器要求 redirect_uri 与登记完全一致，额外参数也会拒绝。'],
  ['fragment 为何不参与匹配', '解释浏览器与服务端边界。', 'fragment 仅浏览器保留，授权服务器校验的是去掉 fragment 的 redirect_uri。'],
  ['PKCE verifier 存哪', '确认重试是否会误用旧 verifier。', 'verifier 存在 sessionStorage 的 oauth_pkce，一次性，消费后即删。'],
  ['state 校验是否通过', '排除 CSRF 防护误判。', 'state 校验通过，失败发生在 redirect 匹配阶段，与 state 无关。'],
  ['网络面板里的 302 Location', '看重定向链每一跳。', '302 Location 指向授权页，登录后回跳 Location 已带 code 但缺 hash。'],
  ['code 是否被消费', '判断能否直接重试同一 code。', 'code 已被一次失败的 token 交换尝试标记，不能重复使用。'],
  ['token 交换请求是否发出', '确认故障边界在前端还是服务端。', 'token 交换未发出，前端在路由匹配前就进入空白页。'],
  ['是否有 service worker 缓存旧路由', '排除缓存导致的旧逻辑。', '无 service worker，缓存策略不涉及该路由。'],
  ['构建产物里是否含旧拼接', '确认运行的是不是最新代码。', '本地 dev 与 3201 预览产物均含新逻辑，排除旧包。'],
  ['浏览器扩展是否改写 URL', '排除扩展干扰。', '禁用扩展后仍复现，排除扩展改写。'],
  ['系统时间是否影响签名', 'OAuth 有时校验时间窗。', '系统时间与 NTP 偏差 <1s，且失败与时间无关。'],
  ['代理是否规范化 URL', '代理可能去掉 fragment。', '代理日志显示 fragment 本就不上送，且代理未改写 path。'],
  ['网关是否重定向丢参', '检查网关层 redirect。', '网关对 /oauth/callback 的 301 保留了 query，但不涉及 fragment。'],
  ['日志里的策略 ID', '把拒绝事件关联到具体策略。', '授权服务器记录 reject reason=redirect_uri_mismatch，policy=app-cli_77cd。'],
  ['是否还有第二个回调入口', '避免只修主入口漏掉弹窗流程。', '弹窗授权流程另有 callback.html，需要同步修复。'],
  ['弹窗流程是否同样缺 hash', '检查第二入口。', 'callback.html 用 postMessage 回传，不依赖 hash，不受影响。'],
  ['移动端是否共用该函数', '评估修复覆盖面。', 'Mobile 用同一 startAuthorization，修复一处双端生效。'],
  ['桌面端深链协议是否相关', '检查 tauri:// 协议处理。', 'Tauri 深链走单独 scheme 处理器，本次 web 回跳路径不经过它。'],
  ['修复应在哪一层拼接 hash', '选择最小且正确的层。', '在 startAuthorization 构造 redirect_uri 时统一追加 hash，而不是在每个调用点补。'],
  ['如何避免尾斜杠问题', '在构造处规范化。', '用 URL 对象设置 pathname 并去除尾部斜杠，再显式设置 hash。'],
  ['白名单该登记哪个地址', '给出唯一权威值。', '登记 https://app.example.com/oauth/callback（无尾斜杠、无 query）。'],
  ['App ID 配置如何对齐', '防止再串应用。', '把后台白名单迁到 cli_a1b2…90ef，或把环境变量切回旧应用，二选一。'],
  ['是否需要数据迁移', '判断历史会话是否受影响。', '历史登录态不受影响，只有新发起的授权需要重新走一遍。'],
  ['旧的半成品 state 如何清理', '给出安全清理范围。', '只清 oauth_state/pkce，不清账号偏好与其它会话。'],
  ['重试为何要重新生成 PKCE', '解释一次性语义。', '旧 verifier 已随失败流程作废，复用会触发 invalid_grant。'],
  ['修复后第一验证用例', '定义可判定的验证。', '发起授权→回跳后 URL 含 #/oauth/callback→进入登录完成页。'],
  ['自动化测试补在哪', '防止回归。', '在 auth 单测断言 redirect_uri 与 hash 段，加一条端到端回跳用例。'],
  ['是否需要配置预检', '左移校验。', '保存回调配置时做精确匹配与规范化预检，不一致直接阻止保存。'],
  ['灰度如何观察', '定义上线信号。', '观察 redirect_uri_mismatch 事件数与授权完成率，预期 mismatch 归零。'],
  ['回滚方案是什么', '保证可恢复。', '改动集中在 URL 构造函数，回滚提交即可恢复旧行为。'],
  ['文档要更新哪一段', '让后续接入者避开同坑。', '更新 OAuth 接入文档的「回调地址与 hash 路由」小节并加示例。'],
  ['谁来同步后台白名单', '明确 owner。', '应用管理员在开放平台更新白名单，Agent 生成变更清单但不代持凭据。'],
  ['如何确认修复在真机生效', '原型之外的证明边界。', '桌面与移动各跑一次真实授权 Journey，截图保留回跳 URL。'],
  ['这次问题的根因归类', '沉淀为可复用规则。', '根因是「跨边界路由片段语义」+「配置精确匹配」双重缺失，已写入记忆与不变量候选。'],
  ['如何确认令牌没有进日志', '失败请求可能带 Authorization 头，需要审计日志脱敏。', '检查工具卡与服务端日志，令牌字段均为 **** 脱敏；建议把 Authorization 列入日志 redact 列表。'],
  ['回调地址变更要通知已授权用户吗', '评估对存量授权的影响。', '只改白名单与前端拼接、不改用户数据，存量登录态不受影响；重新授权仅针对新发起流程。'],
  ['灰度期间如何快速回滚配置', '保证配置变更可撤销。', '白名单与环境变量按版本化配置发布，保留上一版，异常时一键切回并观察 mismatch 指标。'],
  ['子代理核对覆盖 CLI 路径了吗', 'DM 与 CLI 必须都在覆盖范围内。', '子代理额外核对了 codex adapter 的事件归一，确认 CLI 与 DM 共用 fold，缺口是缺一条双运行时一致性 e2e。'],
  ['给 owner 的一句话结论是什么', '收尾需要可转发的判断。', '授权白屏是 hash 片段未拼接叠加 App ID/尾斜杠错配，修复集中在 URL 构造与后台配置，自动化缺口已列明。'],
];

const PIANO_STRESS: readonly ConversationMessage[] = STRESS_BEATS.flatMap(([q, think, answer], i) => {
  const n = String(i + 1).padStart(2, '0');
  return [
    user(`piano-stress-u-${n}`, `piano-stress-turn-${n}`,
      `${9 + Math.floor(i / 12)}:${String((i * 5) % 60).padStart(2, '0')}`, q),
    assistant(`piano-stress-a-${n}`, `piano-stress-turn-${n}`,
      `${9 + Math.floor(i / 12)}:${String((i * 5 + 1) % 60).padStart(2, '0')}`, think, { content: answer }),
  ];
});

/* ------------------------------------------------------------------ */
/* topic-memory-cleanup — attribution states + deletion clarification   */
/* ------------------------------------------------------------------ */

const MEMORY_CLEANUP: readonly ConversationMessage[] = [
  user('mem-u-1', 'mem-turn-1', '6 天前 10:20', '帮我复核记忆候选，过期和重复的处理掉，别误删。'),
  assistant('mem-a-1', 'mem-turn-1', '6 天前 10:34', reasoning(
    '记忆候选要按「当前是否仍为事实」分级：长期偏好可留，被新决定取代的标失效，一次性状态不应入库。',
    '删除不可逆，所以先给证据和建议，再用澄清卡让用户决定处理范围；敏感片段即使命中也不能原文展示。',
  ), {
    turnDurationMs: 210000,
    attribution: [
      { id: 'mem-at-1', kind: 'memory', label: '中文回复偏好', state: 'included' },
      { id: 'mem-at-2', kind: 'memory', label: 'worktree 授权边界', state: 'included' },
      { id: 'mem-at-3', kind: 'memory', label: '旧回调地址片段（已被新配置取代）', state: 'omitted' },
      { id: 'mem-at-4', kind: 'memory', label: '疑似临时 token 片段', state: 'denied' },
    ],
    tools: [
      {
        id: 'mem-tool-clarify', kind: 'clarification', title: 'ask_clarifying_question', status: 'approval_required',
        clarification: {
          prompt: '发现 4 类候选：2 条保留、1 条失效、1 条含敏感片段。要如何处理失效与重复项？',
          choices: ['只标记失效，不删除', '失效项删除并保留审计记录', '先导出候选清单再决定'],
        },
      },
    ],
    content: `复核结果（共 4 条候选）：

- **保留**：中文回复偏好、worktree 授权边界——仍被近期任务引用。
- **建议失效**：旧回调地址片段——已被新的精确匹配配置取代。
- **拒绝入库**：疑似临时 token 片段——命中敏感信息规则，不展示原文、不写入记忆。

处理范围请在卡片中选择；在你确认前不会删除任何记忆。`,
  }),
];

/* ------------------------------------------------------------------ */
/* topic-lark-bridge — field mapping + web source + forwarded card     */
/* ------------------------------------------------------------------ */

const LARK_BRIDGE: readonly ConversationMessage[] = [
  user('lark-u-1', 'lark-turn-1', '20 天前 17:10', 'Lark Bot 消息桥接要把飞书事件字段映射到内部消息，帮我出对照表。'),
  assistant('lark-a-1', 'lark-turn-1', '20 天前 17:32', reasoning(
    '身份字段不能直接透传：飞书 open_id 与内部 actorId 是两套 ID，需要通讯录映射并处理未映射用户。',
    '消息类型要归一：text/post/interactive 映射到内部 content parts，@、链接、富文本结构要保留语义而不是拍平成纯文本。',
    '先核对官方事件 schema 的版本，再产出映射表，并明确标出缺口字段。',
  ), {
    turnDurationMs: 320000,
    tools: [
      { id: 'lark-tool-fetch', kind: 'web-fetch', title: 'web_fetch', status: 'completed',
        path: 'https://open.feishu.cn/document/server-docs/im-v1/message/events/receive' },
      {
        id: 'lark-tool-write', kind: 'file-write', title: 'local_file_edit', status: 'completed',
        changeType: 'added', path: 'docs/bridges/lark-message-mapping.md',
        diffBefore: '',
        diffAfter: `# Lark → 内部消息映射\n\n| Lark 字段 | 内部字段 | 说明 |\n| --- | --- | --- |\n| event.sender.sender_id.open_id | actorId | 经通讯录映射，未命中走 external |\n| event.message.message_id | sourceMessageId | 幂等键 |\n| event.message.message_type | content.kind | text/post/interactive 归一 |\n| event.message.content | content.parts | JSON 解析后转 parts |\n`,
      },
    ],
    content: `字段对照表已写入 \`docs/bridges/lark-message-mapping.md\`。关键映射：

| Lark | 内部 | 处理 |
| --- | --- | --- |
| \`sender_id.open_id\` | \`actorId\` | 通讯录映射，未命中标记 external |
| \`message_id\` | \`sourceMessageId\` | 作为消费幂等键 |
| \`message_type/content\` | \`content.parts\` | 三类消息归一为 parts |

**缺口**：飞书 \`mentions[].key\` 与内部 @ 目标的映射需要额外的用户解析步骤，已在文档中标为待补。`,
    followUps: ['补 mentions 映射'],
  }),
  user('lark-u-2', 'lark-turn-2', '20 天前 17:40', '把 dogfood 会话里关于命令回执的约定也转过来对照。'),
  assistant('lark-fwd-1', 'lark-turn-2', '20 天前 17:41', reasoning(
    '转发的是已确认的回执约定，直接保留来源标注，方便桥接设计引用同一套退出码语义。',
  ), {
    status: 'completed',
    forwardedFrom: 'dogfood real worktree',
    content: '命令回执约定：shell 工具以退出码判定成败（0 成功、非 0 失败），stdout/stderr 分流保留，超长输出截断但保留首段诊断。桥接层的工具结果字段应复用同一语义。',
  }),
];

/* ------------------------------------------------------------------ */
/* topic-archive-q3 — disabled archivist, truncated long reads         */
/* ------------------------------------------------------------------ */

const ARCHIVE_Q3: readonly ConversationMessage[] = [
  user('arc-u-1', 'arc-turn-1', '15 天前 13:05', '把 Q3 调研资料归档到知识库，长文档先去重再建索引。'),
  assistant('arc-a-1', 'arc-turn-1', '15 天前 13:40', reasoning(
    '归档先聚类再去重：用内容哈希识别重复版本，保留权威版本与来源链，而不是按文件名判断。',
    '长文档超过单次读取上限时必须显式标记截断，不能只读开头就概括全文；需要分段读完再下结论。',
    '索引要回链原始路径和版本，即使 archivist Agent 已停用，历史归档仍可只读追溯。',
  ), {
    turnDurationMs: 480000,
    tools: [
      {
        id: 'arc-tool-read-1', kind: 'file-read', title: 'local_file_read', status: 'completed',
        path: 'research/q3/omop-schema-survey.md', bytesRead: 18420, readTruncated: true,
        readContent: '# OMOP schema survey（节选）\n……字段映射与数据质量规则见后续分段……',
      },
      {
        id: 'arc-tool-read-2', kind: 'file-read', title: 'local_file_read', status: 'completed',
        path: 'research/q3/auth-timeline.md', bytesRead: 6210, readTruncated: false,
        readContent: '# 授权时间线\n07-02 初版调研；07-18 补充回调匹配；08-01 归档。',
      },
      {
        id: 'arc-tool-index', kind: 'file-write', title: 'local_file_edit', status: 'completed',
        changeType: 'added', path: 'docs/archive/q3-index.md',
        diffBefore: '',
        diffAfter: '# Q3 调研归档索引\n\n- OMOP 数据模型调研（权威版，2 个重复副本已合并）\n- 授权链路时间线（终版）\n\n每份条目含来源路径、版本哈希与摘要。\n',
      },
    ],
    content: `归档完成：

- 聚类为 2 个主题，合并 2 个内容相同的重复副本（哈希一致）。
- \`omop-schema-survey.md\` 较长，首次读取被截断，已分段读完后再纳入摘要。
- 索引写入 \`docs/archive/q3-index.md\`，每条都可回链原始文件与版本。`,
  }),
];

/* ------------------------------------------------------------------ */
/* topic-review-checklist — delegation / child execution               */
/* ------------------------------------------------------------------ */

const REVIEW_CHECKLIST: readonly ConversationMessage[] = [
  user('rev-u-1', 'rev-turn-1', '1 天前 11:12', '把回归清单和 e2e 门对齐，分派子代理核对覆盖面。'),
  assistant('rev-a-1', 'rev-turn-1', '1 天前 11:36', reasoning(
    '先按风险分层：身份授权、流式投影、审批去重、迁移是阻断项；纯样式与几何类可延后，避免清单平铺。',
    '互不依赖的核对分派给子代理并行，要求返回证据路径而不是空泛结论。',
    '汇总时区分已自动化、仅手工、缺口三类；只有缺口需要新增 e2e 门。',
  ), {
    turnDurationMs: 350000,
    tools: [
      { id: 'rev-tool-todo', kind: 'todo', title: 'todo_write', status: 'completed',
        path: '身份授权 12 项 → 流式投影 8 项 → 审批 5 项（3/3 分组核对完成）' },
      {
        id: 'rev-tool-delegate', kind: 'delegation', title: 'delegate_review', status: 'completed',
        delegationSummary: '子代理核对了流式投影与审批两条线，返回 2 个自动化缺口与 1 个重复审批风险。',
        childExecution: {
          conversationId: 'child-review-rc1', turnId: 'child-turn-1',
          toolset: ['file-read', 'shell'], iterations: 4,
          messages: [
            user('rev-child-u', 'child-turn-1', '11:20', '核对 turn projection 的事件覆盖与审批去重。'),
            assistant('rev-child-a', 'child-turn-1', '11:24', reasoning(
              '对照 fold 规则与现有 e2e，找未覆盖的边界事件。',
            ), {
              content: '发现缺口：terminal 后重复 run.* 事件的幂等没有端到端用例；审批批量 resolutionRequestId 去重仅单测覆盖。',
              tools: [
                shell({
                  id: 'rev-child-shell', kind: 'shell', title: 'rg · projection tests', status: 'completed',
                  command: 'rg -l "foldTurnEvent|resolutionRequestId" apps packages tooling', cwd: '~/peers/peers-touch', exitCode: 0,
                  lines: [{ id: 'rev-c-l1', stream: 'stdout', text: 'turn-projection.test.ts\nnorth-star.suite.json' }],
                }),
              ],
            }),
          ],
        },
      },
      {
        id: 'rev-tool-read', kind: 'file-read', title: 'local_file_read', status: 'completed',
        path: 'tooling/scripts/ui-system/suites/north-star.suite.json', bytesRead: 96000, readTruncated: true,
        readContent: '……suite scenarios: agent-thread / agent-result-review / queue-order-edit ……',
      },
    ],
    content: `对齐结果：

- **已自动化**：队列编辑/插队、结果文件聚合、思考流式、审批基础路径。
- **缺口（建议补 e2e）**：① terminal 后重复事件幂等；② 批量审批 \`resolutionRequestId\` 去重；③ DM/CLI 双运行时投影一致性。
- **仅手工**：窄屏与深色主题的视觉复核。

子代理的完整核对轨迹可在工具卡「打开子执行」中查看。`,
    followUps: ['把 3 个缺口写成 e2e 场景'],
  }),
];

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export const SCENARIO_SEEDS: Readonly<Record<string, readonly ConversationMessage[]>> = {
  'topic-dogfood': DOGFOOD,
  'topic-shell-s3': SHELL_S3,
  'topic-sandbox-net': SANDBOX_NET,
  'topic-proto-merge': PROTO_MERGE,
  'topic-cargo-cache': CARGO_CACHE,
  'topic-browser-o12': BROWSER_O12,
  'topic-writing': WRITING,
  'topic-piano-density': PIANO_DENSITY,
  'topic-piano-stress': PIANO_STRESS,
  'topic-memory-cleanup': MEMORY_CLEANUP,
  'topic-lark-bridge': LARK_BRIDGE,
  'topic-archive-q3': ARCHIVE_Q3,
  'topic-review-checklist': REVIEW_CHECKLIST,
};
