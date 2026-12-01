import { authorize, insideRoot, locationLabels, permissionRequest, type ExecutionLocation, type PermissionRequest } from './authority';
import { prototypeId } from './identity';
import type { Task } from './state';

export type TerminalCommand = { id: string; text: string; cwd: string; status: 'running' | 'exited' | 'unknown'; exitCode?: number; output: string; serviceUrl?: string };
export type TerminalSession = {
  id: string; location: ExecutionLocation; root: string; cwd: string; status: 'running' | 'exited' | 'killed' | 'unknown';
  attachment: 'writer' | 'viewer' | 'detached'; generation: number; input: string; commands: TerminalCommand[];
  lines: { id: string; stream: 'stdin' | 'stdout' | 'stderr' | 'system'; text: string }[];
};
export type BrowserObservation = { id: string; tabId: string; generation: number; url: string; text: string; loggedIn: boolean; refs: string[]; svg: string; time: string };
export type BrowserTab = { id: string; url: string; address: string; history: string[]; historyIndex: number; generation: number; loggedIn: boolean; input: string; needsObservation: boolean; observation?: BrowserObservation };
export type BrowserSession = { id: string; location: ExecutionLocation; status: 'active' | 'unknown' | 'closed'; lease: 'agent' | 'human';
  tabs: BrowserTab[]; selectedId?: string; observations: BrowserObservation[]; refDraft: string; fillDraft: string; feedback: string; problem?: string };
export type RuntimeOperation =
  | { kind: 'terminal-open' }
  | { kind: 'terminal-command'; sessionId: string; text: string }
  | { kind: 'browser-open'; url: string }
  | { kind: 'browser-navigate'; tabId: string; url: string; historyIndex?: number }
  | { kind: 'browser-observe'; tabId: string }
  | { kind: 'browser-click' | 'browser-fill'; tabId: string; ref: string; value?: string };
