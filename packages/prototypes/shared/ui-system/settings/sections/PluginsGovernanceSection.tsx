/**
 * Plugins / Extensions governance section for the North Star desktop
 * prototype (D21/D22).
 *
 * This is host↔plugin relationship configuration only:
 *  - rail entry visibility (the bottom slot that opens the active storefront)
 *  - default storefront choice
 *  - trust / capability grants and revoke (the same conceptual control plane
 *    as D15/D22; the prototype uses sample data, not the real kernel)
 * Plugin-internal business settings stay inside the plugin's own surface.
 */
import { useState } from 'react';
import { Blocks, ShieldCheck } from 'lucide-react';
import { Button, ListRow, ListSection, Select, Switch } from '@peers-touch/ui';
import { usePrefs } from '../../prefs';
import { pluginEntryPref, usePluginEntryPref } from '../../extensibility/plugin-entry-pref';
import '../settings.css';

const HEADING_ICON = 14;

type Copy = {
  entrySectionTitle: string;
  entryTitle: string;
  entryDesc: string;
  defaultTitle: string;
  defaultDesc: string;
  openStore: string;
  eventLab: string;
  eventLabDesc: string;
  sourceTitle: string;
  sourceDesc: string;
  grantsTitle: string;
  grantsDesc: string;
  trust: string;
  caps: string;
  revoke: string;
  revoked: string;
  restore: string;
  l0: string;
  l1: string;
  granted: string;
};

const COPY: Record<'zh-CN' | 'en', Copy> = {
  'zh-CN': {
    entrySectionTitle: '插件入口',
    entryTitle: '在左侧导航显示插件入口',
    entryDesc: '关闭后隐藏左下角插件/商店入口；已安装插件仍可从设置与 Applets 打开。',
    defaultTitle: '默认插件商店',
    defaultDesc: '左下角入口打开的 storefront 插件；可安装多个市场并选择默认。',
    openStore: '打开插件商店',
    eventLab: '事件能力授权实验室',
    eventLabDesc: '演示全开放总线 + Wrapper/PEP 的授权矩阵、投影、同意与背压丢帧（D22）。',
    sourceTitle: '默认插件源',
    sourceDesc: '预置官方 peers-plugins Git 源；仅手动显式安装，不会自动植入。',
    grantsTitle: '插件授权与信任',
    grantsDesc: '能力授予来自清单声明 + 信任级 + 你的同意；插件不能自封信任。',
    trust: '信任',
    caps: '能力',
    revoke: '吊销',
    revoked: '已吊销',
    restore: '恢复',
    l0: 'L0 官方',
    l1: 'L1 已验证',
    granted: '已授权',
  },
  en: {
    entrySectionTitle: 'Plugin entry',
    entryTitle: 'Show plugin entry in the rail',
    entryDesc: 'Hides the bottom-left store entry when off. Installed plugins still open from Settings and Applets.',
    defaultTitle: 'Default plugin store',
    defaultDesc: 'The storefront opened by the bottom-left entry. Multiple marketplaces can be installed and one chosen.',
    openStore: 'Open plugin store',
    eventLab: 'Event capability lab',
    eventLabDesc: 'Explore the open bus + Wrapper/PEP matrix, projection, consent and backpressure drops (D22).',
    sourceTitle: 'Default plugin source',
    sourceDesc: 'The official peers-plugins Git source is preloaded; installs are always explicit, never zero-touch.',
    grantsTitle: 'Plugin grants & trust',
    grantsDesc: 'Grants derive from the manifest plus trust tier and your consent; a plugin cannot self-assert trust.',
    trust: 'Trust',
    caps: 'Capabilities',
    revoke: 'Revoke',
    revoked: 'Revoked',
    restore: 'Restore',
    l0: 'L0 official',
    l1: 'L1 verified',
    granted: 'Granted',
  },
};

interface GrantRow {
  id: string;
  name: string;
  tier: 'L0' | 'L1';
  capabilities: string;
}

const INITIAL_GRANTS: GrantRow[] = [
  { id: 'peers.storefront', name: 'Peers Plugin Store', tier: 'L0', capabilities: 'store.listSources · store.listEntries · store.addSource · store.install · store.uninstall' },
  { id: 'peers.dashboard', name: 'Dashboard', tier: 'L0', capabilities: 'admin.overview.read · admin.plugins.* · admin.gateway.revoke' },
  { id: 'peers.hello', name: 'Hello', tier: 'L1', capabilities: 'app.getContext · storage.get/set' },
];

export function PluginsGovernanceSection({ onOpenMarket, onOpenEventLab }: {
  onOpenMarket?: () => void;
  onOpenEventLab?: () => void;
}) {
  const locale = usePrefs().locale;
  const t = COPY[locale === 'en' ? 'en' : 'zh-CN'];
  const entry = usePluginEntryPref();
  const [revoked, setRevoked] = useState<Record<string, boolean>>({});

  return (
    <>
      <ListSection inset icon={<Blocks size={HEADING_ICON} strokeWidth={1.8} />}
        title={t.entrySectionTitle}
        description="Plugin entry visibility and default storefront (D21).">
        <ListRow label={t.entryTitle} description={t.entryDesc}
          control={<Switch checked={entry.entryVisible} aria-label={t.entryTitle}
            data-plugin-entry-toggle="true"
            onCheckedChange={(checked) => pluginEntryPref.setEntryVisible(checked)} />} />
        <ListRow label={t.defaultTitle} description={t.defaultDesc}
          control={<Select<string> appearance="ghost" aria-label={t.defaultTitle}
            value={entry.defaultStorefront}
            onValueChange={(value) => pluginEntryPref.setDefaultStorefront((Array.isArray(value) ? value[0] : value) ?? 'peers.storefront')}
            options={[
              { value: 'peers.storefront', label: 'Peers Plugin Store' },
              { value: 'community.market', label: 'Community Market' },
            ]} />} />
        <ListRow label={t.sourceTitle} description={t.sourceDesc}
          control={<Button actionId="plugins.open-store" emphasis="quiet" density="compact"
            label={t.openStore} onActivate={onOpenMarket} />} />
        <ListRow label={t.eventLab} description={t.eventLabDesc}
          control={<Button actionId="plugins.open-event-lab" emphasis="quiet" density="compact"
            label={t.eventLab} onActivate={onOpenEventLab} data-event-lab-entry="true" />} />
      </ListSection>

      <ListSection inset icon={<ShieldCheck size={HEADING_ICON} strokeWidth={1.8} />}
        title={t.grantsTitle} description={t.grantsDesc}>
        {INITIAL_GRANTS.map((grant) => {
          const isRevoked = !!revoked[grant.id];
          return (
            <ListRow key={grant.id}
              label={`${grant.name} · ${grant.id}`}
              description={`${t.trust}: ${grant.tier === 'L0' ? t.l0 : t.l1} · ${t.caps}: ${grant.capabilities}`}
              control={
                <Button actionId={`plugins.revoke.${grant.id}`}
                  emphasis="quiet" density="compact" tone={isRevoked ? undefined : 'danger'}
                  label={isRevoked ? t.restore : t.revoke}
                  aria-pressed={isRevoked}
                  data-plugin-grant={grant.id} data-revoked={isRevoked ? 'true' : 'false'}
                  onActivate={() => setRevoked((prev) => ({ ...prev, [grant.id]: !prev[grant.id] }))} />
              } />
          );
        })}
      </ListSection>
    </>
  );
}
