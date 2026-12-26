import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Icon, IconButton, Spin } from '@peers-touch/ui';

import { useMobileI18n } from '../../app/mobileI18n';
import logo from '../../assets/logo.png';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import type { AuthRuntimeSnapshot } from '../../runtimes/authRuntime';
import { AccessGateHost } from '../auth/AccessGateHost';
import type {
  AccessDecision,
  RememberedLoginAccount,
  StationLoginInput,
} from '../auth/authSession';
import {
  StationSelector,
  stationAvailabilityState,
  type StationSelectorSurfaceFixture,
} from '../station/StationSelector';
import { stationDisplayName } from '../station/stationDisplayName';
import { resolveDevDefaultStationUrl } from '../station/devDefaultStation';
import {
  activeStationEntry,
  type StoredStationRegistry,
} from '../station/stationRegistry';
import type { XConfigSuggestion } from '../../services/mobileCommands';

export interface EntryGateProps {
  decision: AccessDecision | null;
  stationLabel: string;
  stationUrl: string;
  error: string | null;
  loading: boolean;
  rememberedAccounts: RememberedLoginAccount[];
  onForgetAccount: (email: string) => Promise<void>;
  oauthOverride?: Partial<AuthRuntimeSnapshot>;
  forceSessionExpired?: boolean;
  onBack: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onLogin: (input: Omit<StationLoginInput, 'stationPeerId' | 'stationUrl'>) => Promise<void>;
  onInviteCode: (code: string) => Promise<void>;
  onSchemaSubmit: (values: Record<string, string | boolean | number>) => Promise<void>;
}

