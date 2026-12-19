import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Blocks, Puzzle, Sparkles, AppWindow } from 'lucide-react';
import { SettingsContainer, SettingsSection } from './SettingsLayout';
import { EXTENSION_POINTS, type ContributionDescriptor } from '../../extensibility/registry';
import { useExtensionContributions } from '../../extensibility/useExtensionContributions';
import { ExtensionsInstalledPanel } from './ExtensionsInstalledPanel';
import { PluginSourcesSection } from './PluginSourcesSection';

/**
 * First UEA EP-driven settings surface (C2/C3).
 *
 * Its entries are NOT a private hardcoded array: they are the live
 * `ep.command` / `ep.settings.section` / `ep.ui.surface` contributions in the
 * global Extension Registry. Installing a B0 skill or B1 applet registers
 * here without host code changes; uninstalling unregisters and the entry
 * disappears.
 */
export function ExtensionsSettingsTab() {
  const { t } = useTranslation('settings');
  const commands = useExtensionContributions(EXTENSION_POINTS.COMMAND);
  const sections = useExtensionContributions(EXTENSION_POINTS.SETTINGS_SECTION);
  const surfaces = useExtensionContributions(EXTENSION_POINTS.APPLET_SURFACE);
  // Remount the installed panel after an install so its records.json list and
  // the EP registry projection pick up the new revision.
  const [installTick, setInstallTick] = useState(0);

  return (
    <SettingsContainer tier="narrow">
      <PluginSourcesSection onInstalled={() => setInstallTick((tick) => tick + 1)} />
      <ExtensionsInstalledPanel key={installTick} />
      <SettingsSection
        icon={<Puzzle size={18} />}
        title={t('settings.extensions.title')}
        subtitle={t('settings.extensions.subtitle')}
      >
        <ContributionGroup
          testId="ep-surfaces"
          icon={<AppWindow size={15} />}
          heading={t('settings.extensions.surfacesTitle')}
          empty={t('settings.extensions.emptySurfaces')}
          contributions={surfaces}
        />
        <ContributionGroup
          testId="ep-commands"
          icon={<Sparkles size={15} />}
          heading={t('settings.extensions.commandsTitle')}
          empty={t('settings.extensions.emptyCommands')}
          contributions={commands}
        />
        <ContributionGroup
          testId="ep-sections"
          icon={<Blocks size={15} />}
          heading={t('settings.extensions.sectionsTitle')}
          empty={t('settings.extensions.emptySections')}
          contributions={sections}
        />
      </SettingsSection>
    </SettingsContainer>
  );
}

function ContributionGroup({
  testId,
  icon,
  heading,
  empty,
  contributions,
}: {
  readonly testId: string;
  readonly icon: ReactNode;
  readonly heading: string;
  readonly empty: string;
  readonly contributions: ContributionDescriptor[];
}) {
  return (
    <div data-pt-extension-group={testId} style={{ padding: '4px 0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 13,
          fontWeight: 600,
          margin: '8px 4px',
        }}
      >
        {icon}
        <span>{heading}</span>
        <span data-pt-extension-count={testId} style={{ fontWeight: 400, opacity: 0.6 }}>
          {contributions.length}
        </span>
      </div>
      {contributions.length === 0 ? (
        <p data-pt-extension-empty={testId} style={{ margin: '4px 8px 12px', opacity: 0.65, fontSize: 13 }}>
          {empty}
        </p>
      ) : (
        contributions.map((contribution) => (
          <div
            key={contribution.id}
            data-pt-extension-contribution={contribution.id}
            data-pt-plugin-id={contribution.pluginId}
            data-pt-trust={contribution.trust}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
              padding: '10px 12px',
              borderRadius: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>{contribution.title}</span>
              <span
                data-pt-extension-kind={contribution.binding}
                style={{ fontSize: 11, opacity: 0.6, border: '1px solid currentColor', borderRadius: 999, padding: '0 8px' }}
              >
                {contribution.binding}
              </span>
            </div>
            {contribution.description ? (
              <span style={{ fontSize: 13, opacity: 0.75 }}>{contribution.description}</span>
            ) : null}
            <span style={{ fontSize: 12, opacity: 0.55 }}>
              {contribution.pluginId} · v{contribution.pluginVersion} · {contribution.trust}
            </span>
          </div>
        ))
      )}
    </div>
  );
}