function terminal(t: Task, id: string, mutate: (s: TerminalSession) => TerminalSession): Task {
  return { ...t, terminals: t.terminals.map(s => s.id === id ? mutate(s) : s) };
}
export function terminalSession(t: Task): TerminalSession | undefined { return t.terminals.find(s => s.id === t.selectedTerminalId); }
export function browserTab(t: Task): BrowserTab | undefined { return t.browser?.tabs.find(tab => tab.id === t.browser?.selectedId); }
export function browserURLProblem(url: string): string | undefined {
  try { const parsed = new URL(url); return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? undefined : '浏览器地址需为 HTTP / HTTPS，不包含凭据。'; }
  catch { return '填写完整 HTTP / HTTPS 地址。'; }
}
function newTab(url: string): BrowserTab { return { id: prototypeId(), url, address: url, history: [url], historyIndex: 0, generation: 1, loggedIn: false, input: '', needsObservation: true }; }
function changeTab(t: Task, id: string, mutate: (tab: BrowserTab) => BrowserTab): Task {
  return !t.browser ? t : { ...t, browser: { ...t.browser, tabs: t.browser.tabs.map(tab => tab.id === id ? mutate(tab) : tab) } };
}
function escaped(text: string) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
export function demoPage(url: string): boolean {
  try { return ['peers-demo.local', '127.0.0.1:5173'].includes(new URL(url).host); } catch { return false; }
}
function pageText(tab: BrowserTab): string {
  if (!demoPage(tab.url)) return '外部页面未获取。原型没有发起网络请求；不可据此判断真实网页内容。';
  return tab.loggedIn ? '欢迎回来。当前任务：登录返回。返回目标只消费一次。' : '继续登录验证。填写显示名，完成示例登录。';
}
function observed(t: Task, tabId: string): Task {
  const tab = t.browser?.tabs.find(tab => tab.id === tabId);
  if (!tab || !t.browser) return t;
  const text = pageText(tab), simulatedPage = demoPage(tab.url);
  const observation: BrowserObservation = { id: prototypeId(), tabId, generation: tab.generation, url: tab.url, text, loggedIn: tab.loggedIn,
    refs: simulatedPage ? [`g${tab.generation}:name`, `g${tab.generation}:login`] : [],
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="300" viewBox="0 0 640 300"><rect width="640" height="300" fill="#f5f5f4"/><text x="28" y="38" font-size="14" fill="#525252">${escaped(tab.url.slice(0, 70))}</text><text x="28" y="110" font-size="26" fill="#171717">${tab.loggedIn ? '欢迎回来' : simulatedPage ? '继续登录验证' : '外部页面未获取'}</text><text x="28" y="166" font-size="16" fill="#525252">${escaped(tab.input || '示例页面观察')}</text><text x="28" y="256" font-size="12" fill="#737373">原型示例图像 · 观察代 ${tab.generation} · 未捕获真实网页</text></svg>`,
    time: new Date().toISOString() };
  return { ...changeTab(t, tabId, current => ({ ...current, needsObservation: false, observation })),
    human: false, browser: { ...t.browser, tabs: t.browser.tabs.map(current => current.id === tabId ? { ...current, needsObservation: false, observation } : current),
      observations: [...t.browser.observations, observation], problem: undefined },
    activities: [...t.activities, `Browser 观察 ${tabId} / g${tab.generation}：${text}（模拟）`] };
}
export function performRuntime(t: Task, op: RuntimeOperation): Task {
  if (t.pendingPermission && JSON.stringify(t.pendingPermission.runtimeOperation) !== JSON.stringify(op))
    return { ...t, runtimeProblem: '先回答当前操作权限请求。另一项操作尚未准备，原请求与草稿保留。' };
  const binding = t.authority && t.phase !== 'empty' ? t.authority : t.execution;
  const s = op.kind === 'terminal-command' ? t.terminals.find(s => s.id === op.sessionId) : undefined;
  if (op.kind === 'terminal-command' && (!s || s.status !== 'running' || s.attachment !== 'writer' || s.commands.some(c => c.status !== 'exited')))
    return { ...t, runtimeProblem: '终端需要在线的可写会话，且上个命令需已结束。输入保留。' };
  const tab = 'tabId' in op ? t.browser?.tabs.find(tab => tab.id === op.tabId) : undefined;
  if (op.kind.startsWith('browser-') && op.kind !== 'browser-open' && (!t.browser || t.browser.status !== 'active'))
    return { ...t, runtimeProblem: '浏览器连接未知或已关闭。先重连并重新观察，不重放操作。' };
  if (op.kind.startsWith('browser-') && t.browser?.status === 'active' && t.browser.lease === 'human')
    return { ...t, runtimeProblem: '页面由你接管，助手页面动作暂停。交还后重新观察。' };
  if ((op.kind === 'browser-click' || op.kind === 'browser-fill') && (t.browser?.lease === 'human' || tab?.needsObservation
    || !tab?.observation?.refs.includes(op.ref) || tab.observation.generation !== tab.generation))
    return { ...t, runtimeProblem: '页面由你接管或观察引用已过时。交还后先重新观察，再使用当前标签页的引用。' };
  if ((op.kind === 'browser-click' && !op.ref.endsWith(':login')) || (op.kind === 'browser-fill' && !op.ref.endsWith(':name')))
    return { ...t, runtimeProblem: '选用对应元素：填写使用 name，登录使用 login。原引用和填写内容保留。' };
  const url = op.kind === 'browser-open' || op.kind === 'browser-navigate' ? op.url : tab?.url;
  if (url && browserURLProblem(url)) return { ...t, runtimeProblem: browserURLProblem(url) };
  const request = permissionRequest(t, { key: `runtime:${JSON.stringify(op)}`, action: op.kind.startsWith('terminal') ? 'shell' : 'browser',
    resource: s?.cwd ?? url ?? binding.root, location: s?.location ?? (op.kind.startsWith('browser') ? t.browser?.location : undefined) ?? binding.location,
    continuation: op.kind.startsWith('terminal') ? 'terminal' : 'browser', runtimeOperation: op,
    label: op.kind === 'terminal-open' ? '在工作根打开交互 shell' : op.kind === 'terminal-command' ? `终端输入：${op.text}` : `浏览器：${op.kind.replace('browser-', '')}` });
  if (!['running', 'approval', 'question', 'paused', 'offline', 'reconcile', 'failed'].includes(t.phase) && !t.pendingPermission) request.turnId = undefined;
  const gate = authorize(t, request);
  if (!gate.allowed) return gate.task;
  t = { ...gate.task, runtimeProblem: undefined };
  if (op.kind === 'terminal-open') {
    const session: TerminalSession = { id: prototypeId(), location: binding.location, root: binding.root, cwd: binding.root, status: 'running',
      attachment: 'writer', generation: 1, input: '', commands: [], lines: [{ id: prototypeId(), stream: 'system', text: `交互 shell 已在 ${binding.root} 打开（模拟）。` }] };
    return { ...t, terminals: [...t.terminals, session], selectedTerminalId: session.id };
  }
  if (op.kind === 'terminal-command' && s) {
    let cwd = s.cwd, output = '', exitCode: number | undefined = 0, serviceUrl: string | undefined;
    if (op.text === 'pwd') output = cwd;
    else if (/^cd\s+/.test(op.text)) {
      const path = op.text.replace(/^cd\s+/, '');
      const stack = (path.startsWith('/') ? path : `${cwd}/${path}`).split('/');
      const parts: string[] = [];
      for (const part of stack) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); }
      const next = `/${parts.join('/')}`;
      if (!insideRoot(next, s.root)) { output = `目录 ${next} 不在会话工作根 ${s.root} 内。`; exitCode = 1; }
      else { cwd = next; output = `cwd → ${cwd}（模拟目录）`; }
    } else if (/^echo\s+/.test(op.text)) output = op.text.slice(5);
    else if (/^pnpm (test|run test)/.test(op.text)) { exitCode = /fail/.test(op.text) ? 1 : 0; output = exitCode ? 'FAIL login-return › keeps current route（模拟）' : '7 tests passed · login-return（模拟）'; }
    else if (/^pnpm (dev|run dev)/.test(op.text)) { output = '开发服务运行中（模拟）'; serviceUrl = 'http://127.0.0.1:5173/'; exitCode = undefined; }
    else if (op.text === 'exit') output = '交互 shell 已退出（模拟）。';
    else { output = '原型没有执行这个命令。可演练 pwd、cd、echo、pnpm test、pnpm dev、exit。'; exitCode = 127; }
    const command: TerminalCommand = { id: prototypeId(), text: op.text, cwd: s.cwd, output, exitCode, serviceUrl, status: serviceUrl ? 'running' : 'exited' };
    return terminal(t, s.id, current => ({ ...current, cwd, input: '', status: op.text === 'exit' ? 'exited' : 'running',
      commands: [...current.commands, command], lines: [...current.lines, { id: prototypeId(), stream: 'stdin', text: op.text },
        { id: prototypeId(), stream: exitCode && exitCode !== 0 ? 'stderr' : 'stdout', text: output }] }));
  }
  if (op.kind === 'browser-open') {
    const tab = newTab(op.url), previous = t.browser;
    return { ...t, browser: { id: previous?.status === 'active' ? previous.id : prototypeId(), location: previous?.status === 'active' ? previous.location : binding.location, status: 'active', lease: 'agent',
      tabs: previous?.status === 'active' ? [...previous.tabs, tab] : [tab], selectedId: tab.id, observations: previous?.observations ?? [],
      refDraft: '', fillDraft: '', feedback: '', problem: undefined } };
  }
  if (op.kind === 'browser-navigate') return changeTab(t, op.tabId, current => ({ ...current, url: op.url, address: op.url,
    history: op.historyIndex !== undefined ? current.history : [...current.history.slice(0, current.historyIndex + 1), op.url],
    historyIndex: op.historyIndex ?? current.historyIndex + 1,
    generation: current.generation + 1, loggedIn: false, needsObservation: true }));
  if (op.kind === 'browser-observe') return observed(t, op.tabId);
  return op.kind === 'browser-fill' || op.kind === 'browser-click' ? changeTab(t, op.tabId, current => ({
    ...current, ...(op.kind === 'browser-fill' ? { input: op.value ?? '' } : { loggedIn: true }),
    generation: current.generation + 1, needsObservation: true })) : t;
}
export function terminalSignal(t: Task, id: string): Task {
  return terminal(t, id, s => s.status !== 'running' || s.attachment !== 'writer' ? s : ({ ...s, commands: s.commands.map(c => c.status === 'running'
    ? { ...c, status: 'exited', exitCode: 130, output: `${c.output}\n用户停止（模拟）。` } : c),
    lines: [...s.lines, { id: prototypeId(), stream: 'system', text: '^C · 服务已停止（模拟）' }] }));
}
export function runtimePermissionContinuation(t: Task, request: PermissionRequest): Task {
  return request.runtimeOperation ? performRuntime(t, request.runtimeOperation) : t;
}
export function runtimeLabel(t: Task): string {
  return `${locationLabels[t.authority?.location ?? t.execution.location]} · ${t.authority?.root ?? t.workRoot}`;
}
