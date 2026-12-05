import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Collapsible, CopyButton, ListRow, ListSection, Spin, Tag, Text } from '@peers-touch/ui';
import { networkCopy } from './network.copy';
import type { NetworkRead, NetworkSurfaceProps } from './network.types';
import './network.css';

/** The same readonly presentation consumes preview and runtime observations. */
export function NetworkSurface({ model: m, locale }: NetworkSurfaceProps) {
  const c = networkCopy(locale);
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => { setCopyFailed(false); }, [m.scopeKey]);
  const station = m.station.value;
  const route = station?.route;
  const copy = (value: string, label: string) => <CopyButton text={value} iconOnly
    label={`${c.copy} ${label}`} copiedLabel={c.copied} density="compact" emphasis="quiet"
    actionId={`network-copy-${label}`} onCopyError={() => setCopyFailed(true)} />;
  const value = (text: string, label?: string, technical = false) => (
    <span className="ptc-network__value" data-technical={technical || undefined}>
      <Text as={technical ? 'code' : 'span'} className="ptc-network__value-text">{text}</Text>
      {label && copy(text, label)}
    </span>
  );
  const time = (raw: string | null | undefined) => {
    if (!raw) return c.noTime;
    const parsed = new Date(raw);
    return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString(locale) : c.noTime;
  };
  const observation = (read: NetworkRead<unknown>, helper: string) => {
    const message = read.error ? `${read.value !== null ? c.stale : c.failed} ${read.error}` : helper;
    return <Text className="ptc-network__observation" tone={read.error ? 'secondary' : 'muted'}
      role={read.error ? 'status' : undefined} title={message} aria-label={message}>{message}</Text>;
  };
  const firstRead = (read: NetworkRead<unknown>, empty: string, help: string, content: ReactNode) => {
    if (read.value !== null) return content;
    return <div className="ptc-network__first-read" data-network-read={
      read.error ? 'error' : !read.initialized ? 'loading' : 'empty'}>
      {read.error ? <Alert variant="inline" tone="warning" title={c.failed} description={read.error} />
        : !read.initialized ? <Spin size="small" label={c.loading} />
          : <><Text strong>{empty}</Text><p><Text tone="secondary">{help}</Text></p></>}
    </div>;
  };

  return <div className="ptc-network" data-ui-surface="network" key={m.scopeKey}>
    <ListSection inset title={c.station} data-network-group="station"
      footer={m.station.value !== null ? observation(m.station, c.autoUpdate) : undefined}>
      {firstRead(m.station, c.noStation, c.noStationHelp, station && <>
        <ListRow label={<Text strong>{station.name || c.unnamed}</Text>}
          control={<Tag tone={station.bindingPhase === 'bound' ? 'success'
            : station.bindingPhase === 'failed' ? 'danger' : 'neutral'}>
            {c.binding[station.bindingPhase] ?? c.unknown}
          </Tag>} />
        {station.bindingError && <Alert variant="inline" tone="warning" description={station.bindingError} />}
        <ListRow label={route?.kind === 'relay' ? c.relayAddress : c.address}
          control={route?.origin ? value(route.origin, c.address) : c.noRoute} />
        <Collapsible title={<Text tone="secondary">{c.details}</Text>} className="ptc-network__technical"
          triggerProps={{ className: 'ptc-network__trigger', 'aria-label': `${c.station} · ${c.details}` }}>
          <ListRow label={c.stationId} layout="stacked" control={value(station.peerId, c.stationId, true)} />
          <ListRow label={c.verified} control={time(route?.lastVerifiedAt)} />
          <ListRow label={c.success} control={time(route?.lastSuccessAt)} />
          <Text tone="muted">{c.historyHelp}</Text>
        </Collapsible>
      </>)}
    </ListSection>

    <ListSection inset title={c.connection} data-network-group="connection">
      <ListRow label={c.realtime} control={<Tag tone={m.realtime === 'connected' ? 'success' : 'neutral'}>
        {m.realtime === 'connected' ? c.connected : m.realtime === 'disconnected' ? c.disconnected : c.unknown}
      </Tag>} />
      <ListRow label={c.route} control={route ? <Tag tone="neutral" data-network-route={route.kind}>
        {route.kind === 'direct' ? c.direct : c.relay}
      </Tag> : m.station.error ? c.unknown : !m.station.initialized ? <Spin size="small" label={c.loading} /> : c.noRoute} />
    </ListSection>

    <ListSection inset title={c.federations} data-network-group="federations"
      footer={m.federations.value !== null ? observation(m.federations, c.federationHelp) : undefined}>
      {firstRead(m.federations, c.noFederations, c.noFederationsHelp,
        m.federations.value?.length ? m.federations.value.map(fed => (
          <Collapsible key={fed.id} className="ptc-network__technical"
            title={<span className="ptc-network__identity">
              <Text truncate title={fed.name || c.unnamed} className="ptc-network__identity-text">{fed.name || c.unnamed}</Text>
              <Tag tone="neutral">{fed.status === 'active' ? c.enabled : fed.status ? c.disabled : c.unknown}</Tag>
            </span>} triggerProps={{ className: 'ptc-network__trigger',
              'aria-label': `${fed.name || c.unnamed} · ${c.details}` }}>
            <ListRow label={c.federationId} layout="stacked" control={value(fed.id, c.federationId, true)} />
          </Collapsible>
        )) : <div className="ptc-network__first-read" data-network-read="empty">
          <Text strong>{c.noFederations}</Text><p><Text tone="secondary">{c.noFederationsHelp}</Text></p>
        </div>)}
    </ListSection>
    {copyFailed && <Alert variant="inline" tone="warning" description={c.copyFailed} />}
  </div>;
}
