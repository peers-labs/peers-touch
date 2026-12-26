/**
 * SettingsFeature — the settings surface inside the north-star frame.
 *
 * Four-group IA that absorbs every reachable desktop settings section
 * (General / AI / Channels / Advanced). Applets were removed by
 * product decision; the unreachable knowledge/agent-growth orphan sections and
 * the dead statistics tab are intentionally not modelled.
 *
 * Anatomy:
 *   1. L1 group switcher — one compact peers-ui Segmented island (the same
 *      grammar as chat 消息/联系人 and moments 动态/圈友).
 *   2. L2 sidebar — plain section items with icon+label and a 160ms wash.
 *   3. Right content — grouped white cards without an article heading,
 *      composed with peers-ui only (ListSection inset wells /
 *      SettingsSection cards; in-row ghost selects and inline alerts).
 *
 * Preferences (language/layout/notifications/privacy/appearance) persist via
 * the shared prefs module; the other sections own honest local demo state.
 */
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import {
  type LucideIcon,
  Bell as BellIcon, Bot as BotIcon, Brain, Clock3, Command as CommandIcon, Cpu, Database,
  Blocks, FolderOpen, HardDrive, Info, Lock, Network, Plug, Radio,
  ScrollText, Search as SearchIcon, Send, Server, Settings as SettingsIcon, SlidersHorizontal,
  Sparkles, User, Wrench,
} from 'lucide-react';
import { Collapsible, IconButton, Segmented, type FeedbackChannel } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../prefs';
import type { StringKey } from '../prefs';
import { pulseNavigationSelector } from '../navigation-highlight';
import type { AiCatalog, Provider } from '../ai-catalog';
import { AppearanceSection, NotificationsSection, PrivacySection } from './sections/GeneralSections';
import { ExtensionsSettingsSection } from './sections/ExtensionsSettingsSection';
import { AccountSection } from './sections/AccountSection';
import { NetworkPrototype } from './NetworkPrototype';
import {
  DiscoverSection as AiDiscoverSection, McpSection, MemorySection, ModelsSection,
  ProvidersSection, SkillsSection,
} from './sections/AiSections';
import { BotsSection, LarkSection } from './sections/ChannelsSections';
import {
  CommandPaletteSection, CronJobsSection, ToolsSection,
} from './sections/AdvancedSections';
import { DataStorageSection } from './sections/StorageSection';
import { FilesSection } from './sections/FilesSection';
import { LogsSection } from './sections/LogsSection';
import { HelpSection } from './sections/HelpSection';
import { SettingsScrollPrototype } from './SettingsScrollPrototype';
import { AgentHooksSection } from './sections/AgentHooksSection';
import './settings.css';

export type SettingsGroup = 'general' | 'ai' | 'channels' | 'advanced';
export type SettingsSectionKey =
  | 'account' | 'notifications' | 'privacy' | 'appearance'
  | 'network'
  | 'providers' | 'models' | 'discover' | 'memory' | 'skills' | 'mcp' | 'plugins' | 'hooks' | 'knowledge'
  | 'bots' | 'lark'
  | 'storage' | 'files' | 'logs' | 'tools' | 'cron' | 'command-menu' | 'about';

interface SectionDef { key: SettingsSectionKey; labelKey: StringKey; icon: LucideIcon }
interface GroupDef { key: SettingsGroup; labelKey: StringKey; icon: LucideIcon; sections: SectionDef[] }

export type AiSectionKey = 'providers' | 'models' | 'discover' | 'memory' | 'skills' | 'mcp' | 'plugins' | 'hooks' | 'knowledge' | 'cron';
const AI_SECTIONS: SectionDef[] = [
  { key: 'providers', labelKey: 'sec.providers', icon: Server },
  { key: 'models', labelKey: 'sec.models', icon: Brain },
  { key: 'discover', labelKey: 'sec.discover', icon: SearchIcon },
  { key: 'memory', labelKey: 'sec.memory', icon: HardDrive },
  { key: 'skills', labelKey: 'sec.skills', icon: ScrollText },
  { key: 'mcp', labelKey: 'sec.mcp', icon: Plug },
  { key: 'plugins', labelKey: 'sec.plugins', icon: Cpu },
  { key: 'hooks', labelKey: 'sec.hooks', icon: Wrench },
  { key: 'knowledge', labelKey: 'sec.knowledge', icon: FolderOpen },
  { key: 'cron', labelKey: 'sec.cron', icon: Clock3 },
];

