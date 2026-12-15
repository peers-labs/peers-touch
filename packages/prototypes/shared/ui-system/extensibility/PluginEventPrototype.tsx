/**
 * PluginEventPrototype — interactive D22 evidence surface.
 *
 * A runnable lab over the pure `plugin-event-wrapper` model: pick a plugin
 * principal (trust tier + manifest + grants), choose a host event and
 * projection, subscribe through the wrapper/PEP, then publish host events
 * and inspect the projected frames, bounded-queue drops/lag and the audit
 * log. This is a prototype only: no Tauri/Rust, no real bus across runtimes.
 */
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine, AudioLines, Gauge, Radio, ScrollText, Send, ShieldCheck,
} from 'lucide-react';
import { Button, Segmented, Select, Switch } from '@peers-touch/ui';
import { usePrefs } from '../prefs';
import type { TrustTier } from './types';
import {
  HOST_EVENT_CATALOG,
  HostEventBus,
  PluginEventWrapper,
  resourceMatches,
  type EventAuditEntry,
  type EventGrant,
  type EventPrincipal,
  type Projection,
  type SubscribeResult,
  type WrapperFrame,
} from './plugin-event-wrapper';
import './plugin-event-lab.css';

type Locale = 'zh-CN' | 'en';

const COPY: Record<Locale, {
  title: string; sub: string; principal: string; policy: string; event: string;
  projection: string; grant: string; grantDesc: string; consent: string; consentDesc: string;
  fanout: string; fanoutDesc: string; subscribe: string; unsubscribe: string;
  publish: string; flood: string; drain: string; stats: string; frames: string;
  audit: string; emptyFrames: string; sensitivity: string; declared: string; granted: string;
  allow: string; deny: string; hint: string;
}> = {
  'zh-CN': {
    title: '插件事件能力 · 全开放总线 + 统一 Wrapper/PEP（D22）',
    sub: '宿主总线保持完整开放；插件只拿到按 manifest 声明 + 信任级 + owner grant + 同意裁决后的投影帧。试试低信任插件、敏感事件未同意、高扇出事件，以及灌爆队列后的丢帧与 lag 信号。',
    principal: '插件会话主体', policy: 'PEP 策略（对当前事件）', event: '宿主事件',
    projection: '请求投影', grant: 'owner grant 覆盖该事件', grantDesc: '关闭后该资源无授权，订阅被拒',
    consent: 'owner 单独同意（敏感/完整载荷）', consentDesc: '敏感事件或提升到 full 时需要',
    fanout: '显式放行高扇出事件', fanoutDesc: 'typing/presence 默认关闭，放行后也只给 signal',
    subscribe: '经 Wrapper 订阅', unsubscribe: '取消订阅', publish: '发布 1 条宿主事件',
    flood: '灌入 24 条（压背压）', drain: '拉取桥帧', stats: '队列统计', frames: '插件实际收到的投影帧',
    audit: '统一审计日志', emptyFrames: '还没有拉取到帧；先订阅并发布事件。',
    sensitivity: '敏感度', declared: 'manifest 已声明', granted: 'grant 已覆盖',
    allow: '允许', deny: '拒绝', hint: '授权矩阵、段通配、投影与背压的 30 条单测见 plugin-event-wrapper.test.ts。',
  },
  en: {
    title: 'Plugin events · open bus + unified Wrapper/PEP (D22)',
    sub: 'The host bus stays fully open; a plugin only receives projected frames after manifest declaration + trust tier + owner grant + consent. Try a low-trust plugin, an unconsented sensitive event, a high-fanout event, and flooding the queue to see drops and the lag signal.',
    principal: 'Plugin session principal', policy: 'PEP policy (for the selected event)', event: 'Host event',
    projection: 'Requested projection', grant: 'Owner grant covers this event', grantDesc: 'Off = no grant for the resource; subscribe is denied',
    consent: 'Explicit owner consent (sensitive/full payload)', consentDesc: 'Required for sensitive events or full elevation',
    fanout: 'Explicitly allow high-fanout events', fanoutDesc: 'typing/presence closed by default; even allowed stays signal',
    subscribe: 'Subscribe via Wrapper', unsubscribe: 'Unsubscribe', publish: 'Publish 1 host event',
    flood: 'Flood 24 events (backpressure)', drain: 'Drain bridge frames', stats: 'Queue stats', frames: 'Projected frames the plugin receives',
    audit: 'Unified audit log', emptyFrames: 'No frames drained yet — subscribe and publish an event.',
    sensitivity: 'Sensitivity', declared: 'manifest declared', granted: 'grant covered',
    allow: 'Allow', deny: 'Deny', hint: 'The 30 unit tests for the matrix, segment wildcards, projection and backpressure live in plugin-event-wrapper.test.ts.',
  },
};

