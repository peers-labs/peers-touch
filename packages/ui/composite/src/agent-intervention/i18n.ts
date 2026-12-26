/**
 * Minimal bilingual copy for the agent intervention composite. Production
 * hosts supply their own `chat.tool.intervention.*` /
 * `chat.permissionMode.*` strings via `copy`; these defaults keep the surface
 * usable and testable without a locale provider. P4 locale parity moves the
 * canonical strings into packages/locales.
 */
export type InterventionLang = 'zh' | 'en';

export const interventionCopy = {
  zh: {
    title: '工具审批',
    batch: '批量审批',
    once: '允许本次',
    onceHint: '仅本次调用',
    remember: '记住授权',
    rememberHint: '记住授权范围',
    reject: '拒绝',
    rejectPlaceholder: '告诉 agent 你希望怎么做，例如：只改 src 目录，先跑测试',
    session: '会话',
    workspace: '文件夹',
    stop: '停止',
    auto: '切换到自动批准',
    submit: '提交',
    submitHint: 'Enter 提交 · 1/2/3 选择 · ↑↓ 移动',
    root: '工作区根',
    chars: '{{n}} 字符',
    timeout: '超时 {{n}}s',
    env: '环境',
    matches: '同路径匹配 {{n}} 处',
    outOfRootTitle: '越出工作区根',
    outOfRootDesc:
      '该路径不在已激活根 {{root}} 内。任何模式或授权都不会扩大根边界；本次最多允许只读一次。',
    blacklistTitle: '命中安全黑名单 · 已硬拦截',
    blacklistDesc: '{{rule}}。该动作在任何模式与授权下都不可放行，也不提供“记住”。',
    modeLabel: '权限模式',
    modeAsk: '询问',
    modeAskDesc: '每次编辑 / 命令前都询问',
    modeAcceptEdits: '编辑自动',
    modeAcceptEditsDesc: '编辑放行，命令仍询问（推荐）',
    modeTrusted: '信任工作区',
    modeTrustedDesc: '编辑与白名单命令自动',
    modePlan: '只读计划',
    modePlanDesc: '计划批准前只读，写入被拒',
    modeUnavailable: '当前运行时无法强制该档位',
    dmBadge: 'DM · Station 策略权威',
    cliBadge: 'CLI · 官方权限桥接',
    allowlist: '白名单',
  },
  en: {
    title: 'Tool approval',
    batch: 'Batch review',
    once: 'Allow once',
    onceHint: 'This call only',
    remember: 'Remember',
    rememberHint: 'Remember the grant scope',
    reject: 'Reject',
    rejectPlaceholder: 'Tell the agent how to proceed, e.g. only edit src/, run tests first',
    session: 'Session',
    workspace: 'Folder',
    stop: 'Stop',
    auto: 'Switch to auto-approve',
    submit: 'Submit',
    submitHint: 'Enter submit · 1/2/3 choose · ↑↓ move',
    root: 'Workspace root',
    chars: '{{n}} chars',
    timeout: 'timeout {{n}}s',
    env: 'Env',
    matches: '{{n}} matches in this file',
    outOfRootTitle: 'Outside workspace root',
    outOfRootDesc:
      'This path is outside activated root {{root}}. No mode or grant widens the root; at most one read-only pass is allowed.',
    blacklistTitle: 'Security blacklist hit · hard blocked',
    blacklistDesc: '{{rule}}. Never allowed by any mode or grant; “remember” is unavailable.',
    modeLabel: 'Permission mode',
    modeAsk: 'Ask',
    modeAskDesc: 'Ask before every edit / command',
    modeAcceptEdits: 'Accept edits',
    modeAcceptEditsDesc: 'Edits auto, commands still ask (recommended)',
    modeTrusted: 'Trust workspace',
    modeTrustedDesc: 'Edits and allowlisted commands auto',
    modePlan: 'Plan (read-only)',
    modePlanDesc: 'Read-only until the plan is approved',
    modeUnavailable: 'This runtime cannot enforce this mode',
    dmBadge: 'DM · Station policy authority',
    cliBadge: 'CLI · official permission bridge',
    allowlist: 'allowlist',
  },
} as const;

export type InterventionCopyKey = keyof (typeof interventionCopy)['zh'];
export type InterventionCopy = Record<InterventionCopyKey, string>;

/**
 * Canonical key prefix owned by the host locale pack
 * (`chat` namespace, `chat.tool.intervention.*`). The composite only
 * references the string contract; it never imports the host locales package.
 */
export const INTERVENTION_I18N_PREFIX = 'chat.tool.intervention.';

/**
 * Host-provided translator (e.g. react-i18next `t` wrapped by the host).
 * Receives the composite's stable copy key and interpolation vars. When
 * omitted, the built-in zh/en dictionary is used.
 */
export type InterventionTranslator = (
  key: InterventionCopyKey,
  vars?: Record<string, string | number>,
) => string;

export function resolveCopy(lang: InterventionLang, override?: Partial<InterventionCopy>): InterventionCopy {
  return { ...interventionCopy[lang], ...override } as InterventionCopy;
}

export function formatCopy(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
    vars[name] === undefined ? `{{${name}}}` : String(vars[name]),
  );
}