export function EntryScreen({
  registry,
  error,
  checking,
  verifyingUrls,
  checkedUrls,
  suggestions,
  surfaceFixture,
  handshake = false,
  gate = null,
  onAddStation,
  onSelectSuggestion,
  onSelectStation,
  onRemoveStation,
  onContinue,
  onScan,
}: {
  registry: StoredStationRegistry;
  error: string | null;
  checking: boolean;
  verifyingUrls: string[];
  checkedUrls: string[];
  suggestions: XConfigSuggestion[];
  surfaceFixture?: StationSelectorSurfaceFixture;
  handshake?: boolean;
  gate?: EntryGateProps | null;
  onAddStation: (stationUrl: string) => boolean | Promise<boolean>;
  onSelectSuggestion: (seedId: string) => boolean | Promise<boolean>;
  onSelectStation: (stationPeerId: string) => void | Promise<void>;
  onRemoveStation: (stationPeerId: string) => void;
  onContinue: () => void | Promise<void>;
  onScan?: () => void;
}) {
  const { t } = useMobileI18n();
  const activeStation = activeStationEntry(registry);
  const [changing, setChanging] = useState(false);
  const devDefaultStation = useMemo(() => resolveDevDefaultStationUrl(), []);
  const devStationAttempted = useRef(false);

  // Development convenience: `make mobile` exports the Profile Station via
  // VITE_DEFAULT_STATION_URL. On a clean registry, verify and add it once so
  // the origin does not have to be typed; production/acceptance surfaces
  // never supply it, and X Config remains the cloud-suggestion tier.
  useEffect(() => {
    if (!devDefaultStation || devStationAttempted.current) return;
    if (registry.entries.length > 0 || gate?.decision) return;
    devStationAttempted.current = true;
    void onAddStation(devDefaultStation);
  }, [devDefaultStation, registry.entries.length, gate?.decision, onAddStation]);

  // A fresh gate attempt means the picked Station is active again; collapse
  // the inline Station list without an extra round trip.
  useEffect(() => {
    if (gate?.decision?.attemptId) setChanging(false);
  }, [gate?.decision?.attemptId]);

  const activeStationDisplayName = activeStation
    ? stationDisplayName(
        activeStation.label,
        activeStation.url,
        t('common.stationPicker.fallbackLabel'),
      )
    : null;
  const gateActive = Boolean(gate?.decision) && !changing;
  const showSelector = !gate?.decision || changing;
  const firstStation = showSelector && registry.entries.length === 0;
  const verifyingActive = Boolean(
    activeStation && verifyingUrls.includes(activeStation.url),
  );
  const activeStatus = activeStation
    ? stationAvailabilityState(
        activeStation,
        verifyingUrls.includes(activeStation.url),
        checkedUrls.includes(activeStation.url),
      )
    : 'unknown';

  return (
    <main
      className={`launch-screen entry-screen${gateActive ? ' entry-screen--gate' : ''}`}
      data-product-surface={
        gateActive ? 'entry.access-gate' : 'entry.station-selection'
      }
    >
      <div className="launch-topbar entry-topbar">
        {onScan ? (
          <IconButton
            actionId="entry.scan"
            iconId="scan-line"
            iconSize={19}
            label={t('mobile.deviceLink.scan')}
            emphasis="quiet"
            onActivate={onScan}
          />
        ) : null}
        <LanguageSwitcher />
      </div>

      <section className="launch-content" aria-labelledby="entry-title">
        <header className="launch-brand">
          <img src={logo} alt="Peers Touch" className="launch-brand-logo" />
          <div className="launch-brand-copy">
            <h1 id="entry-title">{t('mobile.launch.title')}</h1>
            {activeStation && activeStationDisplayName ? (
              <p className="launch-active-target">
                <span className="launch-active-target-name">
                  {activeStationDisplayName}
                </span>
                <span className="launch-active-target-origin">
                  {displayStationOrigin(activeStation.url)}
                </span>
              </p>
            ) : null}
          </div>
        </header>

        <div className="launch-form-scroll">
        {activeStation && gate?.decision && !changing ? (
          <div
            className="entry-active-station"
            data-product-surface="entry.active-station-summary"
          >
            <span className="entry-active-station-copy">
              <span className="entry-active-station-name">
                {activeStationDisplayName}
              </span>
              <span className="entry-active-station-origin">
                {displayStationOrigin(activeStation.url)}
              </span>
              <span className={`entry-active-station-status ${activeStatus}`}>
                {verifyingActive || checking
                  ? t('mobile.launch.validating')
                  : activeStatus === 'online'
                    ? t('mobile.launch.verified')
                    : activeStatus === 'offline'
                      ? t('mobile.launch.unavailable')
                      : t('mobile.launch.unknown')}
              </span>
            </span>
            <Button
              actionId="entry.change-station"
              emphasis="quiet"
              density="comfortable"
              data-entry-action="change-station"
              availability={checking ? { kind: 'disabled', reason: t('mobile.launch.validating') } : undefined}
              leading={<Icon iconId="pen-line" size={14} aria-hidden="true" />}
              onActivate={() => setChanging(true)}
            >
              {t('mobile.launch.changeStation')}
            </Button>
          </div>
        ) : null}

        {handshake && !gate?.decision ? (
          <div
            className="entry-handshake"
            role="status"
            data-product-surface="entry.station-handshake"
          >
            <Spin active size="small" />
            <span>{t('mobile.launch.validating')}</span>
          </div>
        ) : null}

        {showSelector ? (
          <div className={`launch-panel${firstStation ? ' launch-panel--first-station' : changing ? ' launch-panel--changing' : ''}`}>
            <StationSelector
              activeStationPeerId={registry.activeStationPeerId}
              entries={registry.entries}
              error={error}
              checking={checking}
              verifyingUrls={verifyingUrls}
              checkedUrls={checkedUrls}
              suggestions={suggestions}
              surfaceFixture={surfaceFixture}
              onAdd={onAddStation}
              onSelectSuggestion={onSelectSuggestion}
              onSelect={onSelectStation}
              onRemove={onRemoveStation}
              onScan={undefined}
            />
            {!gate?.decision ? (
              <div className="launch-actions">
                <Button
                  actionId="entry.continue"
                  emphasis="primary"
                  fullWidth
                  execution={checking ? 'pending' : 'idle'}
                  availability={!activeStation || !checkedUrls.includes(activeStation?.url ?? '')
                    || verifyingUrls.includes(activeStation?.url ?? '')
                    ? { kind: 'disabled', reason: t(!activeStation
                        ? 'mobile.launch.selectStationRequired'
                        : verifyingActive ? 'mobile.launch.validating' : 'mobile.launch.verifyStationRequired') }
                    : undefined}
                  onActivate={() => void onContinue()}
                >
                  {t('mobile.launch.continue')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {gateActive && gate ? (
          <AccessGateHost
            embedded
            decision={gate.decision}
            stationLabel={gate.stationLabel}
            stationUrl={gate.stationUrl}
            error={gate.error}
            loading={gate.loading}
            rememberedAccounts={gate.rememberedAccounts}
            onForgetAccount={gate.onForgetAccount}
            oauthOverride={gate.oauthOverride}
            forceSessionExpired={gate.forceSessionExpired}
            onBack={gate.onBack}
            onRefresh={gate.onRefresh}
            onLogin={gate.onLogin}
            onInviteCode={gate.onInviteCode}
            onSchemaSubmit={gate.onSchemaSubmit}
          />
        ) : null}
        </div>
      </section>
    </main>
  );
}

function displayStationOrigin(url: string): string {
  return url.replace(/^https?:\/\//, '');
}
