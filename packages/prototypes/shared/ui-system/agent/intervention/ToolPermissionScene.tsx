import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCheck,
  ClipboardList,
  FilePenLine,
  FilePlus2,
  FileText,
  Hand,
  OctagonX,
  ShieldCheck,
  Square,
  Terminal,
  Timer,
  Zap,
} from 'lucide-react';
import { Button, Select } from '@peers-touch/ui';
import {
  choiceFromDigit,
  coverBatchSiblings as coverBatch,
  evaluateIntervention as evaluate,
  moveChoice,
  supportedModesForAdapter,
  type ChoiceId,
  type DecisionRecord,
  type Grant,
  type GrantScope,
  type PermissionMode,
} from './intervention-model';
import { buildScenario, settledToolRecord, type RuntimeId, type ScenarioId } from './fixtures';
import './intervention.css';

type Lang = 'zh' | 'en';

const COPY = {
  zh: {
    eyebrow: '工具授权干预（DM + CLI）',
    hint: '工具默认在场 · 多级授权 · 安全 fail-closed',
    dm: '直连模型 DM',
    cli: 'CLI Agent',
    dmBadge: 'DM · Station 策略权威',
    cliBadge: 'CLI · 官方权限桥接',
    batch: '批量审批',
    title: '工具审批',
    approveAll: '全部批准',
    once: '允许',
    onceHint: '仅本次调用',
    remember: '允许，且相似操作不再询问',
    rememberHint: '记住授权范围',
    reject: '拒绝并告诉 Agent 怎么做',
    rejectPlaceholder: '告诉 agent 你希望怎么做，例如：只改 src 目录，先跑测试',
    session: '本会话',
    workspace: '此文件夹长期',
    stop: '停止',
    auto: '切换到自动批准',
    submit: '提交',
    submitHint: 'Enter 提交 · 1/2/3 选择 · ↑↓ 移动',
    root: '工作区根',
    chars: '{{n}} 字符',
    timeout: '超时 {{n}}s',
    env: '环境',
    matches: '同路径匹配 {{n}} 处',
    oorTitle: '越出工作区根',
    oorDesc: '该路径不在已激活根 {{root}} 内。任何模式或授权都不会扩大根边界；本次最多允许只读一次。',
    blTitle: '命中安全黑名单 · 已硬拦截',
    blDesc: '{{rule}}。该动作在任何模式与授权下都不可放行，也不提供“记住”。',
    covered: '“不再询问”已自动覆盖同批 {{n}} 个相似调用',
    onceDone: '已允许本次调用',
    remembered: '已记住（{{scope}}）',
    rejected: '已拒绝并把理由回灌给 Agent',
    stopped: '已停止本轮后续动作',
    modeLabel: '权限模式',
    modeAsk: '询问',
    modeAskDesc: '每次编辑 / 命令前都询问',
    modeEdits: '编辑自动',
    modeEditsDesc: '编辑放行，命令仍询问（推荐）',
    modeTrust: '信任工作区',
    modeTrustDesc: '编辑与白名单命令自动',
    modePlan: '只读计划',
    modePlanDesc: '计划批准前只读，写入被拒',
    modeUnavailable: '当前运行时无法强制该档位',
    modeSwitched: '已切换模式：{{mode}}',
    harness: 'P0 标本控制（非产品 UI）',
    scenario: '场景',
    runtime: '运行时',
    batchSize: '批量',
    lang: '语言',
    theme: '主题',
    hide: '隐藏控制',
    note: '原型仅模拟决策，不执行真实工具。',
    reset: '重置演示',
  },
  en: {
    eyebrow: 'Tool permission intervention (DM + CLI)',
    hint: 'Tools present by default · layered grants · fail-closed',
    dm: 'Direct model',
    cli: 'CLI Agent',
    dmBadge: 'DM · Station policy authority',
    cliBadge: 'CLI · official permission bridge',
    batch: 'Batch review',
    title: 'Tool approval',
    approveAll: 'Approve all',
    once: 'Allow',
    onceHint: 'This call only',
    remember: 'Allow and stop asking for similar actions',
    rememberHint: 'Remember the grant scope',
    reject: 'Reject and tell the agent what to do',
    rejectPlaceholder: 'Tell the agent how to proceed, e.g. only edit src/, run tests first',
    session: 'This session',
    workspace: 'This folder, long-term',
    stop: 'Stop',
    auto: 'Switch to auto-approve',
    submit: 'Submit',
    submitHint: 'Enter submit · 1/2/3 choose · ↑↓ move',
    root: 'Workspace root',
    chars: '{{n}} chars',
    timeout: 'timeout {{n}}s',
    env: 'Env',
    matches: '{{n}} matches in this file',
    oorTitle: 'Outside workspace root',
    oorDesc: 'This path is outside activated root {{root}}. No mode or grant widens the root; at most one read-only pass.',
    blTitle: 'Security blacklist hit · hard blocked',
    blDesc: '{{rule}}. Never allowed by any mode or grant; “remember” is unavailable.',
    covered: '“Stop asking” auto-covered {{n}} similar sibling call(s)',
    onceDone: 'Allowed for this call',
    remembered: 'Remembered ({{scope}})',
    rejected: 'Rejected; reason fed back to the agent',
    stopped: 'Stopped the rest of this turn',
    modeLabel: 'Permission mode',
    modeAsk: 'Ask',
    modeAskDesc: 'Ask before every edit / command',
    modeEdits: 'Accept edits',
    modeEditsDesc: 'Edits auto, commands ask (recommended)',
    modeTrust: 'Trust workspace',
    modeTrustDesc: 'Edits and allowlisted commands auto',
    modePlan: 'Plan (read-only)',
    modePlanDesc: 'Read-only until the plan is approved',
    modeUnavailable: 'This runtime cannot enforce this mode',
    modeSwitched: 'Mode switched: {{mode}}',
    harness: 'P0 specimen controls (not product UI)',
    scenario: 'Scenario',
    runtime: 'Runtime',
    batchSize: 'Batch',
    lang: 'Language',
    theme: 'Theme',
    hide: 'Hide controls',
    note: 'Prototype simulates decisions only; no real tools run.',
    reset: 'Reset demo',
  },
} as const;

