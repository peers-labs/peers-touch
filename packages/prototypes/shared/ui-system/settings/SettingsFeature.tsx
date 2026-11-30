/**
 * SettingsFeature — the settings surface inside the north-star frame.
 *
 * Five-group IA that absorbs every reachable desktop settings section
 * (General / Network / AI / Channels / Advanced). Applets were removed by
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
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type LucideIcon,
  Bell as BellIcon, Bot as BotIcon, Brain, Clock3, Command as CommandIcon, Cpu, Database,
  FolderOpen, Globe, HardDrive, Info, Lock, Mic, MonitorSmartphone, Network, Plug, Radio,
  ScrollText, Search as SearchIcon, Send, Server, Settings as SettingsIcon, SlidersHorizontal,
  Sparkles, User, Wrench,
} from 'lucide-react';
import { IconButton, Segmented } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../prefs';
import type { StringKey } from '../prefs';
import { AgentsSection, AppearanceSection, NotificationsSection, PrivacySection } from './sections/GeneralSections';
import { AccountSection } from './sections/AccountSection';
import { DiscoverySection, FederationSection, StationSection } from './sections/NetworkSections';
import {
  DiscoverSection as AiDiscoverSection, McpSection, MemorySection, ModelsSection,
  ProvidersSection, SkillsSection, VoiceSection,
} from './sections/AiSections';
import { BotsSection, LarkSection } from './sections/ChannelsSections';
import {
  AboutSection, CommandPaletteSection, CronJobsSection, DataStorageSection, FilesSection,
  LogsSection, StatisticsSection, ToolsSection,
} from './sections/AdvancedSections';
import './settings.css';

export type SettingsGroup = 'general' | 'network' | 'ai' | 'channels' | 'advanced';
export type SettingsSectionKey =
  | 'account' | 'agents' | 'notifications' | 'privacy' | 'appearance'
  | 'station' | 'discovery' | 'federation'
  | 'providers' | 'models' | 'discover' | 'memory' | 'skills' | 'mcp' | 'voice'
  | 'bots' | 'lark'
  | 'storage' | 'files' | 'statistics' | 'logs' | 'tools' | 'cron' | 'command-menu' | 'about';

interface SectionDef { key: SettingsSectionKey; labelKey: StringKey; icon: LucideIcon }
interface GroupDef { key: SettingsGroup; labelKey: StringKey; icon: LucideIcon; sections: SectionDef[] }

const GROUPS: GroupDef[] = [
  {
    key: 'general', labelKey: 'group.general', icon: SettingsIcon,
    sections: [
      { key: 'account', labelKey: 'sec.account', icon: User },
      { key: 'agents', labelKey: 'sec.agents', icon: BotIcon },
      { key: 'notifications', labelKey: 'sec.notifications', icon: BellIcon },
      { key: 'privacy', labelKey: 'sec.privacy', icon: Lock },
      { key: 'appearance', labelKey: 'sec.appearance', icon: SlidersHorizontal },
    ],
  },
  {
    key: 'network', labelKey: 'group.network', icon: Globe,
    sections: [
      { key: 'station', labelKey: 'sec.station', icon: Server },
      { key: 'discovery', labelKey: 'sec.discovery', icon: Globe },
      { key: 'federation', labelKey: 'sec.federation', icon: Network },
    ],
  },
  {
    key: 'ai', labelKey: 'group.ai', icon: Sparkles,
    sections: [
      { key: 'providers', labelKey: 'sec.providers', icon: Server },
      { key: 'models', labelKey: 'sec.models', icon: Brain },
      { key: 'discover', labelKey: 'sec.discover', icon: SearchIcon },
      { key: 'memory', labelKey: 'sec.memory', icon: HardDrive },
      { key: 'skills', labelKey: 'sec.skills', icon: ScrollText },
      { key: 'mcp', labelKey: 'sec.mcp', icon: Plug },
      { key: 'voice', labelKey: 'sec.voice', icon: Mic },
      { key: 'cron', labelKey: 'sec.cron', icon: Clock3 },
    ],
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
      { key: 'storage', labelKey: 'sec.dataStorage', icon: Database },
      { key: 'files', labelKey: 'sec.files', icon: FolderOpen },
      { key: 'statistics', labelKey: 'sec.statistics', icon: MonitorSmartphone },
      { key: 'logs', labelKey: 'sec.logs', icon: ScrollText },
      { key: 'tools', labelKey: 'sec.tools', icon: Cpu },
      { key: 'command-menu', labelKey: 'sec.commandMenu', icon: CommandIcon },
      { key: 'about', labelKey: 'sec.about', icon: Info },
    ],
  },
];

/** Admission and navigation use the same IA, including cross-group sections. */
export function supportsSettingsDestination(group: string, section: string): boolean {
  return GROUPS.some(item => item.key === group && item.sections.some(item => item.key === section));
}

