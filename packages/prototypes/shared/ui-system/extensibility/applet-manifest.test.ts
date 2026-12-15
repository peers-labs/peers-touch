import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkPermission } from './applet-capabilities';
import { AppletManifestError, parseAgentBinding, unifyAppletManifests } from './applet-manifest';
import { loadAppletPackage } from './applet-loader';
import { EXTENSION_POINTS } from './types';

const helloPlugin = {
  schema: 'peers.plugin/v1',
  id: 'peers.hello',
  type: 'applet',
  name: 'Hello',
  version: '0.1.0',
};

const helloApplet = {
  id: 'peers.hello',
  name: 'Hello',
  version: '0.1.0',
  targets: ['desktop', 'web', 'android', 'ios'],
  entries: { lynx: 'main.lynx.bundle' },
  permissions: [
    'app.getContext',
    'lifecycle.reportReady',
    'storage.get',
    'storage.set',
    'ui.showToast',
    'telemetry.track',
    'telemetry.reportError',
  ],
};

describe('capability vocabulary', () => {
  it('classifies the real hello permissions as known', () => {
    for (const method of helloApplet.permissions) {
      expect(checkPermission(method).status, method).toBe('known');
    }
  });

  it('flags unknown namespaces/actions for review instead of allowing', () => {
    expect(checkPermission('nope.doThing').status).toBe('unknown-namespace');
    expect(checkPermission('storage.frobnicate').status).toBe('unknown-action');
  });

  it('preserves action casing because the Rust allowlist is an exact match', () => {
    expect(checkPermission(' app.getContext ').method).toBe('app.getContext');
    expect(checkPermission('app.getcontext').status).toBe('unknown-action');
  });
});

describe('unifyAppletManifests', () => {
  it('aligns canonical hello descriptors into a B1 binding', () => {
    const binding = unifyAppletManifests(helloPlugin, helloApplet);
    expect(binding.identityAligned).toBe(true);
    expect(binding.id).toBe('peers.hello');
    expect(binding.permissions).toHaveLength(7);
    expect(binding.unverifiedPermissions).toEqual([]);
    expect(binding.targets).toContain('android');
    expect(binding.entries.lynx).toBe('main.lynx.bundle');
  });

  it('rejects id/version mismatch fail-closed', () => {
    expect(() => unifyAppletManifests(helloPlugin, { ...helloApplet, version: '0.2.0' })).toThrow(
      AppletManifestError,
    );
  });

  it('rejects non-v1 schema', () => {
    expect(() =>
      unifyAppletManifests({ ...helloPlugin, schema: 'peers.plugin/v2' }, helloApplet),
    ).toThrow(/unsupported plugin schema/);
  });

  it('parses D14 agentBinding with consent defaulting to required', () => {
    expect(parseAgentBinding({ agentRef: 'default' })).toEqual({
      agentRef: 'default',
      requireConsent: true,
    });
    expect(parseAgentBinding({ ref: 'cap.helper', consent: false })).toEqual({
      agentRef: 'cap.helper',
      requireConsent: false,
    });
    expect(() => parseAgentBinding({})).toThrow(AppletManifestError);
  });

  it('carries agentBinding into the B1 surface payload', () => {
    const loaded = loadAppletPackage(
      helloPlugin,
      { ...helloApplet, agentBinding: { agentRef: 'default' } },
      { trust: 'L0-official' },
    );
    const contribution = loaded.contributions[0];
    expect(contribution.ep).toBe(EXTENSION_POINTS.APPLET_SURFACE);
    expect(contribution.binding).toBe('B1-sandboxed-ui');
    expect(contribution.payload?.agentRef).toBe('default');
    expect(contribution.payload?.requireConsent).toBe(true);
  });

  it('exact-source: maps the real peers.hello package when peers-plugins is present', () => {
    const candidates = [
      process.env.PEERS_PLUGINS_HOME ? `${process.env.PEERS_PLUGINS_HOME}/applets/peers.hello` : '',
      '../../../../../peers-plugins/applets/peers.hello',
      '../peers-plugins/applets/peers.hello',
    ].filter(Boolean);
    const dir = candidates.find((candidate) => existsSync(`${candidate}/plugin.json`));
    if (!dir) return;
    const plugin = JSON.parse(readFileSync(`${dir}/plugin.json`, 'utf8'));
    const applet = JSON.parse(readFileSync(`${dir}/applet.manifest.json`, 'utf8'));
    const loaded = loadAppletPackage(plugin, applet);
    expect(loaded.binding.id).toBe('peers.hello');
    expect(loaded.binding.unverifiedPermissions).toEqual([]);
    expect(loaded.contributions[0].ep).toBe('ep.ui.surface');
  });
});
