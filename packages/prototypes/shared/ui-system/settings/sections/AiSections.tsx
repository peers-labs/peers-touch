/**
 * AI-group sections (desktop Settings.tsx parity, compressed):
 * Providers, Models, Discover, Memory, Skills, MCP.
 *
 * End-user view: provider connection administration (API keys, base URLs,
 * reachability checks, provider/model provisioning) is owned by the Station
 * dashboard. The client only consumes the catalog and exposes enable/disable
 * switches for providers and their models. Local prototype catalogs keep real
 * local state for those switches; install/uninstall and add-server flows
 * remain deterministic and Station-owned surfaces render honestly disabled.
 */
import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  Bot, Brain, Github,
  Plug, Plus, ScrollText, Search, Server,
} from 'lucide-react';
import {
  Button, Dialog, Empty, Field, IconButton, Select, Switch, Tabs, Tag, TextField,
} from '@peers-touch/ui';
import { makeTranslate, usePrefs, type Translate } from '../../prefs';
import { chatModels, type Provider } from '../../ai-catalog';
import { SettingsRow, SettingsSection } from '../SettingsPrimitives';
import '../settings.css';
export { McpSection } from './McpSection';

function useT(): { t: Translate } {
  const prefs = usePrefs();
  return { t: makeTranslate(prefs.locale) };
}

/* ── Providers ───────────────────────────────────────────────────────── */

export function ProvidersSection({ providers, setProviders }: {
  providers: Provider[]; setProviders: Dispatch<SetStateAction<Provider[]>>;
}) {
  const { t } = useT();
  const [selId, setSelId] = useState('openai');
  const patch = (id: string, p: Partial<Provider>) =>
    setProviders(list => list.map(item => item.id === id ? { ...item, ...p } : item));

  return (
    <SettingsSection icon={Server} title={t('sec.providers')} showHeading={false}>
      <div data-providers>
        {providers.map(provider => <div className="sk-provider-entry" key={provider.id}>
          <SettingsRow label={provider.name}
            description={t('ai.providers.enabledDesc')}>
            <IconButton emphasis="quiet" density="compact"
            actionId={`provider.${provider.id}.expand`} data-provider={provider.id}
              iconId={provider.id === selId ? 'chevron-down' : 'chevron-right'} iconSize={14}
              aria-expanded={provider.id === selId} label={`${provider.name} ${t('ai.providers.models')}`}
              onActivate={() => setSelId(provider.id === selId ? '' : provider.id)} />
            <Switch checked={provider.enabled} aria-label={`${provider.name} ${t('ai.providers.enabled')}`}
              onCheckedChange={checked => patch(provider.id, { enabled: checked })} />
          </SettingsRow>
          {provider.id === selId && <div className="sk-model-list">
            <div className="sk-model-head"><strong>{t('ai.providers.models')}</strong></div>
            {provider.models.map(model => <div className="sk-model-row" key={model.id}>
              <span className="sk-model-name">{model.name}</span>
              <Tag tone={model.kind === 'chat' ? 'info' : model.kind === 'image' ? 'warning' : 'success'}>{model.kind}</Tag>
              <Switch checked={model.enabled} aria-label={`${model.name} enabled`}
                availability={provider.enabled ? undefined
                  : { kind: 'disabled', reason: t('ai.providers.enabled') }}
                onCheckedChange={checked => patch(provider.id, {
                  models: provider.models.map(m => m.id === model.id ? { ...m, enabled: checked } : m),
                })} />
            </div>)}
          </div>}
        </div>)}
      </div>
    </SettingsSection>
  );
}

/* ── Models ───────────────────────────────────────────────────────────── */

export function ModelsSection({ providers, defaultModel, onDefaultModel }: {
  providers: Provider[]; defaultModel: string; onDefaultModel: (model: string) => void;
}) {
  const { t } = useT();
  const models = chatModels(providers);
  const options = models.filter(model => model.usable)
    .map(model => ({ value: model.id, label: `${model.provider} · ${model.label}` }));
  const unavailable = !options.some(option => option.value === defaultModel);
  if (unavailable) options.push({ value: defaultModel,
    label: `${models.find(model => model.id === defaultModel)?.label ?? t('agent.composer.model')} · ${t('ai.models.unavailable')}` });
  return (
    <SettingsSection icon={Brain} title={t('ai.models.title')} showHeading={false}>
      <SettingsRow label={t('ai.models.default')} description={unavailable ? t('ai.models.enableFirst') : t('ai.models.subtitle')}>
        <Select appearance="ghost" aria-label={t('ai.models.default')} value={defaultModel}
          onValueChange={value => onDefaultModel((Array.isArray(value) ? value[0] : value) ?? defaultModel)}
          options={options.map(option => unavailable && option.value === defaultModel
            ? { ...option, availability: { kind: 'disabled' as const, reason: t('ai.models.enableFirst') } } : option)} />
      </SettingsRow>
    </SettingsSection>
  );
}