type CopyKey = keyof typeof COPY.zh;

function t(lang: Lang, key: CopyKey, vars?: Record<string, string | number>): string {
  const template = COPY[lang][key] ?? key;
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    vars[name] === undefined ? `{{${name}}}` : String(vars[name]));
}

const SCENARIOS: ScenarioId[] = ['write', 'edit', 'shell', 'outofroot', 'blacklist', 'batch'];
const MODE_META: Array<{ id: PermissionMode; icon: typeof Hand; title: CopyKey; desc: CopyKey }> = [
  { id: 'ask', icon: Hand, title: 'modeAsk', desc: 'modeAskDesc' },
  { id: 'acceptEdits', icon: FilePenLine, title: 'modeEdits', desc: 'modeEditsDesc' },
  { id: 'trustedWorkspace', icon: ShieldCheck, title: 'modeTrust', desc: 'modeTrustDesc' },
  { id: 'plan', icon: ClipboardList, title: 'modePlan', desc: 'modePlanDesc' },
];

function initialParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

export function ToolPermissionScene() {
  const params = useMemo(initialParams, []);
  const [lang, setLang] = useState<Lang>(params.get('lang') === 'en' ? 'en' : 'zh');
  const [runtime, setRuntime] = useState<RuntimeId>(params.get('runtime') === 'cli' ? 'cli' : 'dm');
  const [scenario, setScenario] = useState<ScenarioId>(
    (SCENARIOS.includes(params.get('scenario') as ScenarioId) ? params.get('scenario') as ScenarioId : 'write'),
  );
  const [batchSize, setBatchSize] = useState(Number(params.get('batch') ?? 3) || 3);
  const [chromeHidden, setChromeHidden] = useState(params.get('chrome') === 'off');

  const fixture = useMemo(() => buildScenario(scenario, runtime, batchSize), [scenario, runtime, batchSize]);

  const [mode, setMode] = useState<PermissionMode>(fixture.mode);
  const [decisions, setDecisions] = useState<Record<string, DecisionRecord>>({});
  const [grants, setGrants] = useState<Grant[]>([]);
  const [activeId, setActiveId] = useState(fixture.requests[0]?.id ?? '');
  const [selected, setSelected] = useState<ChoiceId>(params.get('sel') === 'reject' ? 'reject' : 'once');
  const [scope, setScope] = useState<Exclude<GrantScope, 'ONCE'>>('SESSION');
  const [reason, setReason] = useState('');
  const [stopped, setStopped] = useState(false);
  const [notice, setNotice] = useState<{ key: CopyKey; vars?: Record<string, string | number>; tone?: 'success' | 'info' } | null>(null);

  useEffect(() => {
    const next = buildScenario(scenario, runtime, batchSize);
    setMode(next.mode);
    setDecisions({});
    setGrants([]);
    setActiveId(next.requests[0]?.id ?? '');
    setSelected(params.get('sel') === 'reject' ? 'reject' : 'once');
    setScope('SESSION');
    setReason('');
    setStopped(false);
    setNotice(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario, runtime, batchSize]);

  const active = fixture.requests.find((item) => item.id === activeId) ?? fixture.requests[0];
  const adapter = active?.adapter ?? 'direct-model';
  const supportedModes = new Set(supportedModesForAdapter(adapter));
  const pending = fixture.requests.filter((item) => !decisions[item.id]);
  const allDone = pending.length === 0;
  const activeDecision = active ? decisions[active.id] : undefined;
  const isHardBlock = active?.risk === 'blacklist';
  const copy = (key: CopyKey, vars?: Record<string, string | number>) => t(lang, key, vars);

  const syncParam = (key: string, value: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set(key, value);
    window.history.replaceState(null, '', url);
  };

  const advance = (next: Record<string, DecisionRecord>, fromId: string) => {
    const index = fixture.requests.findIndex((item) => item.id === fromId);
    const after = fixture.requests.slice(index + 1).find((item) => !next[item.id]);
    const remaining = fixture.requests.filter((item) => !next[item.id] && item.id !== fromId);
    const target = after ?? remaining[0];
    setActiveId(target?.id ?? fromId);
    setSelected('once');
    setReason('');
  };

  const resolveOnce = () => {
    if (!active || decisions[active.id]) return;
    const next = { ...decisions, [active.id]: { requestId: active.id, outcome: 'allow' as const, scope: 'ONCE' as const } };
    setDecisions(next);
    setNotice({ key: 'onceDone' });
    advance(next, active.id);
  };

  const resolveRemember = (rememberScope: Exclude<GrantScope, 'ONCE'>) => {
    if (!active || decisions[active.id]) return;
    const coverage = coverBatch(fixture.requests, { requestId: active.id, scope: rememberScope }, grants);
    const own: DecisionRecord = { requestId: active.id, outcome: 'allow', scope: rememberScope };
    const next = { ...decisions, [active.id]: own, ...coverage.decisions };
    setGrants(coverage.grants);
    setDecisions(next);
    setNotice(coverage.coveredIds.length
      ? { key: 'covered', vars: { n: coverage.coveredIds.length } }
      : { key: 'remembered', vars: { scope: rememberScope === 'SESSION' ? copy('session') : copy('workspace') } });
    advance(next, active.id);
  };

  const resolveReject = (text: string) => {
    if (!active || decisions[active.id]) return;
    const next = { ...decisions, [active.id]: { requestId: active.id, outcome: 'deny' as const, reason: text || undefined } };
    setDecisions(next);
    setNotice({ key: 'rejected', tone: 'info' });
    advance(next, active.id);
  };

  const approveAll = () => {
    const next = { ...decisions };
    let count = 0;
    for (const request of fixture.requests) {
      if (next[request.id]) continue;
      const verdict = evaluate(request, { mode, grants });
      next[request.id] = verdict === 'deny'
        ? { requestId: request.id, outcome: 'deny' }
        : { requestId: request.id, outcome: 'allow', scope: 'ONCE' };
      if (verdict !== 'deny') count += 1;
    }
    setDecisions(next);
    setNotice({ key: 'approveAll', vars: { n: count } });
  };

  const changeMode = (nextMode: PermissionMode) => {
    if (!supportedModes.has(nextMode)) return;
    setMode(nextMode);
    syncParam('mode', nextMode);
    const next = { ...decisions };
    for (const request of fixture.requests) {
      if (next[request.id]) continue;
      const verdict = evaluate(request, { mode: nextMode, grants });
      if (verdict === 'allow') next[request.id] = { requestId: request.id, outcome: 'allow', scope: 'ONCE', modeAfter: nextMode };
      else if (verdict === 'deny') next[request.id] = { requestId: request.id, outcome: 'deny', modeAfter: nextMode };
    }
    setDecisions(next);
    setNotice({ key: 'modeSwitched', vars: { mode: copy(MODE_META.find((m) => m.id === nextMode)!.title) } });
  };

  const submit = () => {
    if (!active) return;
    if (active.risk === 'blacklist') {
      resolveReject('blocked by security policy');
      return;
    }
    if (selected === 'once') resolveOnce();
    else if (selected === 'remember') resolveRemember(scope);
    else resolveReject(reason.trim());
  };

  const onBarKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || target?.isContentEditable) return;
    // Let focused real buttons own Enter/Space activation; the section hotkeys
    // still handle digits and arrows.
    if (tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return;
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); setSelected(moveChoice(selected, 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setSelected(moveChoice(selected, -1)); }
    else {
      const digit = choiceFromDigit(event.key);
      if (digit) { event.preventDefault(); setSelected(digit); }
    }
  };

  const reset = () => {
    setDecisions({}); setGrants([]); setActiveId(fixture.requests[0]?.id ?? '');
    setSelected('once'); setReason(''); setStopped(false); setNotice(null);
  };

  const modeOptions = MODE_META.map((m) => {
    const Icon = m.icon;
    const enabled = supportedModes.has(m.id);
    return {
      value: m.id,
      disabled: !enabled,
      leading: <Icon size={15} />,
      label: (
        <span>
          <span style={{ display: 'block', fontWeight: 650 }}>{copy(m.title)}</span>
          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--pt-secondary,#5d6368)' }}>
            {copy(m.desc)}{enabled ? '' : ` · ${copy('modeUnavailable')}`}
          </span>
        </span>
      ),
    };
  });

  return (
    <div className="pa-iv" data-pt-tool-permission-scene data-worktree="feat/tool-permission-longterm">
      {!chromeHidden ? (
        <div className="pa-iv-harness" data-pt-harness>
          <strong>{copy('harness')}</strong>
          <label>{copy('scenario')}
            <select value={scenario} data-pt-harness-scenario onChange={(e) => { const v = e.target.value as ScenarioId; setScenario(v); syncParam('scenario', v); }}>
              {SCENARIOS.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
          <label>{copy('runtime')}
            <select value={runtime} onChange={(e) => { const v = e.target.value as RuntimeId; setRuntime(v); syncParam('runtime', v); }}>
              <option value="dm">DM</option>
              <option value="cli">CLI (TRAE)</option>
            </select>
          </label>
          <label>{copy('batchSize')}
            <select value={batchSize} onChange={(e) => setBatchSize(Number(e.target.value))}>
              <option value={2}>2</option><option value={3}>3</option><option value={4}>4</option>
            </select>
          </label>
          <label>{copy('lang')}
            <select value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              <option value="zh">中文</option><option value="en">EN</option>
            </select>
          </label>
          <Button actionId="tool-permission.harness.hide" density="compact" emphasis="quiet" onActivate={() => setChromeHidden(true)}>{copy('hide')}</Button>
          <span style={{ fontSize: 11, color: 'var(--pt-muted,#8a9096)' }}>{copy('note')}</span>
        </div>
      ) : null}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 920, width: '100%', margin: '0 auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ alignSelf: 'flex-end', maxWidth: '80%', background: 'var(--pt-primary,#1a1d20)', color: 'var(--pt-onPrimary,#fff)', padding: '10px 15px', borderRadius: '16px 16px 6px 16px', fontSize: 14 }}>
            帮我把授权判定与批量覆盖落到 permission 模块，并跑一下相关测试。
          </div>
          <div style={{ alignSelf: 'flex-start', maxWidth: '86%', background: 'var(--pt-surface,#fff)', border: '1px solid var(--pt-border,rgba(22,26,24,.1))', padding: '10px 15px', borderRadius: '16px 16px 16px 6px', fontSize: 14 }}>
            <div style={{ fontSize: 11, color: 'var(--pt-muted,#8a9096)', marginBottom: 3 }}>Peer · {runtime === 'dm' ? 'DM native tools' : 'TRAE CLI bridge'}</div>
            我会先新增纯判定内核，再并行修改同目录文件；涉及命令执行时会请你确认。
          </div>
          <div className="pa-iv-card" style={{ boxShadow: 'none' }} data-pt-tool-record>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 13px', fontSize: 12.5, color: 'var(--pt-secondary,#5d6368)', flexWrap: 'wrap' }}>
              <ShieldCheck size={15} style={{ color: 'var(--pt-success,#1f7d52)' }} />
              <span style={{ fontFamily: 'var(--pt-mono,monospace)', fontSize: 12, color: 'var(--pt-text,#171a1c)' }}>{settledToolRecord.tool}</span>
              <span title={settledToolRecord.path} style={{ color: 'var(--pt-muted,#8a9096)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: '1 1 auto' }}>{settledToolRecord.path}</span>
              <span style={{ fontFamily: 'var(--pt-mono,monospace)', fontWeight: 700, whiteSpace: 'nowrap' }}><span style={{ color: 'var(--pt-success,#1f7d52)' }}>+{settledToolRecord.added}</span> <span style={{ color: 'var(--pt-danger,#c0392f)' }}>−{settledToolRecord.removed}</span></span>
            </div>
          </div>
        </div>

        <section className="pa-iv-card" data-pt-intervention-bar data-batch-size={fixture.requests.length} onKeyDown={onBarKeyDown} aria-label={copy('title')}>
          <header className="pa-iv-head">
            <span className="pa-iv-title">
              {isHardBlock ? <OctagonX size={16} style={{ color: 'var(--pt-danger,#c0392f)' }} /> : <Hand size={16} />}
              {fixture.requests.length > 1 ? copy('batch') : copy('title')}
            </span>
            {fixture.requests.length > 1 ? (
              <div className="pa-iv-tabs" role="tablist" aria-label={copy('batch')} data-pt-intervention-tabs>
                {fixture.requests.map((item) => {
                  const decision = decisions[item.id];
                  return (
                    <button key={item.id} type="button" role="tab" aria-selected={item.id === active.id}
                      data-pt-intervention-tab={item.ordinal} data-tab-id={item.id}
                      className={`pa-iv-tab${decision?.coveredByRequestId ? ' is-covered' : ''}`}
                      onClick={() => { setActiveId(item.id); setSelected('once'); setReason(''); }}>
                      {item.ordinal}{decision ? <CheckCheck size={12} /> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <span className="pa-iv-head-spacer" />
            <span className={`pa-iv-badge${active?.runtime === 'EXTERNAL_CLI' ? ' pa-iv-badge--cli' : ''}`} data-pt-intervention-runtime={active?.runtime}>
              {active?.runtime === 'EXTERNAL_CLI' ? copy('cliBadge') : copy('dmBadge')}
            </span>
            <Select<PermissionMode>
              label={copy('modeLabel')}
              value={mode}
              options={modeOptions}
              appearance="ghost"
              density="compact"
              onValueChange={(v) => v && changeMode(v as PermissionMode)}
            />
            {fixture.requests.length > 1 && !allDone ? (
              <Button actionId="tool-permission.approve-all" emphasis="primary" density="compact" onActivate={approveAll}>
                <CheckCheck size={14} /> {copy('approveAll')} ({pending.length})
              </Button>
            ) : null}
          </header>

          {notice ? (
            <div className={`pa-iv-status${notice.tone === 'info' ? ' pa-iv-status--info' : ''}`} role="status" aria-live="polite" data-pt-intervention-status>
              {notice.tone === 'info' ? <Ban size={14} /> : <CheckCheck size={14} />}
              {copy(notice.key, notice.vars)}
            </div>
          ) : null}

          {allDone ? (
            <div className="pa-iv-done" data-pt-intervention-done>
              <CheckCheck size={22} style={{ color: 'var(--pt-success,#1f7d52)' }} />
              <div>{copy('onceDone')}</div>
              <Button actionId="tool-permission.reset-done" density="compact" onActivate={reset} data-pt-intervention-reset>↻ {copy('reset')}</Button>
            </div>
          ) : activeDecision ? (
            <div className="pa-iv-done" data-pt-intervention-decided>
              <CheckCheck size={20} style={{ color: 'var(--pt-success,#1f7d52)' }} />
              <div>{activeDecision.outcome === 'allow' ? copy('onceDone') : copy('rejected')}</div>
            </div>
          ) : stopped ? (
            <div className="pa-iv-done" data-pt-intervention-stopped>
              <Square size={20} style={{ color: 'var(--pt-muted,#8a9096)' }} />
              <div>{copy('stopped')}</div>
              <Button actionId="tool-permission.reset-stopped" density="compact" onActivate={reset}>↻ {copy('reset')}</Button>
            </div>
          ) : active ? (
            <>
              <InterventionBody request={active} copy={copy} />
              {isHardBlock ? (
                <div className="pa-iv-footer">
                  <span className="pa-iv-spacer" />
                  <Button actionId="tool-permission.stop" emphasis="quiet" onActivate={() => setStopped(true)} data-pt-intervention-stop>
                    <Square size={14} /> {copy('stop')}
                  </Button>
                  <Button actionId="tool-permission.reject-hard" tone="danger" onActivate={submit} data-pt-intervention-reject-hard>
                    <Ban size={14} /> {copy('reject')}
                  </Button>
                </div>
              ) : (
                <>
                  <ChoiceRows
                    selected={selected} scope={scope} reason={reason} requestRememberable={active.rememberable}
                    scopeOptions={active.scopeOptions} copy={copy}
                    onSelect={setSelected} onScope={setScope} onReason={setReason}
                    onQuickOnce={resolveOnce} onQuickRemember={() => resolveRemember(scope)} onSubmit={submit}
                  />
                  <div className="pa-iv-footer">
                    <Button actionId="tool-permission.stop" emphasis="quiet" onActivate={() => setStopped(true)} data-pt-intervention-stop>
                      <Square size={14} /> {copy('stop')}
                    </Button>
                    <Button actionId="tool-permission.auto" onActivate={() => { setMode((m) => (active.family === 'shell' ? 'trustedWorkspace' : 'acceptEdits')); }} data-pt-intervention-auto>
                      <Zap size={14} /> {copy('auto')}
                    </Button>
                    <span className="pa-iv-footer-hint">{copy('submitHint')}</span>
                    <span className="pa-iv-spacer" />
                    <Button actionId="tool-permission.submit" emphasis="primary" onActivate={submit} data-pt-intervention-submit>
                      {copy('submit')} <span style={{ opacity: 0.7, fontFamily: 'var(--pt-mono,monospace)' }}>↵</span>
                    </Button>
                  </div>
                </>
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}

/* ---- Body rendering ---- */

function InterventionBody({ request: r, copy }: { request: ReturnType<typeof buildScenario>['requests'][number]; copy: (k: CopyKey, v?: Record<string, string | number>) => string }) {
  if (r.risk === 'blacklist') {
    return (
      <div className="pa-iv-body">
        <div className="pa-iv-warning pa-iv-warning--danger" role="alert" data-pt-intervention-blacklist>
          <OctagonX className="pa-iv-warning-icon" size={18} />
          <div>
            <div className="pa-iv-warning-title">{copy('blTitle')}</div>
            <div className="pa-iv-warning-desc">{copy('blDesc', { rule: r.blacklistRule ?? 'security-blacklist' })}</div>
          </div>
        </div>
        {r.command ? <ShellCommand r={r} copy={copy} /> : null}
      </div>
    );
  }
  return (
    <div className="pa-iv-body" data-pt-intervention-body={r.body}>
      {r.risk === 'out-of-root' ? (
        <div className="pa-iv-warning pa-iv-warning--warning" role="alert" data-pt-intervention-out-of-root>
          <AlertTriangle className="pa-iv-warning-icon" size={18} />
          <div>
            <div className="pa-iv-warning-title">{copy('oorTitle')}</div>
            <div className="pa-iv-warning-desc">{copy('oorDesc', { root: r.root })}</div>
          </div>
        </div>
      ) : null}
      {r.body === 'shell' ? <ShellCommand r={r} copy={copy} /> : <FilePath r={r} copy={copy} />}
      {r.preview ? <Preview lines={r.preview} /> : null}
      {r.diff ? (
        <div className="pa-iv-diff" data-pt-intervention-diff>
          <div className="pa-iv-diff-head">
            <span>{r.diff.hunks[0]?.header}</span>
            <span className="pa-iv-diff-stat"><span className="add">+{r.diff.added}</span><span className="del">−{r.diff.removed}</span></span>
          </div>
          {r.diff.hunks.flatMap((hunk) => hunk.lines.map((line, i) => (
            <div className={`pa-iv-diff-line pa-iv-diff-line--${line.type}`} key={`${hunk.header}-${i}`}>
              <span className="pa-iv-diff-gutter">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
              <span>{line.text}</span>
            </div>
          )))}
        </div>
      ) : null}
      {r.matchCount && r.matchCount > 1 ? (
        <span className="pa-iv-chip" data-pt-intervention-match-count><AlertTriangle size={12} />{copy('matches', { n: r.matchCount })}</span>
      ) : null}
    </div>
  );
}

function FilePath({ r, copy }: { r: ReturnType<typeof buildScenario>['requests'][number]; copy: (k: CopyKey, v?: Record<string, string | number>) => string }) {
  const Icon = r.body === 'edit' ? FilePenLine : r.body === 'read' ? FileText : FilePlus2;
  return (
    <>
      <div className="pa-iv-crumbs" data-pt-intervention-path>
        <Icon size={14} style={{ color: 'var(--pt-accent,#2f6a50)' }} />
        {(r.breadcrumb ?? []).map((c, i, arr) => (
          <span key={`${c}-${i}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <span className={i === arr.length - 1 ? 'pa-iv-crumb--file' : 'pa-iv-crumb'}>{c}</span>
            {i < arr.length - 1 ? <span className="pa-iv-sep">›</span> : null}
          </span>
        ))}
      </div>
      <div className="pa-iv-meta">
        <span className="pa-iv-chip">{copy('root')}: <code>{r.root}</code></span>
        {typeof r.charCount === 'number' ? <span className="pa-iv-chip">{copy('chars', { n: r.charCount })}</span> : null}
      </div>
    </>
  );
}

function ShellCommand({ r, copy }: { r: ReturnType<typeof buildScenario>['requests'][number]; copy: (k: CopyKey, v?: Record<string, string | number>) => string }) {
  return (
    <>
      <div className="pa-iv-cmd" data-pt-intervention-command>
        <Terminal size={15} style={{ color: 'var(--pt-accent,#2f6a50)' }} />
        <span className="pa-iv-cmd-prompt">$</span>
        <code>{r.command}</code>
      </div>
      <div className="pa-iv-meta">
        {typeof r.timeoutSec === 'number' ? <span className="pa-iv-chip"><Timer size={12} />{copy('timeout', { n: r.timeoutSec })}</span> : null}
        {r.allowlisted ? <span className="pa-iv-chip" style={{ color: 'var(--pt-success,#1f7d52)' }}>allowlist</span> : null}
        {r.env?.length ? <span className="pa-iv-chip">{copy('env')}{r.env.map(([k, v]) => <code key={k}>{k}={v}</code>)}</span> : null}
      </div>
    </>
  );
}

function Preview({ lines }: { lines: string[] }) {
  return (
    <pre className="pa-iv-preview" data-pt-intervention-preview>
      {lines.map((line, i) => <span className="ln" key={i}>{highlight(line)}</span>)}
    </pre>
  );
}

function highlight(line: string) {
  const commentAt = line.indexOf('//');
  const code = commentAt >= 0 ? line.slice(0, commentAt) : line;
  const comment = commentAt >= 0 ? line.slice(commentAt) : '';
  const parts = code.split(/('(?:[^'\\]|\\.)*'|\b(?:import|from|export|function|const|return|if|type)\b)/g);
  return (<>{parts.map((p, i) => {
    if (/^'.*'$/.test(p)) return <span className="pa-iv-tok-str" key={i}>{p}</span>;
    if (/^(import|from|export|function|const|return|if|type)$/.test(p)) return <span className="pa-iv-tok-key" key={i}>{p}</span>;
    return <span key={i}>{p}</span>;
  })}{comment ? <span style={{ color: 'var(--pt-muted,#8a9096)' }}>{comment}</span> : null}</>);
}

/* ---- Numbered choice rows ---- */

function ChoiceRows(props: {
  selected: ChoiceId; scope: Exclude<GrantScope, 'ONCE'>; reason: string;
  requestRememberable: boolean; scopeOptions: GrantScope[];
  copy: (k: CopyKey, v?: Record<string, string | number>) => string;
  onSelect: (c: ChoiceId) => void; onScope: (s: Exclude<GrantScope, 'ONCE'>) => void;
  onReason: (r: string) => void; onQuickOnce: () => void; onQuickRemember: () => void; onSubmit: () => void;
}) {
  const { copy: c } = props;
  const showRemember = props.requestRememberable && props.scopeOptions.includes('SESSION');
  return (
    <div className="pa-iv-choices" role="radiogroup" aria-label={c('title')} data-pt-intervention-choices>
      <div role="radio" aria-checked={props.selected === 'once'} tabIndex={0} data-pt-intervention-choice="once"
        className="pa-iv-choice" onClick={props.onQuickOnce} onMouseEnter={() => props.onSelect('once')}>
        <span className="pa-iv-num">1</span>
        <span className="pa-iv-main"><span className="pa-iv-label">{c('once')}</span><span className="pa-iv-hint" style={{ display: 'block' }}>{c('onceHint')}</span></span>
      </div>
      {showRemember ? (
        <div role="radio" aria-checked={props.selected === 'remember'} tabIndex={0} data-pt-intervention-choice="remember"
          className="pa-iv-choice" onClick={props.onQuickRemember} onMouseEnter={() => props.onSelect('remember')}>
          <span className="pa-iv-num">2</span>
          <span className="pa-iv-main">
            <span className="pa-iv-label">{c('remember')}</span>
            <span className="pa-iv-hint" style={{ display: 'block' }}>{c('rememberHint')}</span>
            <span className="pa-iv-scope" role="group" onClick={(e) => e.stopPropagation()}>
              {(['SESSION', 'WORKSPACE'] as const).map((candidate) => (
                <button key={candidate} type="button" data-pt-intervention-scope={candidate}
                  aria-pressed={props.scope === candidate} disabled={!props.scopeOptions.includes(candidate)}
                  onClick={(e) => { e.stopPropagation(); props.onScope(candidate); }}>
                  {candidate === 'SESSION' ? c('session') : c('workspace')}
                </button>
              ))}
            </span>
          </span>
        </div>
      ) : null}
      <div role="radio" aria-checked={props.selected === 'reject'} tabIndex={0} data-pt-intervention-choice="reject"
        className="pa-iv-choice" onClick={() => props.onSelect('reject')} onMouseEnter={() => props.onSelect('reject')}>
        <span className="pa-iv-num">3</span>
        <span className="pa-iv-main">
          <span className="pa-iv-label">{c('reject')}</span>
          {props.selected === 'reject' ? (
            <textarea className="pa-iv-reason" data-pt-intervention-reason value={props.reason}
              placeholder={c('rejectPlaceholder')} autoFocus
              onChange={(e) => props.onReason(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); props.onSubmit(); } }} />
          ) : null}
        </span>
      </div>
    </div>
  );
}

export default ToolPermissionScene;
