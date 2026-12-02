import { useTranslation } from 'react-i18next';
import { Alert, Button, Icon, IconButton, TextField } from '@peers-touch/ui';

import type { useStationRegistry } from './useStationRegistry';

type StationRegistry = ReturnType<typeof useStationRegistry>;

interface StationSetupPanelProps {
  registry: StationRegistry;
  autoHint?: string;
  proceed?: {
    disabled: boolean;
    onActivate: () => void;
  };
}

/**
 * Station setup and management presentation. The registry owns mutations.
 */
export function StationSetupPanel({ registry, autoHint, proceed }: StationSetupPanelProps) {
  const { t } = useTranslation('common');
  const {
    entries,
    activeStationPeerId,
    inputValue,
    setInputValue,
    adding,
    feedback,
    selectRoute,
    handleAdd,
    handleRemove,
    clearFeedback,
  } = registry;

  return (
    <div className="pt-station-panel" data-pt-station-setup>
      {proceed && <Button
        actionId="auth.station.continue-to-login"
        emphasis="quiet"
        density="compact"
        className="pt-station-panel__proceed"
        availability={proceed.disabled
          ? {
              kind: 'disabled',
              reason: t('common.stationPicker.continueToLoginDisabled'),
            }
          : undefined}
        onActivate={proceed.onActivate}
      >
        <span style={{ fontSize: 12 }}>{t('common.stationPicker.continueToLogin')}</span>
      </Button>}
      <div className="pt-station-panel-title">{t('common.stationPicker.title')}</div>
      {autoHint && <p className="pt-station-panel__hint">{autoHint}</p>}
      <div className="pt-station-list">
        {entries.map((entry) => {
          const route = entry.routes.find((r) => r.route_id === entry.active_route_id);
          const isActive = entry.station_peer_id === activeStationPeerId;
          const status = route
            ? ({
                available: 'online',
                degraded: 'offline',
                unavailable: 'offline',
                revoked: 'offline',
              } as const)[route.health]
            : 'unknown';
          const displayName = entry.display_name?.trim();
          const name = displayName && displayName !== entry.station_peer_id
            ? displayName
            : t('common.stationPicker.fallbackLabel');
          return (
            <div key={entry.station_peer_id} className="pt-station-entry">
              <Button
                actionId={`auth.station.select.${entry.station_peer_id}`}
                fullWidth
                emphasis={isActive ? 'secondary' : 'quiet'}
                className="pt-station-row"
                aria-current={isActive || undefined}
                leading={<span className="pt-station-dot" data-status={status} />}
                trailing={isActive ? <Icon iconId="check" size={14} /> : undefined}
                onActivate={() => route && void selectRoute(entry, route)}
              >
                <span className="pt-station-entry-copy">
                  <span className="pt-station-entry-name" title={name}>{name}</span>
                  <span className="pt-station-entry-detail">
                    {route?.endpoint_origin && (
                      <span title={route.endpoint_origin}>{route.endpoint_origin}</span>
                    )}
                    <span title={entry.station_peer_id}>ID: {entry.station_peer_id}</span>
                  </span>
                </span>
              </Button>
              {!isActive && (
                <IconButton
                  actionId={`auth.station.remove.${entry.station_peer_id}`}
                  iconId="delete"
                  label={t('common.stationPicker.removeLabel', { station: name })}
                  emphasis="quiet"
                  density="compact"
                  onActivate={() => void handleRemove(entry)}
                />
              )}
            </div>
          );
        })}
        {entries.length === 0 && (
          <div className="pt-station-panel__empty">
            {t('common.stationPicker.empty')}
          </div>
        )}
      </div>
      <div className="pt-station-add">
        <TextField
          aria-label={t('common.stationPicker.inputLabel')}
          placeholder={t('common.stationPicker.placeholder')}
          value={inputValue}
          disabled={adding}
          leading={<Icon iconId="server" size={15} />}
          onValueChange={(value) => {
            setInputValue(value);
            clearFeedback();
          }}
          onEnter={() => void handleAdd()}
        />
        <IconButton
          actionId="auth.station.add"
          iconId="plus"
          label={t('common.stationPicker.addLabel')}
          emphasis="primary"
          availability={!inputValue.trim()
            ? { kind: 'disabled', reason: t('common.stationPicker.placeholder') }
            : undefined}
          onActivate={() => void handleAdd()}
        />
      </div>
      {feedback && <Alert tone={feedback.tone} title={feedback.text} />}
    </div>
  );
}
