#!/usr/bin/env node
// Contract coverage for the structured `ui.setHeader` capability and the
// desktop `web-spa` load type. The Desktop host renders injected header actions
// and embeds trusted web SPAs, so both must be accepted by the canonical enum
// and manifest validator.
import assert from 'node:assert/strict';
import {
  CapabilityMethods,
  isCapabilityMethod,
  validateManifest,
} from '../dist/index.js';

assert.ok(isCapabilityMethod('ui.setHeader'), 'expected ui.setHeader to be a known capability');
assert.ok(CapabilityMethods.includes('ui.setHeader'), 'schema enum must include ui.setHeader');
// The legacy title-only capability stays available for backward compatibility.
assert.ok(isCapabilityMethod('ui.setNavigationBar'), 'ui.setNavigationBar must remain supported');

function headerSpaManifest(overrides = {}) {
  return {
    id: 'station.dashboard',
    name: 'Dashboard',
    version: '0.1.0',
    targets: ['desktop', 'web'],
    entries: { lynx: 'main.lynx.bundle' },
    load: {
      desktop: { type: 'web-spa', entry: 'https://station.example/dashboard/' },
      web: { type: 'lynx-web', entry: 'main.lynx.bundle' },
    },
    bridge: { protocol: 'peers-touch.applet.bridge', version: '1.0.0' },
    permissions: ['ui.setHeader', 'ui.setNavigationBar'],
    services: [],
    skills: [],
    integrity: {
      algorithm: 'sha256',
      files: { 'main.lynx.bundle': `sha256:${'a'.repeat(64)}` },
    },
    ...overrides,
  };
}

const valid = validateManifest(headerSpaManifest());
assert.equal(valid.valid, true, `web-spa desktop manifest should validate: ${valid.errors.join('; ')}`);

const badType = validateManifest(headerSpaManifest({
  load: { desktop: { type: 'iframe', entry: 'index.html' } },
}));
assert.equal(badType.valid, false);
assert.ok(
  badType.errors.some((error) => error.includes('lynx-web') && error.includes('web-spa')),
  `expected desktop type error to list lynx-web and web-spa, got: ${badType.errors.join('; ')}`,
);

const unknownPermission = validateManifest(headerSpaManifest({
  permissions: ['ui.setHeader', 'ui.setBogus'],
}));
assert.equal(unknownPermission.valid, false);
assert.ok(unknownPermission.errors.some((error) => error.includes('ui.setBogus')));

console.log('PASS ui.setHeader capability and desktop web-spa contract');
