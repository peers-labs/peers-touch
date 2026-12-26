#!/usr/bin/env node
// Contract coverage for the D21 store.* capability methods.
//
// The Rust store gateway (store_gateway.rs StoreMethod) already authorizes
// `store.*`; the TS adoption gate validates manifests through
// @peers-touch/applet-contract. M1 plan S5 requires BOTH sides to register the
// same strings, so the canonical enum must accept every StoreMethod.
import assert from 'node:assert/strict';
import {
  CapabilityMethods,
  isCapabilityMethod,
  validateManifest,
} from '../dist/index.js';

const STORE_METHODS = [
  'store.listSources',
  'store.listEntries',
  'store.addSource',
  'store.removeSource',
  'store.install',
  'store.uninstall',
];

for (const method of STORE_METHODS) {
  assert.ok(isCapabilityMethod(method), `expected ${method} to be a known capability`);
  assert.ok(CapabilityMethods.includes(method), `schema enum must include ${method}`);
}

function storefrontManifest(overrides = {}) {
  return {
    id: 'peers.storefront',
    name: 'Peers Plugin Store',
    version: '0.1.0',
    targets: ['desktop', 'ios'],
    entries: { lynx: 'main.lynx.bundle', web: 'main.web.bundle' },
    load: {
      desktop: { type: 'lynx-web', entry: 'main.web.bundle' },
      ios: { type: 'lynx-native', entry: 'main.lynx.bundle' },
    },
    bridge: { protocol: 'peers-touch.applet.bridge', version: '1.0.0' },
    permissions: STORE_METHODS,
    services: [],
    skills: [],
    integrity: {
      algorithm: 'sha256',
      files: {
        'main.lynx.bundle': `sha256:${'a'.repeat(64)}`,
        'main.web.bundle': `sha256:${'b'.repeat(64)}`,
      },
    },
    ...overrides,
  };
}

const valid = validateManifest(storefrontManifest());
assert.equal(valid.valid, true, `storefront manifest should validate: ${valid.errors.join('; ')}`);

// The external storefront manifest predates integrity: the contract must keep
// rejecting it fail-closed until the build emits integrity.files.
const withoutIntegrity = validateManifest(storefrontManifest({ integrity: undefined }));
assert.equal(withoutIntegrity.valid, false);
assert.ok(
  withoutIntegrity.errors.some((e) => e.includes('integrity')),
  `expected an integrity error, got: ${withoutIntegrity.errors.join('; ')}`,
);

// An unknown capability remains rejected even alongside store.* grants.
const unknown = validateManifest(storefrontManifest({ permissions: ['store.install', 'store.bogus'] }));
assert.equal(unknown.valid, false);
assert.ok(unknown.errors.some((e) => e.includes('store.bogus')));

// The SDK binary upload / native file picker methods are dispatched by the
// Desktop Rust host under these exact strings; the adoption gate must accept
// them so a manifest declaring the OSS upload flow can be adopted.
const HOST_METHODS = ['network.uploadBinary', 'file.pick'];
for (const method of HOST_METHODS) {
  assert.ok(isCapabilityMethod(method), `expected ${method} to be a known capability`);
  assert.ok(CapabilityMethods.includes(method), `schema enum must include ${method}`);
}
const uploadManifest = validateManifest(
  storefrontManifest({ permissions: ['network.uploadBinary', 'file.pick'] }),
);
assert.equal(uploadManifest.valid, true, `upload manifest should validate: ${uploadManifest.errors.join('; ')}`);

console.log('PASS manifest store capability contract');
