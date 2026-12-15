import { describe, expect, it } from 'vitest';

import type { InstalledRecord } from './api';
import { installedRecordToContributions } from './register-installed';

function record(overrides: Partial<InstalledRecord> = {}): InstalledRecord {
  return {
    id: 'peers.vocab',
    name: 'Vocab',
    plugin_type: 'agent',
    version: '0.1.0',
    source_id: 'official',
    revision: 'abc123',
    dir: 'installed/peers.vocab/abc123',
    integrity: 'sha256:dead',
    state: 'installed',
    installed_at: 1,
    updated_at: 1,
    history: [],
    runtimes: [],
    ...overrides,
  };
}

describe('installedRecordToContributions', () => {
  it('maps an applet package to one main surface', () => {
    const contributions = installedRecordToContributions(
      record({ plugin_type: 'applet', id: 'peers.hello', name: 'Hello' }),
    );
    expect(contributions).toHaveLength(1);
    expect(contributions[0].ep).toBe('ep.ui.surface');
    expect(contributions[0].id).toBe('peers.hello/surface.main');
    expect(contributions[0].trust).toBe('L0-official');
    expect(contributions[0].binding).toBe('B1-sandboxed-ui');
  });

  it('does not synthesise UI surfaces for pure agent/mcp packages', () => {
    expect(installedRecordToContributions(record({ plugin_type: 'mcp' }))).toEqual([]);
  });

  it('maps lynx UI runtimes and preserves per-runtime consent/enabled', () => {
    const contributions = installedRecordToContributions(
      record({
        plugin_type: 'agent',
        state: 'enabled',
        runtimes: [
          { runtime_id: 'ui', kind: 'lynx', binding: 'B1-sandboxed-ui', dir: 'd/ui', consented: true, enabled: true },
          { runtime_id: 'backend', kind: 'native', binding: 'B2-process', dir: 'd/backend', consented: false, enabled: false },
        ],
      }),
    );
    expect(contributions).toHaveLength(1);
    expect(contributions[0].id).toBe('peers.vocab/surface.ui');
    expect(contributions[0].enabled).toBe(true);
    expect(contributions[0].payload).toMatchObject({ consented: true });
  });

  it('defaults non-official sources to community trust', () => {
    const contributions = installedRecordToContributions(
      record({ plugin_type: 'applet', source_id: 'user-tap' }),
    );
    expect(contributions[0].trust).toBe('L2-community');
  });

  it('prefers the verifier-supplied numeric trust tier over the source heuristic', () => {
    const verified = installedRecordToContributions(
      record({ plugin_type: 'applet', source_id: 'user-tap', trust_tier: 1 }),
    );
    expect(verified[0].trust).toBe('L1-verified');

    const officialBySignature = installedRecordToContributions(
      record({ plugin_type: 'applet', source_id: 'user-tap', trust_tier: 0 }),
    );
    expect(officialBySignature[0].trust).toBe('L0-official');

    const untrusted = installedRecordToContributions(
      record({ plugin_type: 'applet', source_id: 'official', trust_tier: 3 }),
    );
    expect(untrusted[0].trust).toBe('L3-untrusted');
  });

  it('ignores out-of-range trust tiers and falls back to the heuristic', () => {
    const contributions = installedRecordToContributions(
      record({ plugin_type: 'applet', source_id: 'user-tap', trust_tier: 9 }),
    );
    expect(contributions[0].trust).toBe('L2-community');
  });
});
