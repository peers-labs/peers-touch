/**
 * Deterministic local turn simulation for the Agent prototype.
 *
 * The prototype has no Station turn stream, so a freshly submitted turn used
 * to wait a fixed delay and then replace the whole message with one static
 * acknowledgement. This module produces a small, realistic script (reasoning
 * lines + markdown answer + follow-ups) and a code-point chunk plan that the
 * hook schedules incrementally, driving the existing ThinkingView / Markdown
 * renderers without any new presentation component.
 *
 * Everything here is presentation simulation only; it must not be imported by
 * production code.
 */

export type TurnStreamLocale = 'zh-CN' | 'en';

export interface TurnStreamStep {
  /** Tool kind slug used by the prototype tool surface. */
  kind: 'shell' | 'todo' | 'web-fetch' | 'file-read';
  /** Tool / action name shown as the step title. */
  title: string;
  meta: string;
  body: string;
  detail?: string;
  /** Simulated running duration before the step completes. */
  durationMs: number;
}

export interface TurnStreamScript {
  /** Progressively revealed reasoning lines (latest line is shown live). */
  thoughtLines: string[];
  /** Execution steps interleaved between reasoning lines. */
  steps: TurnStreamStep[];
  /** Final markdown answer streamed chunk by chunk. */
  answer: string;
  /** Suggested next prompts shown after completion. */
  followUps: string[];
  thinkStepMs: number;
  thinkLeadMs: number;
  stepLeadMs: number;
  answerLeadMs: number;
  answerTickMs: number;
  answerChunkCodePoints: number;
}

function clipPrompt(prompt: string, max = 48): string {
  const compact = prompt.replace(/\s+/g, ' ').trim();
  return compact.length > max ? `${compact.slice(0, max)}…` : compact;
}

/** Split text into code-point chunks so CJK and emoji never split a surrogate. */
export function codePointChunks(text: string, size: number): string[] {
  const points = Array.from(text);
  const safeSize = Math.max(1, Math.floor(size));
  const chunks: string[] = [];
  for (let i = 0; i < points.length; i += safeSize) {
    chunks.push(points.slice(i, i + safeSize).join(''));
  }
  return chunks;
}

export function buildTurnStream(input: {
  locale: TurnStreamLocale | string | undefined;
  prompt: string;
  workspaceLabel?: string;
}): TurnStreamScript {
  const locale: TurnStreamLocale = input.locale === 'en' ? 'en' : 'zh-CN';
  const prompt = clipPrompt(input.prompt);
  const workspace = input.workspaceLabel?.trim() || (locale === 'zh-CN' ? '当前工作区' : 'current workspace');

  if (locale === 'en') {
    return {
      thoughtLines: [
        `Understanding the request “${prompt}”…`,
        `Aligning with ${workspace} and its available context…`,
        'Breaking the work into verifiable steps…',
      ],
      steps: [
        { kind: 'shell', title: 'workspace.scan', meta: '0.8s', durationMs: 900,
          body: 'Scanning the workspace for in-progress and blocked items…',
          detail: '$ peers workspace scan\n12 tasks · 3 blocked · 5 due today' },
        { kind: 'todo', title: 'todo.prioritize', meta: '0.4s', durationMs: 650,
          body: 'Ordering tasks by due date and blocker impact…',
          detail: 'priority: blockers first, then due-today' },
      ],
      answer: [
        `Here is a concrete way to move **“${prompt}”** forward in ${workspace}:`,
        '',
        '1. **Scope it** — turn the request into 2–3 deliverables with clear acceptance criteria.',
        '2. **Inventory the state** — list in-progress and blocked items, prioritizing anything due or blocking others.',
        '3. **Act first** — I can pull the task list, flag blockers, and draft today’s priority order.',
        '',
        'Tell me to **“list this week’s tasks”** or **“show only blockers”** and I will continue from here.',
      ].join('\n'),
      followUps: ['List this week’s tasks', 'Show only blockers', 'Build today’s priorities'],
      thinkLeadMs: 240,
      thinkStepMs: 620,
      stepLeadMs: 220,
      answerLeadMs: 320,
      answerTickMs: 38,
      answerChunkCodePoints: 4,
    };
  }

  return {
    thoughtLines: [
      `正在理解需求「${prompt}」…`,
      `对齐「${workspace}」的上下文与可用信息…`,
      '把任务拆成可验证的推进步骤…',
    ],
    steps: [
      { kind: 'shell', title: 'workspace.scan', meta: '0.8s', durationMs: 900,
        body: '扫描当前工作区，汇总进行中与被阻塞的事项…',
        detail: '$ peers workspace scan\n12 个任务 · 3 个阻塞 · 5 个今日到期' },
      { kind: 'todo', title: 'todo.prioritize', meta: '0.4s', durationMs: 650,
        body: '按到期时间与阻塞影响对任务排序…',
        detail: '排序：先处理阻塞项，再处理今日到期项' },
    ],
    answer: [
      `关于「${prompt}」，我结合${workspace}的上下文，先给你一版可执行的推进方式：`,
      '',
      '1. **先定范围**：把目标拆成本周可交付的 2–3 个结果，并写明每条的验收标准。',
      '2. **盘点现状**：汇总进行中与阻塞的事项，优先处理到期或卡住他人的任务。',
      '3. **立即推进**：我可以先拉出任务清单、标记阻塞项，再生成今日优先级。',
      '',
      '你可以让我「列出本周任务」或「只看阻塞项」，我会接着执行。',
    ].join('\n'),
    followUps: ['列出本周任务', '只看阻塞项', '生成今日优先级'],
    thinkLeadMs: 240,
    thinkStepMs: 620,
    stepLeadMs: 220,
    answerLeadMs: 320,
    answerTickMs: 38,
    answerChunkCodePoints: 4,
  };
}
