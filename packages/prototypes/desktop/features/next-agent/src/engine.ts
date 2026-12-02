import { currentCriteria, message, resultText, type Brief, type CheckResult, type PlanStep, type Source, type Task } from './state';
import { runHooks } from './hooks';
import { authorize, permissionRequest } from './authority';
import { browserTab } from './runtimeObjects';
import { artifactFiles, generatedFiles } from './artifacts';

// A bounded scenario simulator. It never invokes a model, shell, or remote tool.
export function briefFromSources(sources: Source[], fallback: Brief): Brief {
  const text = sources.filter(s => !s.readStatus || s.readStatus === 'ready').map(s => s.text).join('\n');
  return { ...fallback, people: text.match(/人数[：:\s]*(\d+)/)?.[1] ?? fallback.people,
    budget: text.match(/预算[：:\s]*(\d+)/)?.[1] ?? fallback.budget,
    minutes: text.match(/(?:时长|时间)[：:\s]*(\d+)/)?.[1] ?? fallback.minutes };
}
export function validBrief(b: Brief): boolean {
  return /^\d+$/.test(b.people) && +b.people >= 2 && +b.people <= 100 &&
    /^\d+$/.test(b.budget) && +b.budget >= 0 && +b.budget <= 100000 &&
    /^\d+$/.test(b.minutes) && +b.minutes >= 30 && +b.minutes <= 480;
}
export function planFor(t: Task): PlanStep[] {
  const generated: PlanStep[] = t.kind === 'code' ? [
    { id: 'locate', title: `确认${t.answer === 'web' ? '网页端' : t.answer === 'desktop' ? '桌面端' : t.answer}返回问题`, status: 'done', detail: '旧返回记录在身份恢复后覆盖当前目标。仅演示复现与诊断。' },
    { id: 'change', title: '修改返回目标消费逻辑', status: 'working', detail: '恢复身份 → 读取当前目标 → 清除旧记录 → 返回目标。' },
    { id: 'verify', title: t.codeScope === 'return-refresh' ? '核查返回与刷新恢复' : '核查登录返回', status: 'pending',
      detail: '由回归验证协作检查，结果回到当前任务；不会发布代码。' },
  ] : [
    { id: 'read', title: '读资料，确认活动条件', status: 'done',
      detail: `${t.runSources.length} 份可读资料；${t.brief.people} 人、预算 ${t.brief.budget} 元、${t.brief.minutes} 分钟。` },
    { id: 'budget', title: '安排活动和费用', status: 'working',
      detail: `按${t.brief.style === 'relaxed' ? '轻松交流' : '深入讨论'}安排；费用核算单独完成后回到方案。` },
    { id: 'deliver', title: '整理方案，核查后交给你', status: 'pending', detail: '生成活动安排、预算表与准备清单；你阅读确认后采用。' },
  ];
  return [...generated.filter(p => !t.plan.some(old => old.id === p.id && old.origin === 'user')), ...t.plan.filter(p => p.origin === 'user')];
}
function writingTemplate(t: Task): string {
  const people = +t.brief.people, budget = +t.brief.budget, minutes = +t.brief.minutes;
  const drinks = Math.min(people * 15, budget), supplies = Math.min(people * 5, budget - drinks);
  const reserve = budget - drinks - supplies;
  const intro = t.brief.style === 'relaxed' ? '用轻松的交流代替轮流演讲。每人带一本书，不要求准备幻灯片。'
    : '围绕每人带来的一本书展开讨论，先分享，再分组交流。';
  return `# 周末读书会方案

${intro}

## 活动条件

人数：${people} 人 · 预算上限：${budget} 元 · 总时长：${minutes} 分钟

## 活动安排

| 环节 | 时长 | 怎么进行 |
| --- | ---: | --- |
| 欢迎与选书 | 10 分钟 | 介绍每人带来的书 |
| ${t.brief.style === 'relaxed' ? '自由交流' : '小组讨论'} | ${minutes - 20} 分钟 | ${t.brief.style === 'relaxed' ? '按兴趣自由换组，可随时加入' : `分为 ${Math.ceil(people / 4)} 组，每组约 4 人`} |
| 收尾与推荐 | 10 分钟 | 每人留下一条阅读推荐 |

## 费用明细

| 项目 | 费用 |
| --- | ---: |
| 社区阅览室 | 0 元 |
| 茶水 | ${drinks} 元 |
| 纸笔材料 | ${supplies} 元 |
| 预留费用 | ${reserve} 元 |
| 合计上限 | ${budget} 元 |

## 准备清单

- 邀请 ${people} 位参与者，每人带一本书。
- 提前确认社区阅览室可以使用。
- 主持人准备计时与分组提示。
- 活动前一天再次确认人数；预留费用按实际需要使用。

## 来源

${t.runSources.length ? t.runSources.map(s => `- ${s.name}：${s.text.replace(/\n/g, '；')}`).join('\n') : '- 活动条件来自你在这条任务中的回答。'}
${t.usedMemory ? `\n已参考偏好：${t.usedMemory}` : ''}

本方案由原型的固定场景规则生成，费用与安排可随你的输入改变，未连接真实 Agent。`;
}
function codeTemplate(t: Task): string {
  const platform = t.answer === 'web' ? '网页端' : t.answer === 'desktop' ? '桌面客户端' : `${t.answer}（自由答案；代码差异仍为演示）`;
  return `# 登录返回修复

复现位置：${platform}。${t.supplement || '登录成功后，旧返回记录覆盖了当前任务路由。'}

## 修改范围

仅修改 ${t.answer === 'web' ? 'web/' : 'desktop/'}login-return.ts。身份恢复后读取当前目标，消费后清除旧记录；没有目标时回到首页。

## 回归检查

${t.codeScope === 'return-refresh' ? '7 项示例检查通过：登录返回、刷新恢复和无返回目标。' : '4 项示例检查通过：登录返回和无返回目标；刷新恢复不在本次范围。'}

${browserTab(t)?.observation?.loggedIn && t.browser?.status === 'active' && t.browser.lease === 'agent' && !browserTab(t)?.needsObservation
  ? '你已在验证页完成示例登录，交还后已重新观察到登录成功。' : '浏览器人工登录验证尚未回读确认。'}

原型没有修改真实代码或执行真实测试。`;
}
// Update unchanged template paragraphs and retain the user's edited paragraphs/additions.
function updateTemplate(base: string, previous: string, next: string): string {
  let text = base;
  const oldParts = previous.split('\n\n'), newParts = next.split('\n\n');
  oldParts.forEach((part, i) => { if (part && newParts[i] !== undefined && text.includes(part)) text = text.replace(part, newParts[i]); });
  // A human may edit one field in the conditions paragraph. A later explicit
  // change to another field must still reach that paragraph without erasing prose.
  for (const [label, unit] of [['人数', '人'], ['预算上限', '元'], ['总时长', '分钟']]) {
    const pattern = new RegExp(`${label}：\\d+ ${unit}`);
    const before = previous.match(pattern)?.[0], after = next.match(pattern)?.[0];
    if (before && after && before !== after) text = text.replace(pattern, after);
  }
  const conditionsChanged = previous.match(/人数：.*分钟/)?.[0] !== next.match(/人数：.*分钟/)?.[0];
  if (conditionsChanged) {
    for (const row of next.split('\n').filter(line => /^\| (社区阅览室|茶水|纸笔材料|预留费用|合计上限) \|/.test(line))) {
      const label = row.split('|')[1].trim();
      text = text.replace(new RegExp(`\\| ${label} \\| \\d+ 元 \\|`), row);
    }
  }
  return text;
}
export function consumeSteering(t: Task): Task {
  let next = { ...t };
  const steering = t.steering.map(s => {
    if (s.status !== 'pending') return s;
    const outcome = applyRequest(next, s.text, s.reference?.text);
    if (!outcome.applied) return { ...s, status: 'rejected' as const };
    next = { ...next, ...outcome.task };
    return { ...s, status: 'applied' as const };
  });
  return { ...next, steering, plan: planFor(next) };
}
function applyRequest(t: Task, text: string, quote?: string): { task: Task; applied: boolean } {
  const budget = text.match(/预算(?:改为|改成|调整为|上限|不超过|[：:\s])*(\d+)/)?.[1];
  const people = text.match(/人数(?:改为|改成|调整为|[：:\s])*(\d+)/)?.[1];
  const minutes = text.match(/(?:时长|时间)(?:改为|改成|调整为|[：:\s])*(\d+)/)?.[1];
  const style: Brief['style'] | undefined = /轻松|自由交流/.test(text) ? 'relaxed' : /深入讨论/.test(text) ? 'discussion' : undefined;
  const brief = { ...t.brief, ...(budget ? { budget } : {}), ...(people ? { people } : {}), ...(minutes ? { minutes } : {}), ...(style ? { style } : {}) };
  if (t.kind === 'writing' && (budget || people || minutes || style) && validBrief(brief))
    return { task: { ...t, brief }, applied: true };
  if (t.kind === 'code' && /刷新/.test(text))
    return { task: { ...t, codeScope: 'return-refresh' }, applied: true };
  const replacement = text.match(/^(?:请)?改成[：:]\s*([\s\S]+)/)?.[1];
  if (quote && replacement && t.revisionReference?.name && t.revisionReference.name !== resultNameForFeedback(t)) {
    const path = t.revisionReference.name, files = artifactFiles(t);
    const target = files.find(f => f.path === path);
    if (target?.content.includes(quote)) return { task: { ...t, files: files.map(f => f.path === path
      ? { ...f, before: f.content, content: f.content.replace(quote, replacement), origin: 'feedback', turnId: t.currentTurnId, time: new Date().toISOString() } : f) }, applied: true };
  }
  if (quote && replacement && (t.baseText ?? resultText(t)).includes(quote))
    return { task: { ...t, baseText: (t.baseText ?? resultText(t)).replace(quote, replacement) }, applied: true };
  return { task: t, applied: false };
}
function resultNameForFeedback(t: Task) { return t.kind === 'code' ? '登录返回修复.md' : '周末读书会方案.md'; }
export function prepareInput(t: Task): Task {
  if (t.inputApplied) return t;
  let next = { ...t };
  for (const request of next.instructions) {
    const changed = applyRequest(next, request, next.revisionReference?.text);
    if (changed.applied) next = changed.task;
    else if (next.baseText) next = { ...next, notes: [...next.notes, `本场景未执行这条修改：“${request}”。支持调整人数、预算、时长、交流方式，或引用段落后用“改成：新正文”；代码支持追加刷新检查。已有成果保留。`] };
  }
  return { ...next, inputApplied: true };
}
export function generate(t: Task): Task {
  let next = consumeSteering(prepareInput(t));
  next.plan = planFor(next);
  const hooks = runHooks(next.agentSnapshot?.extensions ?? [], 'result.before', next.title,
    { turnId: next.currentTurnId, bypassIds: next.hookBypassIds });
  next = { ...next, hookReceipts: [...next.hookReceipts, ...hooks.receipts],
    activities: [...next.activities, ...hooks.receipts.map(r => `${r.name} · ${r.status} · ${r.detail}`)] };
  if (hooks.blocked) return { ...next, phase: 'paused', hookBlocked: true, queuePaused: true,
    notes: [...next.notes, '成果前 Hook 失败，本轮暂停。已有内容和失败记录保留。'] };
  if (hooks.rules.length) next = prepareInput({ ...next, instructions: hooks.rules, inputApplied: false });
  const template = (next.kind === 'code' ? codeTemplate(next) : writingTemplate(next))
    + (hooks.reminders.length ? `\n\n## 我的助手提醒\n\n${hooks.reminders.join('\n\n')}` : '');
  const text = next.baseText && next.templateText ? updateTemplate(next.baseText, next.templateText, template)
    : next.baseText ?? template;
  return { ...next, resultText: text, files: generatedFiles(next, text), templateText: template, baseText: text,
    activities: next.activities,
    plan: next.plan.map(p => p.origin === 'user' ? p : ({ ...p, status: 'done',
    output: p.id === 'budget' ? `茶水与材料 ${Math.min(+next.brief.budget, +next.brief.people * 20)} 元；其余预留。费用合计不超过 ${next.brief.budget} 元，已写入费用明细。`
      : p.id === 'verify' ? next.codeScope === 'return-refresh' ? '7 项示例检查通过，包含刷新恢复。已写入本版回归检查。'
        : '4 项示例检查通过；未检查刷新。已写入本版回归检查。' : undefined })) };
}
export function advance(t: Task): Task {
  if (t.phase !== 'running' || t.human) return t;
  if (t.agentSnapshot?.mode === 'plan') return { ...t, phase: 'review', progress: 3,
    plan: planFor(t).map(step => step.origin === 'user' ? step : ({ ...step, status: 'pending' })),
    activities: [...t.activities, '本轮只计划：未执行修改、命令或外部工具（模拟）'],
    messages: [...t.messages, message('agent', `已整理行动计划，步骤预算 ${t.agentSnapshot.maxSteps}。这轮没有执行修改或调用工具。阅读步骤后，可将 Profile 的工作模式改为执行，在下一轮继续。`)] };
  if (t.agentSnapshot && t.progress >= t.agentSnapshot.maxSteps + (t.extraStepBudget ?? 0) && t.progress < 3) return { ...t, phase: 'paused', queuePaused: true, budgetExhausted: true,
    notes: [...t.notes, `步骤预算 ${t.agentSnapshot.maxSteps} 已用完（模拟），本轮暂停。保留输入和进展，请增加预算后继续。`] };
  const next = consumeSteering(prepareInput(t));
  let authorized = next;
  if (t.kind === 'code') {
    const root = t.authority?.root ?? t.workRoot, location = t.authority?.location ?? t.execution.location;
    const actions = t.progress < 2 ? ['read', 'write'] as const : ['shell'] as const;
    for (const action of actions) {
      const key = `code:${t.currentTurnId}:${action}`;
      if (authorized.permissionReceipts.some(r => r.key === key && r.status === 'executed')) continue;
      const gate = authorize(authorized, permissionRequest(authorized, { key, action, location, continuation: 'code',
        resource: action === 'shell' ? root : `${root}/login-return.ts`,
        label: action === 'read' ? '读取返回目标逻辑' : action === 'write' ? '修改返回目标消费逻辑' : '运行 pnpm test login-return' }));
      authorized = gate.task;
      if (!gate.allowed) return authorized;
    }
  }
  if (t.progress < 2) return { ...authorized, progress: 2,
    plan: next.plan.map((p, i) => p.origin === 'user' ? p : ({ ...p, status: i < 2 ? 'done' : 'working' })),
    activities: [...t.activities, t.kind === 'code' ? '最小修改完成，正在进行回归协作（模拟）' : '活动安排和费用核算完成，正在整理方案'] };
  const generated = generate(authorized);
  if (generated.hookBlocked) return generated;
  return { ...generated, phase: 'review', progress: 3, checkedVersion: undefined, humanConfirmed: false, checks: [],
    messages: [...generated.messages, message('agent', t.kind === 'code' ? '修改说明与回归协作已回到这里。一起看本版变更，再按本次要求检查。'
      : `按 ${generated.brief.people} 人、${generated.brief.budget} 元、${generated.brief.minutes} 分钟整理好了方案。费用核算已并入正文。一起看，可以选段改写或直接修订。`)] };
}
export function checkArtifact(t: Task): Task {
  const text = resultText(t), criteria = currentCriteria(t);
  const checks: CheckResult[] = [];
  if (t.kind === 'writing') {
    for (const [label, expected] of [['人数', `人数：${t.brief.people} 人`], ['预算', `合计上限 | ${t.brief.budget} 元`], ['时长', `总时长：${t.brief.minutes} 分钟`]]) {
      const pass = text.includes(expected);
      checks.push({ label, status: pass ? 'pass' : 'fail', detail: pass ? `与当前要求一致：${expected}` : `正文没有匹配当前要求：${expected}` });
    }
    const requestedBudget = criteria.match(/预算(?:不超过|上限|[：:\s])*(\d+)/)?.[1];
    if (requestedBudget) checks.push({ label: '新增预算条件', status: +t.brief.budget <= +requestedBudget ? 'pass' : 'fail',
      detail: `本版 ${t.brief.budget} 元；条件要求不超过 ${requestedBudget} 元。` });
    checks.push({ label: '资料来源', status: !t.runSources.length || t.runSources.every(s => text.includes(s.name)) ? 'pass' : 'fail',
      detail: `${t.runSources.length} 份资料按本轮快照核对；之后移除选择不会改写历史。` });
  } else checks.push({ label: '回归范围', status: /刷新/.test(criteria) && !text.includes('7 项') ? 'fail' : 'pass',
    detail: t.codeScope === 'return-refresh' ? '本版包含登录返回和刷新恢复的示例检查。' : '本版仅包含登录返回的示例检查。' });
  const known = t.kind === 'writing' ? /人数|预算|时长|来源|阅读|确认|本次要求/ : /返回|刷新|阅读|确认/;
  const custom = criteria.split(/[，。；\n]/).filter(c => c.trim() && !known.test(c));
  for (const file of artifactFiles(t).filter(f => !f.path.endsWith('.md'))) checks.push({ label: `文件 · ${file.path}`,
    status: file.content.trim() ? 'manual' : 'fail', detail: file.content.trim()
      ? '内容已保存；代码与导入文件需要你逐份阅读。模拟检查不能证明编译或执行正确。' : '文件正文为空，请补齐后重新检查。' });
  checks.push({ label: custom.length ? '其他条件需要你核查' : '内容阅读确认', status: 'manual',
    detail: custom.length ? `无法用场景规则证明：${custom.join('；')}。阅读并确认后才可采用。` : '请确认内容适合这次任务；固定规则不能判断内容质量。' });
  return { ...t, checks, checkedVersion: checks.some(c => c.status === 'fail') ? undefined : t.version,
    acceptedVersion: undefined, humanConfirmed: false };
}
export function rebaseDraft(base: string, latest: string, draft: string): { text: string; conflicts: number } {
  const before = base.split('\n\n'), edits = draft.split('\n\n');
  let text = latest, conflicts = 0;
  before.forEach((p, i) => {
    if (edits[i] === undefined || edits[i] === p) return;
    if (text.includes(p)) text = text.replace(p, edits[i]);
    else conflicts++;
  });
  if (edits.length > before.length) text += '\n\n' + edits.slice(before.length).join('\n\n');
  return { text, conflicts };
}