interface LabPluginSpec {
  id: string;
  name: string;
  trust: TrustTier;
  capabilities: string[];
  declaredResources: string[];
  grants: EventGrant[];
  consents?: string[];
}

const PLUGINS: LabPluginSpec[] = [
  {
    id: 'peers.storefront', name: 'Peers Plugin Store', trust: 'L0-official',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.moment.*', 'event.task.*', 'event.chat.message.received'],
    grants: [{ resource: 'event.moment.*' }, { resource: 'event.task.*' }, { resource: 'event.chat.message.received' }],
  },
  {
    id: 'peers.dashboard', name: 'Dashboard', trust: 'L0-official',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.task.*', 'event.plugin.grant.revoked'],
    grants: [{ resource: 'event.task.*' }, { resource: 'event.plugin.grant.revoked' }],
  },
  {
    id: 'peers.hello', name: 'Hello', trust: 'L1-verified',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.task.*', 'event.moment.commented'],
    grants: [{ resource: 'event.task.*' }, { resource: 'event.moment.commented' }],
  },
  {
    id: 'community.market', name: 'Community Market', trust: 'L2-community',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.moment.*', 'event.chat.message.received'],
    grants: [{ resource: 'event.moment.*' }, { resource: 'event.chat.message.received' }],
  },
  {
    id: 'rogue.spy', name: 'Unknown Spy', trust: 'L3-untrusted',
    capabilities: ['events.subscribe'],
    declaredResources: ['event.auth.session.*', 'event.chat.message.received'],
    grants: [],
  },
];

function samplePayload(eventName: string, n: number): Record<string, unknown> {
  switch (eventName) {
    case 'moment.created':
      return { id: `m${n}`, momentId: 'mom-101', actorId: 'u-zhouhe', body: '周末书架见，记得带想交换的书。' };
    case 'moment.commented':
      return { id: `c${n}`, momentId: 'mom-101', actorId: 'u-zhouhe', body: '记得带那本植物图鉴。' };
    case 'task.completed':
      return { taskId: `task-${n}`, actorId: 'u-me', title: '共享书架二层整理' };
    case 'chat.message.received':
      return { messageId: `msg-${n}`, conversationId: 'c-life', senderId: 'u-ayan', text: '今晚下雨，交换日顺延。' };
    case 'auth.session.changed':
      return { sessionId: `sess-${n}`, actorId: 'u-me', device: 'macbook-pro' };
    case 'presence.typing':
      return { conversationId: 'c-life', seq: n };
    case 'plugin.grant.revoked':
      return { pluginId: 'community.market' };
    default:
      return { id: `${eventName}-${n}` };
  }
}

/** Imperative lab controller; React only mirrors its observable state. */
class EventLab {
  readonly bus = new HostEventBus();
  audit: EventAuditEntry[] = [];
  frames: WrapperFrame[] = [];
  lastResult: SubscribeResult | null = null;
  plugin: LabPluginSpec = PLUGINS[0];
  eventName = 'moment.commented';
  projection: Projection = 'full';
  grantOn = true;
  consentOn = false;
  fanoutOn = false;
  private wrapper!: PluginEventWrapper;
  private disposed = false;

