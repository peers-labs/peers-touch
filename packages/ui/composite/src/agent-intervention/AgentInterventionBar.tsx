import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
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
} from './icons';
import { Button, Select } from '@peers-touch/ui';
import {
  choiceFromDigit,
  moveChoice,
  supportedModesForAdapter,
  type ChoiceId,
  type GrantScope,
  type InterventionRequest,
  type PermissionMode,
} from './intervention-policy';
import {
  formatCopy,
  resolveCopy,
  type InterventionCopyKey,
  type InterventionLang,
  type InterventionTranslator,
} from './i18n';
import './agent-intervention.css';

export interface AgentInterventionDecision {
  choice: ChoiceId;
  scope: Exclude<GrantScope, 'ONCE'>;
  reason: string;
}

export interface AgentInterventionBarProps {
  request: InterventionRequest;
  mode: PermissionMode;
  onModeChange?: (mode: PermissionMode) => void;
  lang?: InterventionLang;
  copy?: Partial<ReturnType<typeof resolveCopy>>;
  /**
   * Host translator (react-i18next `t` wrapper). Receives the composite's
   * stable copy key and interpolation vars. Explicit `copy` overrides win;
   * without a translator the built-in zh/en dictionary is used.
   */
  t?: InterventionTranslator;
  /** Fired when the user submits a choice (row click / Enter). Host adjudicates. */
  onDecision?: (decision: AgentInterventionDecision) => void;
  onStop?: () => void;
  onAutoApprove?: () => void;
  className?: string;
}

const MODE_ORDER: PermissionMode[] = ['ask', 'acceptEdits', 'trustedWorkspace', 'plan'];