/* ── Discover ─────────────────────────────────────────────────────────── */

const DISCOVER_PACKAGES = [
  { id: 'research-partner', name: 'Research Partner', publisher: 'Peers', type: 'Agent', installed: false },
  { id: 'source-reader', name: 'Source Reader', publisher: 'Peers', type: 'Skill', installed: true },
  { id: 'browser-tools', name: 'Browser Tools', publisher: 'Peers', type: 'MCP', installed: false },
] as const;

export function DiscoverSection() {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [installed, setInstalled] = useState<Set<string>>(
    () => new Set(DISCOVER_PACKAGES.filter(item => item.installed).map(item => item.id)));
  const packages = DISCOVER_PACKAGES.filter(item => {
    const q = query.trim().toLowerCase();
    return !q || item.name.toLowerCase().includes(q) || item.publisher.toLowerCase().includes(q)
      || item.type.toLowerCase().includes(q);
  });
  return (
    <SettingsSection icon={Search} title={t('ai.discover.title')} showHeading={false}
      toolbar={<div className="sk-discover-toolbar">
        <TextField appearance="search" density="compact"
          aria-label={t('ai.discover.search')} placeholder={t('ai.discover.search')}
          leading={<Search size={14} />} value={query} onValueChange={setQuery} />
      </div>}>
      <div className="sk-package-list">
        {packages.map(item => {
          const TypeIcon = item.type === 'Agent' ? Bot : item.type === 'Skill' ? ScrollText : Plug;
          return (
            <div className="sk-package-row" key={item.id} data-package={item.id}>
              <TypeIcon size={18} aria-hidden="true" />
              <div className="sk-package-id">
                <div className="sk-package-name">
                  <strong>{item.name}</strong>
                  <Tag tone="neutral">{item.type}</Tag>
                </div>
                <p>{item.publisher}</p>
              </div>
              <div className="sk-package-actions">
                {installed.has(item.id) ? (
                  <Button actionId={`discover.${item.id}.uninstall`} emphasis="quiet" density="compact" label={t('ai.discover.uninstall')}
                    onActivate={() => setInstalled(current => {
                      const next = new Set(current); next.delete(item.id); return next;
                    })} />
                ) : (
                  <Button actionId={`discover.${item.id}.install`} emphasis="secondary" density="compact" leading={<Plus size={13} />}
                    label={t('ai.discover.install')}
                    onActivate={() => setInstalled(current => new Set(current).add(item.id))} />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {packages.length === 0 && <Empty description={t('ai.discover.empty')} />}
    </SettingsSection>
  );
}

/* ── Memory ───────────────────────────────────────────────────────────── */

export function MemorySection() {
  const { t } = useT();
  const [enabled, setEnabled] = useState(true);
  return (
      <SettingsSection icon={Brain} title={t('ai.memory.title')} showHeading={false}>
        <SettingsRow label={t('ai.memory.enable')} description={t('ai.memory.enableDesc')}>
          <Switch checked={enabled} aria-label={t('ai.memory.enable')}
            data-memory="enabled" onCheckedChange={setEnabled} />
        </SettingsRow>
        <SettingsRow label={t('ai.memory.mine')} description={t('ai.memory.mineDesc')}>
          <Button actionId="memory.manage" emphasis="quiet" density="compact"
            label={t('ai.memory.manage')}
            availability={{ kind: 'disabled', reason: t('ai.memory.manageUnavailable') }} />
        </SettingsRow>
      </SettingsSection>
  );
}

/* ── Skills ───────────────────────────────────────────────────────────── */

type SkillItem = { id: string; name: string; desc: string; source: 'builtin' | 'peers' | 'user'; scan: 'passed' | 'warning'; enabled: boolean; installed: boolean };
const INITIAL_SKILLS: SkillItem[] = [
  { id: 'sk-meeting-digest', name: '会议纪要', desc: '自动生成会议纪要与行动项', source: 'peers', scan: 'passed', enabled: true, installed: true },
  { id: 'sk-commit-helper', name: '提交助手', desc: '生成规范提交信息', source: 'peers', scan: 'warning', enabled: true, installed: true },
  { id: 'sk-builtin-search', name: '内置检索', desc: '工作区语义检索', source: 'builtin', scan: 'passed', enabled: true, installed: true },
  { id: 'sk-code-reviewer', name: 'Code Reviewer', desc: '差异审查与风险提示', source: 'peers', scan: 'passed', enabled: false, installed: false },
];

export function SkillsSection() {
  const { t } = useT();
  const [tab, setTab] = useState<'installed' | 'builtin' | 'market'>('installed');
  const [skills, setSkills] = useState<SkillItem[]>(INITIAL_SKILLS);
  const [importOpen, setImportOpen] = useState(false);
  const [addr, setAddr] = useState('');
  const [importError, setImportError] = useState('');
  const patch = (id: string, p: Partial<SkillItem>) =>
    setSkills(prev => prev.map(s => s.id === id ? { ...s, ...p } : s));
  const doImport = () => {
    const address = addr.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git\/?$/, '').replace(/\/$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(address)) { setImportError(t('ai.skills.invalidRepository')); return; }
    const name = address.split('/')[1];
    setSkills(prev => [{
      id: `sk-${Date.now()}`, name, desc: `Imported from ${address}`, source: 'user',
      scan: 'warning', enabled: false, installed: true,
    }, ...prev]);
    setAddr(''); setImportError(''); setImportOpen(false); setTab('installed');
  };
  const tabs: { id: typeof tab; label: string }[] = [
    { id: 'installed', label: t('ai.skills.installed') },
    { id: 'builtin', label: t('ai.skills.builtin') },
    { id: 'market', label: t('ai.skills.market') },
  ];
  const renderSkillList = (activeTab: typeof tab) => {
    const rows = skills.filter(s =>
      activeTab === 'installed' ? s.installed && s.source !== 'builtin'
        : activeTab === 'builtin' ? s.source === 'builtin'
          : !s.installed);
    if (rows.length === 0) return <p className="sk-field-hint">{t('ai.skills.empty')}</p>;
    return rows.map(skill => (
      <div className="sk-skill-row" key={skill.id} data-skill={skill.id}>
        <ScrollText size={18} />
        <div className="sk-skill-id">
          <div>
            <strong>{skill.name}</strong>
            <Tag tone="neutral">{skill.source}</Tag>
            <span className={skill.scan === 'passed' ? 'sk-scan sk-scan-ok' : 'sk-scan sk-scan-warn'}>
              {skill.scan === 'passed' ? t('ai.skills.scanned') : t('ai.skills.review')}
            </span>
          </div>
          <p>{skill.desc}</p>
        </div>
        {activeTab === 'market'
          ? <Button actionId={`skill.${skill.id}.install`} emphasis="primary" density="compact" label={t('ai.discover.install')}
              onActivate={() => patch(skill.id, { installed: true, enabled: true })} />
          : <Switch checked={skill.enabled} aria-label={skill.name}
              onCheckedChange={checked => patch(skill.id, { enabled: checked })} />}
      </div>
    ));
  };
  return (
    <SettingsSection icon={ScrollText} title={t('ai.skills.title')} showHeading={false}>
      <Dialog open={importOpen} title={t('ai.skills.import')} width={440}
        closeLabel={t('common.close')} onDismiss={() => setImportOpen(false)}
        footer={<>
          <Button actionId="skill.import-cancel" emphasis="quiet" label={t('common.cancel')}
            onActivate={() => { setImportOpen(false); setAddr(''); setImportError(''); }} />
          <Button actionId="skill.import-confirm" emphasis="primary" label={t('ai.skills.import')}
            availability={addr.trim() ? { kind: 'enabled' }
              : { kind: 'disabled', reason: t('ai.skills.importHint') }}
            onActivate={doImport} />
        </>}>
        <div className="sk-resource-form" data-skill-import>
          <Field label={t('ai.skills.repository')} required description={t('ai.skills.importHint')}
            validation={importError ? { state: 'invalid', message: importError } : undefined}>
            <TextField aria-label={t('ai.skills.repository')} autoFocus leading={<Github size={14} />}
              placeholder="owner/repo" value={addr}
              onValueChange={value => { setAddr(value); setImportError(''); }}
              onEnter={event => { event.preventDefault(); doImport(); }} />
          </Field>
        </div>
      </Dialog>
      {/* Library Tabs primitive: 2px ink underline indicator, the single tab
          grammar shared with the avatar picker and every level-1/2 surface. */}
      <Tabs
        className="sk-skill-tabs"
        panelClassName="sk-skill-tab-panel"
        extra={<Button actionId="skill.import-open" emphasis="secondary" density="compact" leading={<Plus size={13} />}
          label={t('ai.skills.import')} onActivate={() => setImportOpen(true)} />}
        value={tab}
        onValueChange={value => setTab(value as typeof tab)}
        items={tabs.map(item => ({ id: item.id, label: item.label, content: renderSkillList(item.id) }))}
      />
    </SettingsSection>
  );
}