  constructor() {
    this.rebuild();
  }

  private principal(): EventPrincipal {
    const resource = `event.${this.eventName}`;
    let grants = this.plugin.grants.map(g => ({ ...g }));
    if (!this.grantOn) {
      grants = grants.filter(g => !resourceMatches(g.resource, this.eventName));
    }
    if (this.fanoutOn) {
      grants = grants.map(g => resourceMatches(g.resource, this.eventName)
        ? { ...g, allowHighFanout: true } : g);
    }
    const consents = [...(this.plugin.consents ?? [])];
    if (this.consentOn) consents.push(resource);
    return {
      pluginId: this.plugin.id,
      trust: this.plugin.trust,
      capabilities: this.plugin.capabilities,
      declaredResources: this.plugin.declaredResources,
      grants,
      consents,
    };
  }

  rebuild(): void {
    this.wrapper?.dispose();
    this.disposed = false;
    this.wrapper = new PluginEventWrapper(this.bus, this.principal(), {
      queueCapacity: 8,
      onAudit: entry => { this.audit = [entry, ...this.audit].slice(0, 60); },
    });
  }

  /**
   * React StrictMode in dev runs mount→cleanup→mount; the unmount cleanup
   * disposes the ref-held lab. Recreate the wrapper on the next real action
   * so the singleton stays usable after that simulated teardown.
   */
  private ensure(): PluginEventWrapper {
    if (this.disposed) this.rebuild();
    return this.wrapper;
  }

  selectPlugin(plugin: LabPluginSpec): void {
    this.plugin = plugin;
    this.grantOn = true;
    this.consentOn = false;
    this.fanoutOn = false;
    this.lastResult = null;
    this.rebuild();
  }

  setEvent(eventName: string): void {
    this.eventName = eventName;
    this.grantOn = true;
    this.consentOn = false;
    this.fanoutOn = false;
    this.lastResult = null;
    this.rebuild();
  }

  setProjection(projection: Projection): void {
    this.projection = projection;
  }

  setGrant(on: boolean): void { this.grantOn = on; this.rebuild(); }
  setConsent(on: boolean): void { this.consentOn = on; this.rebuild(); }
  setFanout(on: boolean): void { this.fanoutOn = on; this.rebuild(); }

  subscribe(): SubscribeResult {
    this.lastResult = this.ensure().subscribe({ event: this.eventName, projection: this.projection });
    return this.lastResult;
  }

  unsubscribe(): void {
    this.ensure().unsubscribe(this.eventName);
  }

  publish(count: number): void {
    for (let i = 1; i <= count; i += 1) {
      this.bus.publish({
        name: this.eventName,
        payload: samplePayload(this.eventName, Date.now() % 100000 + i),
      });
    }
  }

  drain(): WrapperFrame[] {
    this.frames = this.ensure().drain();
    return this.frames;
  }

  stats(): ReturnType<PluginEventWrapper['getStats']> {
    return this.ensure().getStats();
  }

  dispose(): void {
    this.disposed = true;
    this.wrapper.dispose();
  }
}