export function AgentInterventionBar({
  request,
  mode,
  onModeChange,
  lang = 'zh',
  copy: copyOverride,
  t: translator,
  onDecision,
  onStop,
  onAutoApprove,
  className,
}: AgentInterventionBarProps) {
  // Built-in dictionary merged with explicit `copy` overrides stays the
  // fallback. A host translator takes precedence per key; overrides always
  // win so callers can still patch individual strings.
  const mergedCopy = useMemo(() => resolveCopy(lang, copyOverride), [lang, copyOverride]);
  const translate = useCallback(
    (key: InterventionCopyKey, vars?: Record<string, string | number>): string => {
      const override = copyOverride?.[key];
      if (override !== undefined) return formatCopy(override, vars);
      if (translator) return translator(key, vars);
      return formatCopy(mergedCopy[key], vars);
    },
    [copyOverride, translator, mergedCopy],
  );
  const copy = useMemo(() => {
    if (!translator) return mergedCopy;
    const resolved = {} as ReturnType<typeof resolveCopy>;
    for (const key of Object.keys(mergedCopy) as InterventionCopyKey[]) {
      resolved[key] = translate(key);
    }
    return resolved;
  }, [translator, mergedCopy, translate]);
  const [selected, setSelected] = useState<ChoiceId>('once');
  const [scope, setScope] = useState<Exclude<GrantScope, 'ONCE'>>('SESSION');
  const [reason, setReason] = useState('');

  const hardBlock = request.risk === 'blacklist';
  const supportedModes = useMemo(
    () => new Set(supportedModesForAdapter(request.adapter)),
    [request.adapter],
  );
  const rememberable = request.rememberable && request.scopeOptions.includes('SESSION');
  const availableScopes = (['SESSION', 'WORKSPACE'] as const).filter((scope) =>
    request.scopeOptions.includes(scope),
  );

  const submit = (choice: ChoiceId = selected) => {
    onDecision?.({ choice, scope, reason: reason.trim() });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT' || target?.isContentEditable) return;
    if (tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((current) => moveChoice(current, 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((current) => moveChoice(current, -1));
    } else {
      const digit = choiceFromDigit(event.key);
      if (digit) {
        event.preventDefault();
        setSelected(digit);
      }
    }
  };

  const modeOptions = MODE_ORDER.map((candidate) => {
    const enabled = supportedModes.has(candidate);
    const meta = modeMeta(candidate, copy);
    return {
      value: candidate,
      disabled: !enabled,
      leading: <meta.icon size={15} />,
      label: (
        <span>
          <span style={{ display: 'block', fontWeight: 650 }}>{meta.title}</span>
          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--pt-secondary,#5d6368)' }}>
            {meta.desc}
            {enabled ? '' : ` · ${copy.modeUnavailable}`}
          </span>
        </span>
      ),
    };
  });

  return (
    <div className={`ptc-iv${className ? ` ${className}` : ''}`} data-pt-agent-intervention>
      <section
        className="ptc-iv-card"
        data-pt-intervention-bar
        onKeyDown={onKeyDown}
        aria-label={copy.title}
      >
        <header className="ptc-iv-head">
          <span className="ptc-iv-title">
            {hardBlock ? <OctagonX size={14} /> : <Hand size={14} />}
            {copy.title}
          </span>
          <span
            className={`ptc-iv-badge${request.runtime === 'EXTERNAL_CLI' ? ' ptc-iv-badge--cli' : ''}`}
            data-pt-intervention-runtime={request.runtime}
          >
            {request.runtime === 'EXTERNAL_CLI' ? copy.cliBadge : copy.dmBadge}
          </span>
          <span className="ptc-iv-head-spacer" />
          {onModeChange ? (
            <Select<PermissionMode>
              aria-label={copy.modeLabel}
              value={mode}
              options={modeOptions}
              appearance="ghost"
              density="compact"
              onValueChange={(value) => value && onModeChange(value as PermissionMode)}
            />
          ) : null}
          {onStop ? (
            <Button
              actionId="agent-intervention.stop"
              emphasis="quiet"
              className="ptc-iv-stop"
              aria-label={copy.stop}
              onActivate={onStop}
            >
              <Square size={13} />
            </Button>
          ) : null}
        </header>

        <InterventionBody request={request} copy={copy} translate={translate} />

        {hardBlock ? (
          <div className="ptc-iv-footer">
            <span className="ptc-iv-spacer" />
            {onStop ? (
              <Button actionId="agent-intervention.stop" emphasis="quiet" onActivate={onStop}>
                <Square size={14} /> {copy.stop}
              </Button>
            ) : null}
            <Button
              actionId="agent-intervention.reject-hard"
              tone="danger"
              data-pt-intervention-reject-hard
              onActivate={() => onDecision?.({ choice: 'reject', scope, reason: 'blocked by security policy' })}
            >
              <Ban size={14} /> {copy.reject}
            </Button>
          </div>
        ) : (
          <>
            <div className="ptc-iv-choices" role="radiogroup" aria-label={copy.title}>
              <div
                role="radio"
                aria-checked={selected === 'once'}
                tabIndex={0}
                data-pt-intervention-choice="once"
                className="ptc-iv-choice"
                title={copy.onceHint}
                aria-label={`${copy.once} — ${copy.onceHint}`}
                onClick={() => submit('once')}
                onMouseEnter={() => setSelected('once')}
              >
                <span className="ptc-iv-num">1</span>
                <span className="ptc-iv-label">{copy.once}</span>
              </div>

              {rememberable ? (
                <div
                  role="radio"
                  aria-checked={selected === 'remember'}
                  tabIndex={0}
                  data-pt-intervention-choice="remember"
                  className="ptc-iv-choice ptc-iv-choice--remember"
                  title={copy.rememberHint}
                  aria-label={`${copy.remember} — ${copy.rememberHint}`}
                  onClick={() => submit('remember')}
                  onMouseEnter={() => setSelected('remember')}
                >
                  <span className="ptc-iv-num">2</span>
                  <span className="ptc-iv-label">{copy.remember}</span>
                  <span className="ptc-iv-scope" role="group" onClick={(e) => e.stopPropagation()}>
                    {availableScopes.map((candidate) => (
                      <button
                        key={candidate}
                        type="button"
                        data-pt-intervention-scope={candidate}
                        aria-pressed={scope === candidate}
                        onClick={(e) => {
                          e.stopPropagation();
                          setScope(candidate);
                        }}
                      >
                        {candidate === 'SESSION' ? copy.session : copy.workspace}
                      </button>
                    ))}
                  </span>
                </div>
              ) : null}

              <div
                role="radio"
                aria-checked={selected === 'reject'}
                tabIndex={0}
                data-pt-intervention-choice="reject"
                className="ptc-iv-choice"
                title={copy.rejectPlaceholder}
                aria-label={copy.reject}
                onClick={() => setSelected('reject')}
                onMouseEnter={() => setSelected('reject')}
              >
                <span className="ptc-iv-num">3</span>
                <span className="ptc-iv-label">{copy.reject}</span>
              </div>
            </div>

            {selected === 'reject' ? (
              <div className="ptc-iv-reason-row">
                <textarea
                  className="ptc-iv-reason"
                  data-pt-intervention-reason
                  value={reason}
                  autoFocus
                  rows={1}
                  placeholder={copy.rejectPlaceholder}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submit('reject');
                    }
                  }}
                />
              </div>
            ) : null}

            <div className="ptc-iv-footer">
              {onAutoApprove ? (
                <Button actionId="agent-intervention.auto" onActivate={onAutoApprove}>
                  <Zap size={14} /> {copy.auto}
                </Button>
              ) : null}
              <span className="ptc-iv-footer-hint">{copy.submitHint}</span>
              <span className="ptc-iv-spacer" />
              <Button
                actionId="agent-intervention.submit"
                emphasis="primary"
                onActivate={() => submit()}
                data-pt-intervention-submit
              >
                {copy.submit} <span className="ptc-iv-submit-key">↵</span>
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function modeMeta(mode: PermissionMode, copy: ReturnType<typeof resolveCopy>) {
  switch (mode) {
    case 'acceptEdits':
      return { icon: FilePenLine, title: copy.modeAcceptEdits, desc: copy.modeAcceptEditsDesc };
    case 'trustedWorkspace':
      return { icon: ShieldCheck, title: copy.modeTrusted, desc: copy.modeTrustedDesc };
    case 'plan':
      return { icon: ClipboardList, title: copy.modePlan, desc: copy.modePlanDesc };
    default:
      return { icon: Hand, title: copy.modeAsk, desc: copy.modeAskDesc };
  }
}

function InterventionBody({
  request: r,
  copy,
  translate,
}: {
  request: InterventionRequest;
  copy: ReturnType<typeof resolveCopy>;
  translate: (key: InterventionCopyKey, vars?: Record<string, string | number>) => string;
}) {
  if (r.risk === 'blacklist') {
    return (
      <div className="ptc-iv-body">
        <div className="ptc-iv-warning ptc-iv-warning--danger" role="alert" data-pt-intervention-blacklist>
          <OctagonX className="ptc-iv-warning-icon" size={18} />
          <div>
            <div className="ptc-iv-warning-title">{copy.blacklistTitle}</div>
            <div className="ptc-iv-warning-desc">{translate('blacklistDesc', { rule: r.blacklistRule ?? 'security-blacklist' })}</div>
          </div>
        </div>
        {r.command ? <ShellCommand r={r} copy={copy} translate={translate} /> : null}
      </div>
    );
  }

  return (
    <div className="ptc-iv-body" data-pt-intervention-body={r.body}>
      {r.risk === 'out-of-root' ? (
        <div className="ptc-iv-warning ptc-iv-warning--warning" role="alert" data-pt-intervention-out-of-root>
          <AlertTriangle className="ptc-iv-warning-icon" size={18} />
          <div>
            <div className="ptc-iv-warning-title">{copy.outOfRootTitle}</div>
            <div className="ptc-iv-warning-desc">{translate('outOfRootDesc', { root: r.root })}</div>
          </div>
        </div>
      ) : null}

      {r.body === 'shell' ? (
        <ShellCommand r={r} copy={copy} translate={translate} />
      ) : (
        <FilePath r={r} copy={copy} translate={translate} />
      )}
      {r.preview ? <Preview lines={r.preview} /> : null}
      {r.diff ? (
        <div className="ptc-iv-diff" data-pt-intervention-diff>
          <div className="ptc-iv-diff-head">
            <span>{r.diff.hunks[0]?.header}</span>
            <span className="ptc-iv-diff-stat">
              <span className="add">+{r.diff.added}</span>
              <span className="del">−{r.diff.removed}</span>
            </span>
          </div>
          {r.diff.hunks.flatMap((hunk) =>
            hunk.lines.map((line, i) => (
              <div className={`ptc-iv-diff-line ptc-iv-diff-line--${line.type}`} key={`${hunk.header}-${i}`}>
                <span className="ptc-iv-diff-gutter">{line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}</span>
                <span>{line.text}</span>
              </div>
            )),
          )}
        </div>
      ) : null}
      {r.matchCount && r.matchCount > 1 ? (
        <span className="ptc-iv-chip" data-pt-intervention-match-count>
          <AlertTriangle size={12} /> {translate('matches', { n: r.matchCount })}
        </span>
      ) : null}
    </div>
  );
}

function FilePath({
  r,
  copy,
  translate,
}: {
  r: InterventionRequest;
  copy: ReturnType<typeof resolveCopy>;
  translate: (key: InterventionCopyKey, vars?: Record<string, string | number>) => string;
}) {
  const Icon = r.body === 'edit' ? FilePenLine : r.body === 'read' ? FileText : FilePlus2;
  return (
    <>
      <div className="ptc-iv-crumbs" data-pt-intervention-path>
        <Icon size={14} style={{ color: 'var(--pt-accent,#2f6a50)' }} />
        {(r.breadcrumb ?? []).length > 0 ? (
          (r.breadcrumb ?? []).map((crumb, i, arr) => (
            <span key={`${crumb}-${i}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
              <span className={i === arr.length - 1 ? 'ptc-iv-crumb--file' : 'ptc-iv-crumb'}>{crumb}</span>
              {i < arr.length - 1 ? <span className="ptc-iv-sep">›</span> : null}
            </span>
          ))
        ) : (
          <span className="ptc-iv-crumb--file">{r.path ?? r.toolLabel}</span>
        )}
      </div>
      {r.root || typeof r.charCount === 'number' ? (
        <div className="ptc-iv-meta">
          {r.root ? <span className="ptc-iv-chip">{copy.root}: <code>{r.root}</code></span> : null}
          {typeof r.charCount === 'number' ? (
            <span className="ptc-iv-chip">{translate('chars', { n: r.charCount })}</span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ShellCommand({
  r,
  copy,
  translate,
}: {
  r: InterventionRequest;
  copy: ReturnType<typeof resolveCopy>;
  translate: (key: InterventionCopyKey, vars?: Record<string, string | number>) => string;
}) {
  return (
    <>
      <div className="ptc-iv-cmd" data-pt-intervention-command>
        <Terminal size={15} style={{ color: 'var(--pt-accent,#2f6a50)' }} />
        <span className="ptc-iv-cmd-prompt">$</span>
        <code>{r.command}</code>
      </div>
      <div className="ptc-iv-meta">
        {typeof r.timeoutSec === 'number' ? (
          <span className="ptc-iv-chip"><Timer size={12} /> {translate('timeout', { n: r.timeoutSec })}</span>
        ) : null}
        {r.allowlisted ? (
          <span className="ptc-iv-chip" style={{ color: 'var(--pt-success,#1f7d52)' }}>{copy.allowlist}</span>
        ) : null}
        {r.env && r.env.length > 0 ? (
          <span className="ptc-iv-chip">
            {copy.env}
            {r.env.map(([key, value]) => (
              <code key={key}>{key}={value}</code>
            ))}
          </span>
        ) : null}
      </div>
    </>
  );
}

function Preview({ lines }: { lines: string[] }) {
  return (
    <pre className="ptc-iv-preview" data-pt-intervention-preview>
      {lines.map((line, i) => (
        <span className="ptc-iv-ln" key={i}>{highlight(line)}</span>
      ))}
    </pre>
  );
}

function highlight(line: string) {
  const commentAt = line.indexOf('//');
  const code = commentAt >= 0 ? line.slice(0, commentAt) : line;
  const comment = commentAt >= 0 ? line.slice(commentAt) : '';
  const parts = code.split(/('(?:[^'\\]|\\.)*'|\b(?:import|from|export|function|const|return|if|type)\b)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (/^'.*'$/.test(part)) return <span className="ptc-iv-tok-str" key={i}>{part}</span>;
        if (/^(import|from|export|function|const|return|if|type)$/.test(part)) {
          return <span className="ptc-iv-tok-key" key={i}>{part}</span>;
        }
        return <span key={i}>{part}</span>;
      })}
      {comment ? <span style={{ color: 'var(--pt-muted,#8a9096)' }}>{comment}</span> : null}
    </>
  );
}

// Re-export the pure policy so hosts can adjudicate without a second import.
export {
  evaluateIntervention,
  buildGrant,
  coverBatchSiblings,
  choiceFromDigit,
  moveChoice,
  supportedModesForAdapter,
} from './intervention-policy';
export type {
  InterventionRequest,
  PermissionMode,
  GrantScope,
  ChoiceId,
  Grant,
  PolicyContext,
  DecisionRecord,
} from './intervention-policy';
