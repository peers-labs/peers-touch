/** Read-only registries and the entry to the shell-owned command surface. */
import { Clock3, Command as CommandIcon, Cpu } from 'lucide-react';
import { Button, DataTable, Tag, Text, type Tone } from '@peers-touch/ui';
import { useT, type StringKey } from '../../prefs';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import type { SettingsCommand } from '../SettingsFeature';

type CronTaskSeed = { id: string; titleKey: StringKey; scheduleKey: StringKey; ownerKey: StringKey; active: boolean };
const CRON_TASKS: CronTaskSeed[] = [
  { id: 'daily', titleKey: 'task.daily', scheduleKey: 'task.dailyDesc', ownerKey: 'task.owner.daily', active: true },
  { id: 'report', titleKey: 'task.report', scheduleKey: 'task.reportDesc', ownerKey: 'task.owner.report', active: true },
  { id: 'weekly', titleKey: 'task.weekly', scheduleKey: 'task.weeklyDesc', ownerKey: 'task.owner.weekly', active: false },
];
export function CronJobsSection() {
  const { t } = useT();
  return <SettingsSection icon={Clock3} title={t('task.title')} showHeading={false} subtitle={t('task.subtitle')}>
    <DataTable rows={CRON_TASKS} rowKey="id" presentation="embedded" responsive="collapse" aria-label={t('task.title')} data-cron-registry
      rowAttributes={task => ({ 'data-task': task.id, 'data-task-state': task.active ? 'active' : 'paused', 'aria-label': t(task.titleKey) })}
      columns={[
        { id: 'task', label: t('task.columnTask'), renderCell: task => <Text strong>{t(task.titleKey)}</Text>, compactSummary: task => `${t(task.ownerKey)} · ${t(task.scheduleKey)}` },
        { id: 'owner', label: t('task.columnOwner'), width: 140, compactHidden: true, value: task => t(task.ownerKey) },
        { id: 'schedule', label: t('task.columnSchedule'), width: 160, compactHidden: true, value: task => t(task.scheduleKey) },
        { id: 'status', label: t('task.columnStatus'), width: 96, renderCell: task =>
          <span className="sk-cron-registry-state" data-active={task.active || undefined}><i />{task.active ? t('task.active') : t('task.paused')}</span> },
      ]} />
  </SettingsSection>;
}

export function CommandPaletteSection({ onCommand }: { onCommand?: (command: SettingsCommand) => void }) {
  const { t } = useT();
  return <SettingsSection icon={CommandIcon} title={t('palette.sectionTitle')} showHeading={false}>
    <SettingsRow label={t('palette.title')} description={t('palette.hint')}>
      <Button actionId="command-palette.open" emphasis="secondary" density="compact" leading={<CommandIcon size={14} />}
        label={t('palette.open')} onActivate={() => onCommand?.('open-command-menu')} />
    </SettingsRow>
  </SettingsSection>;
}

type ToolCategory = 'filesystem' | 'shell' | 'web' | 'memory' | 'mcp' | 'agent';
type ToolFixture = { id: string; name: string; category: ToolCategory; needsApproval: boolean };
const TOOL_FIXTURES: ToolFixture[] = [
  { id: 'fs-read', name: 'fs.read_text_file', category: 'filesystem', needsApproval: false },
  { id: 'fs-write', name: 'fs.write_text_file', category: 'filesystem', needsApproval: true },
  { id: 'shell-exec', name: 'shell.exec_command', category: 'shell', needsApproval: true },
  { id: 'web-fetch', name: 'web.fetch_url', category: 'web', needsApproval: false },
  { id: 'memory-remember', name: 'memory.remember', category: 'memory', needsApproval: false },
  { id: 'mcp-call', name: 'mcp.invoke_tool', category: 'mcp', needsApproval: true },
  { id: 'agent-spawn', name: 'agent.spawn_subagent', category: 'agent', needsApproval: true },
];
const TOOL_CATEGORY_TONE: Record<ToolCategory, Tone> = {
  filesystem: 'info', shell: 'warning', web: 'success', memory: 'neutral', mcp: 'info', agent: 'info',
};
export function ToolsSection() {
  const { t } = useT();
  return <SettingsSection icon={Cpu} title={t('toolreg.title')} showHeading={false} subtitle={t('toolreg.desc')}>
    <DataTable rows={TOOL_FIXTURES} rowKey="id" presentation="embedded" responsive="collapse" aria-label={t('toolreg.title')} data-tool-registry
      rowAttributes={tool => ({ 'data-tool-id': tool.id, 'data-tool-category': tool.category,
        'data-tool-approval': tool.needsApproval ? 'required' : 'auto', 'aria-label': tool.name })}
      columns={[
        { id: 'name', label: t('toolreg.column.name'), renderCell: tool => <Text strong>{tool.name}</Text>, compactSummary: tool => t(`toolreg.cat.${tool.category}`) },
        { id: 'category', label: t('toolreg.column.category'), width: 112, compactHidden: true,
          renderCell: tool => <Tag tone={TOOL_CATEGORY_TONE[tool.category]}>{t(`toolreg.cat.${tool.category}`)}</Tag> },
        { id: 'approval', label: t('toolreg.column.approval'), width: 112,
          renderCell: tool => <Tag tone={tool.needsApproval ? 'warning' : 'success'}>{t(tool.needsApproval ? 'toolreg.approval.required' : 'toolreg.approval.auto')}</Tag> },
      ]} />
  </SettingsSection>;
}
