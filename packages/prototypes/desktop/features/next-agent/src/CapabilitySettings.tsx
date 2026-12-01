import { Button } from '@peers-touch/ui';
import { ModelSettings } from './ModelControls';
import { SkillSettings } from './SkillSettings';
import { McpSettings } from './McpSettings';
import { PluginSettings } from './PluginSettings';
import { HookSettings } from './HookSettings';
import { KnowledgeMemorySettings } from './KnowledgeMemorySettings';
import { DiscoverSettings, ScheduleSettings, VoiceSettings } from './DailyCapabilitySettings';
import type { Workspace } from './useWorkspace';
import './workspace.css';

export type CapabilitySection = 'models' | 'skills' | 'mcp' | 'plugins' | 'hooks' | 'knowledge' | 'memory' | 'discover' | 'voice' | 'cron';
export const basicCapabilitySections: CapabilitySection[] = ['models', 'knowledge', 'memory'];
export const advancedCapabilitySections: CapabilitySection[] = ['skills', 'mcp', 'plugins', 'hooks'];
export const capabilitySections: CapabilitySection[] = [...basicCapabilitySections, ...advancedCapabilitySections, 'discover', 'voice', 'cron'];

export function CapabilitySettings({ w, section, onReturnProfile, onNavigate, onReturnTask }: {
  w: Workspace; section: CapabilitySection; onReturnProfile: () => void; onNavigate: (section: CapabilitySection) => void; onReturnTask: () => void;
}) {
  return <div className="na-library na-capabilities" data-capability-section={section}>
    {w.state.agentDraft && <div className="na-library-draft"><span>Profile 草稿保留：{w.state.agentDraft.name || '新助手'}</span>
      <Button actionId="settings.return-profile" label="返回 Profile 继续绑定" emphasis="quiet" onActivate={onReturnProfile}/></div>}
    {section === 'models' && <ModelSettings w={w}/>}
    {section === 'skills' && <SkillSettings w={w}/>}
    {section === 'mcp' && <McpSettings w={w}/>}
    {section === 'plugins' && <PluginSettings w={w}/>}
    {section === 'hooks' && <HookSettings w={w}/>}
    {(section === 'knowledge' || section === 'memory') && <KnowledgeMemorySettings key={section} w={w} section={section}/>}
    {section === 'discover' && <DiscoverSettings w={w} onNavigate={onNavigate}/>}
    {section === 'voice' && <VoiceSettings w={w}/>}
    {section === 'cron' && <ScheduleSettings w={w} onReturn={onReturnTask}/>}
    {w.notice && <p className="na-muted" role="status">{w.notice}</p>}
  </div>;
}
