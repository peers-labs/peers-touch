import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Blocks, ChevronRight, Puzzle, Sparkles, AppWindow } from 'lucide-react';
import { SettingsContainer, SettingsSection } from './SettingsLayout';
import { EXTENSION_POINTS, type ContributionDescriptor } from '../../extensibility/registry';
import { useExtensionContributions } from '../../extensibility/useExtensionContributions';
import './ExtensionPointDiagnostics.css';

/**
 * Developer-facing projection of the live UEA extension-point registry.
 *
 * The ordinary Extensions page follows the confirmed prototype and only shows
 * the entry switch, plugin sources and the grouped installed inventory. This
 * diagnostic reads the same `ep.command` / `ep.settings.section` /
 * `ep.ui.surface` contributions for troubleshooting and seam acceptance. It is
 * intentionally collapsed by default because its rows carry registry ids,
 * binding codes and trust tiers rather than user-facing copy.
 */
export function ExtensionPointDiagnostics() {
  const { t } = useTranslation('settings');
  const commands = useExtensionContributions(EXTENSION_POINTS.COMMAND);
  const sections = useExtensionContributions(EXTENSION_POINTS.SETTINGS_SECTION);
  const surfaces = useExtensionContributions(EXTENSION_POINTS.APPLET_SURFACE);
  const total = commands.length + sections.length + surfaces.length;

  return (
    <SettingsContainer tier="narrow">
      <SettingsSection
        icon={<Puzzle size={18} />}
        title={t('settings.epDiagnostics.title')}
        subtitle={t('settings.epDiagnostics.subtitle')}
      >
        <details className="ep-diagnostics-details" data-ep-diagnostics={total}>
          <summary
            className="ep-diagnostics-summary"
            data-ep-diagnostics-toggle="true"
          >
            <ChevronRight size={15} strokeWidth={2} className="ep-diagnostics-chevron" />
            <span>{t('settings.epDiagnostics.toggle')}</span>
            <span data-pt-extension-count="ep-diagnostics" className="ep-diagnostics-total">
              {total}
            </span>
          </summary>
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
        </details>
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
