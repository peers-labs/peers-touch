/**
 * Bridge between the native install records (C1/C5 SoT) and the frontend EP
 * registry (C2). Pure mapping — no Tauri/React access — so it is unit-testable
 * and shared by the bootstrap that loads installed plugins at startup.
 */
import {
  EXTENSION_POINTS,
  type ContributionDescriptor,
  type TrustTier,
} from './registry';
import type { InstalledRecord } from './api';

const TRUST_BY_SOURCE: Record<string, TrustTier> = {
  official: 'L0-official',
  'peers-official': 'L0-official',
};

// Rust trust tier (L0..L3) -> EP TrustTier. The tier is authoritative once a
// manifest signature/anchor or verified catalog registration set it.
const TIER_TO_TRUST: TrustTier[] = [
  'L0-official',
  'L1-verified',
  'L2-community',
  'L3-untrusted',
];

function trustFor(record: InstalledRecord): TrustTier {
  if (typeof record.trust_tier === 'number' && record.trust_tier >= 0 && record.trust_tier <= 3) {
    return TIER_TO_TRUST[record.trust_tier];
  }
  // No verifier-supplied tier: fall back to the pinned source heuristic. Never
  // infer officiality from the plugin id alone.
  return TRUST_BY_SOURCE[record.source_id] ?? 'L2-community';
}

/**
 * Map one installed record to EP contributions.
 *
 * - applet/storefront packages produce the main `ep.ui.surface` contribution;
 * - every D16 runtime binding produces its own surface contribution so the
 *   registry can reason about per-binding consent;
 * - skill/agent/mcp/provider kinds are bound by their dedicated loaders
 *   (B0/B2) and are not synthesised as UI surfaces here.
 */
export function installedRecordToContributions(
  record: InstalledRecord,
): ContributionDescriptor[] {
  const contributions: ContributionDescriptor[] = [];
  const trust = trustFor(record);
  const base = {
    pluginId: record.id,
    pluginVersion: record.version,
    trust,
    enabled: record.state === 'enabled',
  };

  if (record.plugin_type === 'applet' || record.plugin_type === 'storefront') {
    contributions.push({
      ...base,
      id: `${record.id}/surface.main`,
      ep: EXTENSION_POINTS.APPLET_SURFACE,
      name: record.name,
      title: record.name,
      order: 120,
      binding: 'B1-sandboxed-ui',
      placement: record.plugin_type === 'storefront' ? 'primary' : 'extension-zone',
      payload: {
        kind: 'applet-surface',
        revision: record.revision,
        dir: record.dir,
        state: record.state,
      },
    });
  }

  for (const runtime of record.runtimes ?? []) {
    // Only UI-capable runtimes become surfaces; backend/agent runtimes are
    // registered by their own binding loaders in C4/C5.
    if (!/lynx|ui|web/i.test(runtime.kind) && !/B1/.test(runtime.binding)) continue;
    contributions.push({
      ...base,
      id: `${record.id}/surface.${runtime.runtime_id}`,
      ep: EXTENSION_POINTS.APPLET_SURFACE,
      name: runtime.runtime_id,
      title: `${record.name} · ${runtime.runtime_id}`,
      order: 130,
      binding: 'B1-sandboxed-ui',
      placement: 'extension-zone',
      enabled: runtime.enabled && record.state === 'enabled',
      payload: {
        kind: 'applet-surface',
        runtimeId: runtime.runtime_id,
        dir: runtime.dir,
        consented: runtime.consented,
      },
    });
  }

  return contributions;
}