export type AiSettingsContent = {
  sections: AiSectionKey[];
  advancedSections?: AiSectionKey[];
  supportedSections: AiSectionKey[];
  renderSection: (section: AiSectionKey) => ReactNode;
};

const GROUPS: GroupDef[] = [
  {
    key: 'general', labelKey: 'group.general', icon: SettingsIcon,
    sections: [
      { key: 'account', labelKey: 'sec.account', icon: User },
      { key: 'notifications', labelKey: 'sec.notifications', icon: BellIcon },
      { key: 'privacy', labelKey: 'sec.privacy', icon: Lock },
      { key: 'appearance', labelKey: 'sec.appearance', icon: SlidersHorizontal },
    ],
  },
  {
    key: 'ai', labelKey: 'group.ai', icon: Sparkles,
    sections: AI_SECTIONS.filter(entry => !['plugins', 'knowledge'].includes(entry.key)),
  },
  {
    key: 'channels', labelKey: 'group.channels', icon: Send,
    sections: [
      { key: 'bots', labelKey: 'sec.bots', icon: BotIcon },
      { key: 'lark', labelKey: 'sec.lark', icon: Radio },
    ],
  },
  {
    key: 'advanced', labelKey: 'group.advanced', icon: Wrench,
    sections: [
      { key: 'network', labelKey: 'group.network', icon: Network },
      { key: 'storage', labelKey: 'sec.dataStorage', icon: Database },
      { key: 'files', labelKey: 'sec.files', icon: FolderOpen },
      { key: 'logs', labelKey: 'sec.logs', icon: ScrollText },
      { key: 'tools', labelKey: 'sec.tools', icon: Cpu },
      { key: 'command-menu', labelKey: 'sec.commandMenu', icon: CommandIcon },
      { key: 'plugins', labelKey: 'sec.plugins', icon: Blocks },
      { key: 'about', labelKey: 'help.title', icon: Info },
    ],
  },
];

/** Admission and navigation use the same IA, including cross-group sections. */
export function supportsSettingsDestination(group: string, section: string, aiContent?: AiSettingsContent): boolean {
  return settingsGroups(aiContent).some(item => item.key === group && item.sections.some(item => item.key === section));
}

function settingsGroups(aiContent?: AiSettingsContent): GroupDef[] {
  return aiContent ? GROUPS.map(entry => entry.key === 'ai' ? {
    ...entry,
    sections: [...aiContent.sections, ...(aiContent.advancedSections ?? [])]
      .flatMap(key => AI_SECTIONS.filter(section => section.key === key))
      .filter(entry => aiContent.supportedSections.some(key => key === entry.key)),
  } : entry).filter(entry => entry.sections.length > 0) : GROUPS;
}

export type SettingsCommand = 'new-chat' | 'open-settings' | 'search-messages' | 'open-command-menu'
  | 'create-agent' | 'help-security' | 'help-general' | 'help-federation' | 'help-storage';
