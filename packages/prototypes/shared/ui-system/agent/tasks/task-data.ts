/**
 * Deterministic seed for the task ledger. Content is authored demo data
 * (the prototype allows mock records); no backend is contacted.
 */
import type { Artifact, Task } from './task-types';

export const SEED_ARTIFACTS: readonly Artifact[] = [
  {
    id: 'art-release-notes',
    title: '桌面小派一级入口与能力准入 · 发布说明',
    kind: 'doc',
    summary: '含 IA 顺序、平台能力归类、提交号与验证结论（持续更新）。',
    updatedLabel: '16:48',
  },
  {
    id: 'art-evidence',
    title: '小屏自适应真机证据（1200×702）',
    kind: 'image',
    summary: ':0 主屏 1312×766，窗口收敛与 PONG / OK2 对话截图。',
    updatedLabel: '14:25',
  },
];

export const SEED_TASKS: readonly Task[] = [
  {
    id: 'task-scope',
    title: '确定消息 / 社交桌面端的本期范围',
    goal: '让发布范围与真实桌面能力一致，避免把二期能力误报为「已支持」。',
    acceptance: '范围决定写入发布说明的「非目标」段落，并同步到能力准入矩阵。',
    status: 'waiting_user',
    progress: 40,
    createdAtLabel: '16:41',
    updatedLabel: '16:41',
    origin: 'seed',
    question: {
      id: 'q-scope',
      prompt: '桌面发私信 / 社交的本地执行面，本期怎么排？',
      context: '这决定发布说明是否把它列为「已支持」。',
      choices: ['只闭环对话，消息/社交列二期', '顺带做桌面私信桥接', '本周先不安排'],
      reminderCount: 1,
    },
    steps: [
      { id: 's1', title: '盘点 Peer 默认绑定的跨端能力', status: 'done' },
      { id: 's2', title: '按 nativePlatforms 归类桌面不实现项', status: 'done' },
      { id: 's3', title: '确认本期范围并定稿发布说明', status: 'active' },
    ],
    artifactIds: [],
  },
  {
    id: 'task-approval',
    title: '授权本机 Desktop 真机验证',
    goal: '用真实 :0 主屏证据完成验收，而不是只凭静态检查下结论。',
    acceptance: '窗口在 1312×766 收敛到 1200×702；PONG / OK2 对应 turn=completed。',
    status: 'waiting_approval',
    progress: 20,
    createdAtLabel: '16:42',
    updatedLabel: '16:42',
    origin: 'seed',
    approval: {
      id: 'ap-probe',
      title: '执行计划与授权',
      plan: [
        '在 two Profile 启动 Desktop，确认窗口自适应到 1200×702',
        '对小派发送 PONG / OK2，核对 turn=completed',
        '截取证据并写入发布说明附件',
      ],
    },
    steps: [
      { id: 'a1', title: '启动 two Profile Desktop', status: 'planned' },
      { id: 'a2', title: '发送 PONG / OK2 并核对 turn', status: 'planned' },
      { id: 'a3', title: '取证并归档', status: 'planned' },
    ],
    artifactIds: [],
  },
  {
    id: 'task-main',
    title: '桌面能力准入修复收尾 + 发布说明',
    goal: '让默认 Peer 在桌面不再被移动端专属工具整轮拒绝，并产出可追溯发布说明。',
    acceptance:
      '改动文件 tsc 零新增错误；新 turn=completed；7 项能力标记 unavailable_on_platform；证据可打开。',
    status: 'active',
    progress: 62,
    nextStep: '等待 scope 决策后，定稿发布说明的「非目标」段落。',
    blockedReason: '等待你确认消息 / 社交范围（见「需要你」）。',
    artifactIds: ['art-release-notes', 'art-evidence'],
    delegation: { id: 'del-station', name: 'Station Agent 内核 · 平台矩阵测试', kind: 'station', status: 'running' },
    createdAtLabel: '16:40',
    updatedLabel: '16:52',
    origin: 'seed',
    steps: [
      { id: 'm1', title: '定位 9 个移动端专属能力的误拦截', status: 'done' },
      { id: 'm2', title: '新增 platform 归类，非阻塞且不进 schema', status: 'done' },
      { id: 'm3', title: '部署 two 并跑权威层矩阵测试', status: 'active' },
      { id: 'm4', title: '1312×766 真机验证与截图', status: 'planned' },
      { id: 'm5', title: '产出发布说明与证据包', status: 'planned' },
    ],
  },
  {
    id: 'task-handoff',
    title: '连续性交接 handoff #3',
    goal: '原生 Session 达轮次预算后总结交接，保留任务、TODO 与待投递输入。',
    acceptance: '新 Session 可凭连续性文档继续，任务不丢、不重复注入背景。',
    status: 'done',
    progress: 100,
    createdAtLabel: '12:02',
    updatedLabel: '12:04',
    origin: 'seed',
    steps: [
      { id: 'h1', title: '达到 50 turn / 3 次 Compact 阈值', status: 'done' },
      { id: 'h2', title: '生成连续性文档并交接新 Session', status: 'done' },
    ],
    artifactIds: [],
  },
];

export const DEMO_GOAL_STEPS: readonly string[][] = [
  ['收集本周 merged PR 与提交', '归纳风险与遗留', '生成一页复盘与结论'],
  ['读取 CI 与 review 状态', '定位失败项并派子任务修复', '复验通过后请求合并'],
];