export function PluginEventPrototype() {
  const locale = usePrefs().locale;
  const c = COPY[locale === 'en' ? 'en' : 'zh-CN'];
  const labRef = useRef<EventLab | null>(null);
  if (labRef.current === null) labRef.current = new EventLab();
  const lab = labRef.current;
  const [, setTick] = useState(0);
  const bump = () => setTick(v => v + 1);

  useEffect(() => () => lab.dispose(), [lab]);

  const descriptor = HOST_EVENT_CATALOG.find(d => d.name === lab.eventName);
  const sensitivity = descriptor?.sensitivity ?? 'normal';
  const declaredNow = lab.plugin.declaredResources.some(p => resourceMatches(p, lab.eventName));
  const grantedNow = lab.plugin.grants.some(g => resourceMatches(g.resource, lab.eventName));
  const stats = lab.stats();
  const result = lab.lastResult;

  return (
    <div className="sk-event-lab" data-plugin-event-lab>
      <header className="sk-event-lab-head">
        <h2 className="sk-event-lab-title">{c.title}</h2>
        <p className="sk-event-lab-sub">{c.sub}</p>
      </header>

      <div className="sk-event-lab-grid">
        <section className="sk-event-lab-card">
          <h4><ShieldCheck size={12} style={{ display: 'inline', marginRight: 6 }} />{c.principal}</h4>
          <div className="sk-event-principals" role="group" aria-label={c.principal}>
            {PLUGINS.map(plugin => (
              <button key={plugin.id} type="button" className="sk-event-principal"
                aria-pressed={lab.plugin.id === plugin.id}
                data-plugin-id={plugin.id} data-trust={plugin.trust}
                onClick={() => { lab.selectPlugin(plugin); bump(); }}>
                <span className="sk-event-principal-name">{plugin.id}</span>
                <span className="sk-event-principal-meta">
                  <span className="sk-event-tier" data-tier={plugin.trust}>{plugin.trust}</span>
                  {plugin.name}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="sk-event-lab-card">
          <h4><Radio size={12} style={{ display: 'inline', marginRight: 6 }} />{c.policy}</h4>

          <div className="sk-event-field">
            <label htmlFor="sk-event-name">{c.event}</label>
            <Select<string> appearance="ghost" aria-label={c.event}
              value={lab.eventName}
              onValueChange={value => { const next = Array.isArray(value) ? value[0] : value; if (next) { lab.setEvent(next); bump(); } }}
              options={HOST_EVENT_CATALOG.map(d => ({
                value: d.name,
                label: `${d.name} · ${d.sensitivity}`,
              }))} />
          </div>

          <div className="sk-event-row">
            <span className="sk-event-tier" data-tier={lab.plugin.trust}>{lab.plugin.trust}</span>
            <span className="sk-event-tier">{c.sensitivity}: {sensitivity}</span>
            <span className="sk-event-tier" data-tier={declaredNow ? 'L0-official' : 'L3-untrusted'}>
              {c.declared}: {declaredNow ? '✓' : '✕'}
            </span>
            <span className="sk-event-tier" data-tier={grantedNow ? 'L0-official' : 'L3-untrusted'}>
              {c.granted}: {grantedNow ? '✓' : '✕'}
            </span>
          </div>

          <div className="sk-event-field">
            <label>{c.projection}</label>
            <Segmented<Projection> density="compact" value={lab.projection}
              onValueChange={value => { if (value) { lab.setProjection(value); bump(); } }}
              options={[
                { value: 'full', label: 'full' },
                { value: 'minimized', label: 'minimized' },
                { value: 'signal', label: 'signal' },
              ]} />
          </div>

          <label className="sk-event-toggle">
            <Switch checked={lab.grantOn} aria-label={c.grant}
              onCheckedChange={on => { lab.setGrant(on); bump(); }} />
            <span>{c.grant}<br /><small style={{ color: 'var(--sk-text-3)' }}>{c.grantDesc}</small></span>
          </label>
          <label className="sk-event-toggle">
            <Switch checked={lab.consentOn} aria-label={c.consent}
              onCheckedChange={on => { lab.setConsent(on); bump(); }} />
            <span>{c.consent}<br /><small style={{ color: 'var(--sk-text-3)' }}>{c.consentDesc}</small></span>
          </label>
          {sensitivity === 'high-fanout' && (
            <label className="sk-event-toggle">
              <Switch checked={lab.fanoutOn} aria-label={c.fanout}
                onCheckedChange={on => { lab.setFanout(on); bump(); }} />
              <span>{c.fanout}<br /><small style={{ color: 'var(--sk-text-3)' }}>{c.fanoutDesc}</small></span>
            </label>
          )}

          <div className="sk-event-actions">
            <Button actionId="event-lab.subscribe" emphasis="primary" density="compact"
              label={c.subscribe} onActivate={() => { lab.subscribe(); bump(); }} />
            <Button actionId="event-lab.unsubscribe" emphasis="quiet" density="compact"
              label={c.unsubscribe} onActivate={() => { lab.unsubscribe(); bump(); }} />
          </div>

          {result && (
            <div className="sk-event-result" data-kind={result.ok ? 'allow' : 'deny'}
              data-subscribe-result={result.ok ? 'allowed' : result.reason}>
              {result.ok ? (
                <span><strong>{c.allow}</strong> · <code>{result.handleId}</code> · projection=<code>{result.projection}</code>{result.idempotent ? ' · idempotent' : ''}</span>
              ) : (
                <span><strong>{c.deny}</strong> · <code>{result.reason}</code> — {result.message}</span>
              )}
            </div>
          )}

          <div className="sk-event-actions">
            <Button actionId="event-lab.publish" emphasis="quiet" density="compact"
              leading={<Send size={13} />} label={c.publish}
              onActivate={() => { lab.publish(1); bump(); }} />
            <Button actionId="event-lab.flood" emphasis="quiet" density="compact"
              leading={<AudioLines size={13} />} label={c.flood}
              onActivate={() => { lab.publish(24); bump(); }} />
            <Button actionId="event-lab.drain" emphasis="quiet" density="compact"
              leading={<ArrowDownToLine size={13} />} label={c.drain}
              onActivate={() => { lab.drain(); bump(); }} />
          </div>

          <div className="sk-event-stats" data-event-stats>
            <div className="sk-event-stat"><b>{stats.subscriptions}</b><span>subscriptions</span></div>
            <div className="sk-event-stat"><b>{stats.queued}</b><span>queued</span></div>
            <div className="sk-event-stat" data-alert={stats.dropped > 0}><b>{stats.dropped}</b><span>dropped</span></div>
            <div className="sk-event-stat"><b>{stats.lagSignals}</b><span>lag signals</span></div>
          </div>
        </section>
      </div>

      <div className="sk-event-out">
        <section className="sk-event-lab-card">
          <h4><Gauge size={12} style={{ display: 'inline', marginRight: 6 }} />{c.frames}</h4>
          <div className="sk-event-list" data-event-frames>
            {lab.frames.length === 0
              ? <div className="sk-event-empty">{c.emptyFrames}</div>
              : lab.frames.map(frame => (
                <div key={frame.seq} className="sk-event-frame" data-lag={frame.event === 'event.lag' ? 'true' : 'false'}
                  data-frame-event={frame.event} data-projection={frame.projection}>
                  <div className="sk-event-frame-head">
                    <span className="sk-event-frame-name">{frame.event}</span>
                    <span className="sk-event-proj">{frame.projection}</span>
                    {frame.critical && <span className="sk-event-proj">critical</span>}
                  </div>
                  <pre>{JSON.stringify(frame.data, null, 2)}</pre>
                </div>
              ))}
          </div>
        </section>

        <section className="sk-event-lab-card">
          <h4><ScrollText size={12} style={{ display: 'inline', marginRight: 6 }} />{c.audit}</h4>
          <ul className="sk-event-audit" data-event-audit>
            {lab.audit.map(entry => (
              <li key={entry.seq} data-audit-outcome={entry.outcome}>
                <span className="sk-event-audit-seq">#{entry.seq}</span>
                <span className="sk-event-audit-main">
                  <span className="sk-event-audit-event">{entry.event}</span>
                  {entry.reason && <div className="sk-event-audit-reason">{entry.reason}</div>}
                </span>
                <span className="sk-event-audit-outcome" data-outcome={entry.outcome}>
                  {entry.outcome === 'allow' ? c.allow : c.deny}
                </span>
              </li>
            ))}
          </ul>
          <p className="sk-event-note">{c.hint}</p>
        </section>
      </div>
    </div>
  );
}
