import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, WifiOff } from 'lucide-react';

import { useStationConnectionStore } from '../../store/stationConnection';
import { useSessionStore } from '../../store/session';
import { WindowDragRegion } from './WindowDragRegion';
import './stationConnectionChrome.css';

/**
 * Presentational blocking gate. Props-driven so the trigger/retry policy can
 * be unit-tested without a live Station or Tauri runtime.
 */
export interface StationDownGateViewProps {
  readonly stationName: string;
  readonly endpoint: string;
  readonly attempts: number;
  readonly retrying: boolean;
  readonly onRetry: () => void;
  readonly onBrowseCached: () => void;
}

export function StationDownGateView({
  stationName,
  endpoint,
  attempts,
  retrying,
  onRetry,
  onBrowseCached,
}: StationDownGateViewProps) {
  const { t } = useTranslation();
  const stationLabel = stationName || t('common.stationGate.defaultStation');
  return (
    <WindowDragRegion mode="deep">
      <div className="stgate-veil" role="alertdialog" aria-modal="true" aria-labelledby="stgate-title">
        <WindowDragRegion mode="none">
          <div className="stgate-card">
            <div className="stgate-glyph" aria-hidden="true">
              <WifiOff />
            </div>
            <h3 className="stgate-title" id="stgate-title">
              {t('common.stationGate.title')}
            </h3>
            <p className="stgate-desc">{t('common.stationGate.desc')}</p>
            <div className="stgate-station">
              <span className="stgate-dot" aria-hidden="true" />
              <span className="stgate-station-name">
                {endpoint ? `${stationLabel} · ${endpoint}` : stationLabel}
              </span>
            </div>
            <div className="stgate-meta">
              {attempts > 0 ? t('common.stationGate.attempts', { count: attempts }) : ' '}
            </div>
            <div className="stgate-actions">
              <button
                type="button"
                className="stgate-btn stgate-btn-primary"
                onClick={onRetry}
                disabled={retrying}
              >
                {retrying ? <span className="stgate-spin" aria-hidden="true" /> : <RefreshCw size={15} />}
                {retrying ? t('common.stationGate.reconnecting') : t('common.stationGate.retry')}
              </button>
              <button type="button" className="stgate-btn stgate-btn-ghost" onClick={onBrowseCached}>
                {t('common.stationGate.browseCache')}
              </button>
            </div>
            <p className="stgate-hint">
              {t('common.stationGate.hintPrefix')} <strong>{t('common.stationGate.hintStrong')}</strong>
            </p>
          </div>
        </WindowDragRegion>
      </div>
    </WindowDragRegion>
  );
}

/** Slim non-blocking pill for a dropped realtime channel while the control
 * plane is still reachable. */
export interface RealtimeReconnectPillViewProps {
  readonly retrying: boolean;
  readonly onRetry: () => void;
}

export function RealtimeReconnectPillView({ retrying, onRetry }: RealtimeReconnectPillViewProps) {
  const { t } = useTranslation();
  return (
    <div className="stpill" role="status">
      <span className="stpill-spin" aria-hidden="true" />
      <span>{t('common.stationGate.pill')}</span>
      <button type="button" className="stpill-retry" onClick={onRetry} disabled={retrying}>
        {t('common.action.retry')}
      </button>
    </div>
  );
}

/**
 * Shell-level Station connectivity chrome. The store is the single read model;
 * this host only owns retry scheduling and the per-outage dismiss choice.
 * Mounted once inside the authenticated ReadyView.
 */
export function StationConnectionChrome() {
  const controlPlane = useStationConnectionStore((s) => s.controlPlane);
  const loading = useStationConnectionStore((s) => s.loading);
  const stationName = useStationConnectionStore((s) => s.activeStationName);
  const endpoint = useStationConnectionStore((s) => s.activeRoute?.origin ?? '');
  const refresh = useStationConnectionStore((s) => s.refresh);
  const realtimeKnown = useStationConnectionStore((s) => s.realtimeKnown);
  const realtimeConnected = useStationConnectionStore((s) => s.realtimeConnected);
  const boundStation = useSessionStore((s) => s.stationPeerId);

  const [dismissed, setDismissed] = useState(false);
  const [attempts, setAttempts] = useState(0);

  // A fresh outage reopens the gate; recovery resets the attempt counter.
  useEffect(() => {
    if (controlPlane === 'unreachable') {
      setDismissed(false);
    } else {
      setAttempts(0);
    }
  }, [controlPlane]);

  // Exponential backoff auto-retry while the control plane is unreachable.
  useEffect(() => {
    if (controlPlane !== 'unreachable') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const tick = async () => {
      attempt += 1;
      setAttempts(attempt);
      await refresh().catch(() => undefined);
      if (cancelled) return;
      if (useStationConnectionStore.getState().controlPlane === 'unreachable') {
        const delay = Math.min(15_000, 1_500 * 2 ** Math.min(attempt, 4));
        timer = setTimeout(tick, delay);
      }
    };

    timer = setTimeout(tick, 1_200);
    const onOnline = () => { void refresh().catch(() => undefined); };
    window.addEventListener('online', onOnline);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [controlPlane, refresh]);

  const handleRetry = () => {
    setAttempts((value) => value + 1);
    void refresh().catch(() => undefined);
  };

  const hasBinding = Boolean(boundStation || stationName || endpoint);
  const showGate = controlPlane === 'unreachable' && hasBinding && !dismissed;
  const showPill = controlPlane === 'reachable' && realtimeKnown && !realtimeConnected;

  if (showGate) {
    return (
      <StationDownGateView
        stationName={stationName}
        endpoint={endpoint}
        attempts={attempts}
        retrying={loading}
        onRetry={handleRetry}
        onBrowseCached={() => setDismissed(true)}
      />
    );
  }
  if (showPill) {
    return <RealtimeReconnectPillView retrying={loading} onRetry={handleRetry} />;
  }
  return null;
}
