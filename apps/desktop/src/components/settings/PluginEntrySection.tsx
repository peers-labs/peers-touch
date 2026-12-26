import { useTranslation } from 'react-i18next';
import { Blocks } from 'lucide-react';

import { Select, Switch } from '@peers-touch/ui';

import { usePluginEntryStore } from '../../store/pluginEntry';
import { useInstalledPlugins } from '../../extensibility/useInstalledPlugins';
import { OFFICIAL_STOREFRONT_PLUGIN_ID } from './PluginSourcesSection';
import { SettingsSection } from './SettingsLayout';

/**
 * Host governance for the permanent rail extension entry (D21 + rev50 taxonomy).
 *
 * The preference is device-local and only controls rail visibility; the entry
 * opens the intrinsic Plugins home and exists regardless of whether a
 * storefront is installed. With several stores the user picks the default
 * storefront here. A single installed store needs no chooser.
 */
export function PluginEntrySection() {
  const { t } = useTranslation('settings');
  const entryVisible = usePluginEntryStore((state) => state.entryVisible);
  const setEntryVisible = usePluginEntryStore((state) => state.setEntryVisible);
  const defaultStorefrontId = usePluginEntryStore((state) => state.defaultStorefrontId);
  const setDefaultStorefrontId = usePluginEntryStore((state) => state.setDefaultStorefrontId);
  const { records } = useInstalledPlugins();
  const storefronts = records.filter((record) => record.plugin_type === 'storefront');
  const storefront = records.find((record) => record.id === OFFICIAL_STOREFRONT_PLUGIN_ID);
  const storefrontEnabled = storefront?.state === 'enabled';
  const showDefaultStore = storefronts.length >= 2;
  const selectedStore = storefronts.some((record) => record.id === defaultStorefrontId)
    ? defaultStorefrontId
    : (storefronts[0]?.id ?? OFFICIAL_STOREFRONT_PLUGIN_ID);

  return (
    <SettingsSection
      icon={<Blocks size={18} />}
      title={t('settings.extensions.entrySectionTitle')}
      subtitle={t('settings.extensions.entrySectionSubtitle')}
    >
      <div
        data-pt-plugin-entry-row
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          padding: '4px 2px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>
            {t('settings.extensions.entryTitle')}
          </div>
          <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2, lineHeight: 1.5 }}>
            {t('settings.extensions.entryDesc')}
          </div>
          {entryVisible && storefront && !storefrontEnabled ? (
            <div data-pt-plugin-entry-hint style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
              {t('settings.extensions.entryDisabledHint')}
            </div>
          ) : null}
        </div>
        <Switch
          checked={entryVisible}
          aria-label={t('settings.extensions.entryTitle')}
          data-plugin-entry-toggle="true"
          onCheckedChange={setEntryVisible}
        />
      </div>
      {showDefaultStore ? (
        <div
          data-pt-default-store-row
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            padding: '10px 2px 4px',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>
              {t('settings.extensions.defaultStoreTitle')}
            </div>
            <div style={{ fontSize: 12, opacity: 0.6, marginTop: 2, lineHeight: 1.5 }}>
              {t('settings.extensions.defaultStoreDesc')}
            </div>
          </div>
          <Select<string>
            appearance="ghost"
            aria-label={t('settings.extensions.defaultStoreTitle')}
            value={selectedStore}
            data-pt-default-store="true"
            onValueChange={(value) => setDefaultStorefrontId((Array.isArray(value) ? value[0] : value) ?? selectedStore)}
            options={storefronts.map((record) => ({ value: record.id, label: record.name }))}
          />
        </div>
      ) : null}
    </SettingsSection>
  );
}
