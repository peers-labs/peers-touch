import type { DashboardLabels } from './DashboardAdminView';

/**
 * Bilingual labels for the peers.dashboard lynx-web adapter. The renderer is
 * fully label-driven (no embedded literals); the applet entry selects a locale.
 * These are the applet bundle's own messages, mirroring the note applet's
 * `infrastructure/i18n/messages.ts` layering.
 */
export type DashboardLocale = 'en' | 'zh-CN';

export const DASHBOARD_LABELS: Record<DashboardLocale, DashboardLabels> = {
  en: {
    title: 'Station Extensions',
    subtitle: 'Privileged overview and plugin management for this Station.',
    deniedTitle: 'Admin access required',
    deniedBody: 'Your role or delegated scope cannot manage plugins.',
    cardPlugins: 'Plugins',
    cardEnabled: 'Enabled',
    cardConsent: 'Consent pending',
    cardRevoked: 'Revoked tokens',
    overviewHeading: 'Overview',
    pluginsHeading: 'Plugins',
    consentHeading: 'Consent queue',
    emptyPlugins: 'No plugins registered on this Station yet.',
    columnPlugin: 'Plugin',
    columnVersion: 'Version',
    columnType: 'Type',
    columnState: 'State',
    columnTrust: 'Trust',
    columnRuntimes: 'Runtimes',
    actionRevoke: 'Revoke tokens',
    actionUninstall: 'Uninstall',
    stateInstalled: 'Installed',
    stateEnabled: 'Enabled',
    stateDisabled: 'Disabled',
  },
  'zh-CN': {
    title: 'Station 扩展管理',
    subtitle: '对本 Station 的特权总览与插件管理。',
    deniedTitle: '需要管理员权限',
    deniedBody: '你的角色或委派 scope 无权管理插件。',
    cardPlugins: '插件',
    cardEnabled: '已启用',
    cardConsent: '待授权',
    cardRevoked: '已吊销令牌',
    overviewHeading: '总览',
    pluginsHeading: '插件',
    consentHeading: '授权队列',
    emptyPlugins: '本 Station 尚未登记插件。',
    columnPlugin: '插件',
    columnVersion: '版本',
    columnType: '类型',
    columnState: '状态',
    columnTrust: '信任级',
    columnRuntimes: '运行时',
    actionRevoke: '吊销令牌',
    actionUninstall: '卸载',
    stateInstalled: '已安装',
    stateEnabled: '已启用',
    stateDisabled: '已禁用',
  },
};

export function dashboardLabels(locale: string | undefined): DashboardLabels {
  return locale === 'zh-CN' || locale?.toLowerCase().startsWith('zh')
    ? DASHBOARD_LABELS['zh-CN']
    : DASHBOARD_LABELS.en;
}