type ModelCatalog = {
  providers: Provider[]; setProviders: Dispatch<SetStateAction<Provider[]>>;
  defaultModel: string; onDefaultModel: (model: string) => void;
};
function renderSection(section: SettingsSectionKey, catalog: ModelCatalog, feedback: FeedbackChannel, onCommand?: (command: SettingsCommand) => void, onOpenMarket?: () => void, onOpenAgentConfig?: (agentId: string) => void) {
  switch (section) {
    case 'account': return <AccountSection />;
    case 'notifications': return <NotificationsSection />;
    case 'privacy': return <PrivacySection feedback={feedback} />;
    case 'appearance': return <AppearanceSection />;
    case 'network': return <NetworkPrototype />;
    case 'providers': return <ProvidersSection {...catalog} />;
    case 'models': return <ModelsSection {...catalog} />;
    case 'discover': return <AiDiscoverSection />;
    case 'memory': return <MemorySection />;
    case 'skills': return <SkillsSection />;
    case 'mcp': return <McpSection />;
    case 'hooks': return <AgentHooksSection />;
    case 'plugins':
      return <ExtensionsSettingsSection onOpenMarket={onOpenMarket} onOpenAgentConfig={onOpenAgentConfig} />;
    case 'knowledge':
      return null;
    case 'bots': return <BotsSection />;
    case 'lark': return <LarkSection />;
    case 'storage': return <DataStorageSection />;
    case 'files': return <FilesSection />;
    case 'logs': return <LogsSection />;
    case 'tools': return <ToolsSection />;
    case 'cron': return <CronJobsSection />;
    case 'command-menu': return <CommandPaletteSection onCommand={onCommand} />;
    case 'about': return <HelpSection onCommand={onCommand} />;
    default: {
      const exhaustive: never = section;
      return exhaustive;
    }
  }
}

export type SettingsNavigationRequest = {
  nonce: number;
  group: SettingsGroup;
  section: SettingsSectionKey;
  /** Optional stable selector of the element to breathe-highlight after landing. */
  highlightSelector?: string;
};

