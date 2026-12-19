/**
 * Composition root for the renderer → Rust D22 event bridge.
 *
 * Wires the pure {@link HostEventBridge} to the kernel event bus and the Tauri
 * `applets_ingest_host_event` command. The bridge is a desktop-only global
 * side effect; in a plain browser/test environment `isTauri()` is false and it
 * stays uninstalled. Install is idempotent and teardown releases the bus
 * subscription.
 */
import { isTauri, invoke } from '@tauri-apps/api/core';
import { HostEventBridge, type HostEventIngestSink, type HostEventSource } from '../extensibility/events/hostEventBridge';
import { eventBus } from '../kernel/events';
import type { EventType } from '../kernel/events/catalog';
import { log } from '../utils/logger';

const source: HostEventSource = {
  subscribeMany(types, handler) {
    const unsubscribe = types.map((type) =>
      eventBus.subscribe(type as EventType, (payload) => {
        handler({ type, payload });
      }),
    );
    return () => unsubscribe.forEach((off) => off());
  },
};

const sink: HostEventIngestSink = {
  ingest(topic, payload) {
    return invoke('applets_ingest_host_event', { topic, payload });
  },
};

let bridge: HostEventBridge | null = null;

export function installHostEventBridge(): void {
  if (bridge) return;
  if (!isTauri()) return;

  bridge = new HostEventBridge(source, sink, {
    onError: (error, { topic }) => {
      log.warn('hostEventBridge', 'failed to ingest host event', {
        topic,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  });
  bridge.start();
  log.info('hostEventBridge', 'installed');
}

export function teardownHostEventBridge(): void {
  bridge?.stop();
  bridge = null;
}