function renderSection(section: SettingsSectionKey) {
  switch (section) {
    case 'account': return <AccountSection />;
    case 'agents': return <AgentsSection />;
    case 'notifications': return <NotificationsSection />;
    case 'privacy': return <PrivacySection />;
    case 'appearance': return <AppearanceSection />;
    case 'station': return <StationSection />;
    case 'discovery': return <DiscoverySection />;
    case 'federation': return <FederationSection />;
    case 'providers': return <ProvidersSection />;
    case 'models': return <ModelsSection />;
    case 'discover': return <AiDiscoverSection />;
    case 'memory': return <MemorySection />;
    case 'skills': return <SkillsSection />;
    case 'mcp': return <McpSection />;
    case 'voice': return <VoiceSection />;
    case 'bots': return <BotsSection />;
    case 'lark': return <LarkSection />;
    case 'storage': return <DataStorageSection />;
    case 'files': return <FilesSection />;
    case 'statistics': return <StatisticsSection />;
    case 'logs': return <LogsSection />;
    case 'tools': return <ToolsSection />;
    case 'cron': return <CronJobsSection />;
    case 'command-menu': return <CommandPaletteSection />;
    case 'about': return <AboutSection />;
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
};

export function SettingsFeature({ navigation, cancelledOpenId, onAnchorReady, onSearchReturn }: {
  navigation?: SettingsNavigationRequest | null;
  cancelledOpenId?: number | null;
  onAnchorReady?: (requestId: number, anchor: HTMLElement) => void;
  onSearchReturn?: () => void;
}) {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const locale = prefs.locale;
  const [group, setGroup] = useState<SettingsGroup>('general');
  const [section, setSection] = useState<SettingsSectionKey>('account');
  const targetRef = useRef<HTMLDivElement>(null);
  const accepted = useRef<number | null>(null);

  // External navigation (global search function result).
  const lastNavNonce = useRef(0);
  useEffect(() => {
    if (!navigation || navigation.nonce === cancelledOpenId || navigation.nonce === lastNavNonce.current) return;
    lastNavNonce.current = navigation.nonce;
    setGroup(navigation.group);
    setSection(navigation.section);
  }, [navigation, cancelledOpenId]);

  const activeGroup = GROUPS.find(entry => entry.key === group) ?? GROUPS[0];
  const activeSection = activeGroup.sections.find(entry => entry.key === section) ?? activeGroup.sections[0];
  useLayoutEffect(() => {
    if (!navigation || navigation.nonce === cancelledOpenId || accepted.current === navigation.nonce || navigation.group !== group
      || navigation.section !== activeSection.key || !targetRef.current?.getClientRects().length) return;
    accepted.current = navigation.nonce;
    onAnchorReady?.(navigation.nonce, targetRef.current);
  }, [navigation, cancelledOpenId, group, activeSection.key, onAnchorReady]);

  const switchGroup = (next: SettingsGroup) => {
    setGroup(next);
    const target = GROUPS.find(entry => entry.key === next) ?? GROUPS[0];
    setSection(target.sections[0].key);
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
          options={GROUPS.map(entry => {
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
          {activeGroup.sections.map(entry => {
            const Icon = entry.icon;
            const active = entry.key === activeSection.key;
            return (
              <button key={entry.key} type="button"
                className={`sk-settings-side${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                data-settings-section={entry.key}
                onClick={() => setSection(entry.key)}>
                <Icon size={15} />
                <span>{t(entry.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        {/* No article-style page heading: the active item in the section rail
            already identifies the surface; content opens straight into its
            grouped cards. */}
        <div className="sk-settings-scroll" ref={targetRef} tabIndex={-1}
          data-search-settings-target={`${group}:${activeSection.key}`}>
          {renderSection(activeSection.key)}
        </div>
      </div>
    </div>
  );
}