export function SettingsFeature({ feedback, navigation, cancelledOpenId, onAnchorReady, onSearchReturn,
  aiContent, onCommand, onOpenMarket, onOpenAgentConfig, catalog, setProviders, onDefaultModel }: {
  feedback: FeedbackChannel;
  navigation?: SettingsNavigationRequest | null;
  cancelledOpenId?: number | null;
  onAnchorReady?: (requestId: number, anchor: HTMLElement) => void;
  onSearchReturn?: () => void;
  aiContent?: AiSettingsContent;
  onCommand?: (command: SettingsCommand) => void;
  onOpenMarket?: () => void;
  onOpenAgentConfig?: (agentId: string, capabilityId?: string) => void;
  catalog: AiCatalog;
  setProviders: Dispatch<SetStateAction<Provider[]>>;
  onDefaultModel: (model: string) => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const locale = prefs.locale;
  const [group, setGroup] = useState<SettingsGroup>(() =>
    new URLSearchParams(location.search).get('networkReview') === 'open' ? 'advanced'
      : new URLSearchParams(location.search).get('larkReview') === 'open' ? 'channels' : 'general');
  const [section, setSection] = useState<SettingsSectionKey>(() =>
    new URLSearchParams(location.search).has('recoveryReview') ? 'privacy'
      : new URLSearchParams(location.search).get('networkReview') === 'open' ? 'network'
      : new URLSearchParams(location.search).get('larkReview') === 'open' ? 'lark' : 'account');
  const targetRef = useRef<HTMLDivElement>(null);
  const accepted = useRef<number | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const { providers, defaultModel } = catalog;

  // External navigation (global search function result).
  const lastNavNonce = useRef(0);
  useEffect(() => {
    if (!navigation || navigation.nonce === cancelledOpenId || navigation.nonce === lastNavNonce.current) return;
    lastNavNonce.current = navigation.nonce;
    setGroup(navigation.group);
    setSection(navigation.section);
    setAdvancedOpen(navigation.group === 'ai' && !!aiContent?.advancedSections?.some(key => key === navigation.section));
  }, [navigation, cancelledOpenId, aiContent?.advancedSections]);

  const groups = settingsGroups(aiContent);
  const activeGroup = groups.find(entry => entry.key === group) ?? groups[0];
  const activeSection = activeGroup.sections.find(entry => entry.key === section) ?? activeGroup.sections[0];
  useLayoutEffect(() => {
    if (!navigation || navigation.nonce === cancelledOpenId || accepted.current === navigation.nonce || navigation.group !== group
      || !supportsSettingsDestination(navigation.group, navigation.section, aiContent)
      || navigation.section !== activeSection.key || !targetRef.current?.getClientRects().length) return;
    accepted.current = navigation.nonce;
    onAnchorReady?.(navigation.nonce, targetRef.current);
  }, [navigation, cancelledOpenId, group, activeSection.key, aiContent, onAnchorReady]);

  // Generic cross-feature landing highlight: any navigation request can name
  // a target selector; the shared pulse runs once the destination renders.
  useEffect(() => {
    if (!navigation?.highlightSelector) return;
    return pulseNavigationSelector(navigation.highlightSelector, { root: targetRef.current });
  }, [navigation]);
  const customSection = aiContent?.supportedSections.find(key => group === 'ai' && key === activeSection.key);

  const switchGroup = (next: SettingsGroup) => {
    setGroup(next);
    setAdvancedOpen(false);
    const target = groups.find(entry => entry.key === next) ?? groups[0];
    setSection(target.sections[0].key);
  };
  const advancedSections = group === 'ai' ? activeGroup.sections.filter(entry =>
    aiContent?.advancedSections?.some(key => key === entry.key)) : [];
  const visibleSections = activeGroup.sections.filter(entry => !advancedSections.includes(entry));
  const renderSectionEntry = (entry: SectionDef) => {
    const Icon = entry.icon;
    const active = entry.key === activeSection.key;
    return <button key={entry.key} type="button"
      className={`sk-settings-side${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      data-settings-section={entry.key}
      onClick={() => setSection(entry.key)}>
      <Icon size={15}/><span>{t(entry.labelKey)}</span>
    </button>;
  };

  return (
    <div className="sk-settings" data-ui-locale={locale}>
      {/* Level-2 surface partition — the SAME segmented-island grammar as
          moments 动态/圈友 and chat 消息/联系人 (one component, one geometry
          across modules; see ui-identity components.md §5/§9). Settings keeps
          an extra level below it (the plain section sidebar). */}
      <div className="sk-settings-subbar">
        {onSearchReturn && <IconButton iconId="chevron-left" iconSize={15} label={t('search.return')}
          actionId="search.return" data-search-return="true" emphasis="quiet" density="compact"
          onActivate={onSearchReturn} />}
        <Segmented<SettingsGroup> className="sk-settings-groups" density="compact" aria-label={t('settings.groupsAria')}
          value={group} onValueChange={value => switchGroup((value ?? 'general') as SettingsGroup)}
          options={groups.map(entry => {
            const Icon = entry.icon;
            return {
              value: entry.key,
              label: t(entry.labelKey),
              leading: <Icon size={13} />,
              attributes: { 'data-settings-group': entry.key } as Record<string, string>,
            };
          })} />
      </div>

      {/* Section sidebar + content */}
      <div className="sk-settings-body">
        <nav className="sk-settings-sidebar" aria-label={t('settings.sectionsAria')}>
          {visibleSections.map(renderSectionEntry)}
          {advancedSections.length > 0 && <Collapsible className="sk-settings-advanced" open={advancedOpen}
            title={t('settings.aiAdvanced')} triggerProps={{ 'data-settings-advanced-toggle': true } as Record<string, boolean>}
            onOpenChange={open => {
              setAdvancedOpen(open);
              if (!open && advancedSections.some(entry => entry.key === section)) setSection(visibleSections[0].key);
            }}>
            <div className="sk-settings-advanced-items">{advancedSections.map(renderSectionEntry)}</div>
          </Collapsible>}
        </nav>

        {/* No article-style page heading: the active item in the section rail
            already identifies the surface; content opens straight into its
            grouped cards. */}
        <SettingsScrollPrototype ref={targetRef} tabIndex={-1}
          data-search-settings-target={`${group}:${activeSection.key}`}>
          {/* The candidate content stays alive across global/group navigation. */}
          {aiContent && <div className="sk-settings-custom-content" hidden={!customSection}>
            {aiContent.renderSection(customSection ?? aiContent.supportedSections[0])}
          </div>}
          {!customSection && renderSection(activeSection.key, { providers, setProviders, defaultModel, onDefaultModel }, feedback, onCommand, onOpenMarket, onOpenAgentConfig)}
        </SettingsScrollPrototype>
      </div>
    </div>
  );
}
