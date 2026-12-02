import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { copySwiftResources } from './copy-swift-resources.mjs';

const BUNDLE = 'tauri-plugin-peers-secure-input_tauri-plugin-peers-secure-input.bundle';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'peers-swift-resources-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const out = join(root, 'cargo build', 'current', 'out');
  const products = join(out, 'swift-rs', 'secure-input', 'out', 'Products', 'Debug-iphonesimulator');
  const linked = join(out, 'swift-rs', 'secure-input', 'debug');
  mkdirSync(products, { recursive: true });
  symlinkSync(products, linked);
  const bundle = join(products, BUNDLE);
  function addResources(path, value = 'current') {
    for (const locale of ['en', 'zh-Hans']) {
      mkdirSync(join(path, `${locale}.lproj`), { recursive: true });
      writeFileSync(join(path, `${locale}.lproj`, 'Localizable.strings'), value);
    }
  }
  addResources(bundle);
  const messages = join(root, 'cargo.jsonl');
  const events = [
    { reason: 'build-script-executed', package_id: 'path+file:///secure-input#0.1.0', out_dir: out,
      linked_paths: [`native=${linked}`, 'native=/usr/lib/swift'], linked_libs: ['static=tauri-plugin-peers-secure-input'] },
    { reason: 'build-finished', success: true },
  ];
  function saveEvents() {
    writeFileSync(messages, events.map(event => JSON.stringify(event)).join('\n') + '\n');
  }
  saveEvents();
  return { root, out, products, linked, bundle, messages, events, saveEvents, addResources,
    destination: join(root, 'Build Products', 'Peers.app') };
}

test('copies cached linked products through SwiftPM symlinks to the App resource root', t => {
  const f = fixture(t);
  const stale = join(f.root, 'cargo build', 'old-hash', 'out', 'swift-rs', 'secure-input', 'debug', BUNDLE);
  f.addResources(stale, 'stale');
  f.addResources(join(f.destination, BUNDLE), 'old-installed-content');
  assert.deepEqual(copySwiftResources(f.messages, f.destination), [BUNDLE]);
  assert.equal(readFileSync(join(f.destination, BUNDLE, 'en.lproj', 'Localizable.strings'), 'utf8'), 'current');
  assert.equal(readFileSync(join(f.destination, BUNDLE, 'zh-Hans.lproj', 'Localizable.strings'), 'utf8'), 'current');
});

test('missing current resource fails even when an old destination is complete', t => {
  const f = fixture(t);
  f.addResources(join(f.destination, BUNDLE), 'stale');
  rmSync(join(f.bundle, 'zh-Hans.lproj'), { recursive: true });
  assert.throws(() => copySwiftResources(f.messages, f.destination), /Missing linked Swift resource/);
  assert.equal(readFileSync(join(f.destination, BUNDLE, 'en.lproj', 'Localizable.strings'), 'utf8'), 'stale');
});

test('unlinked stale resources cannot satisfy a missing current bundle', t => {
  const f = fixture(t);
  rmSync(f.bundle, { recursive: true });
  f.addResources(join(f.out, 'swift-rs', 'old-product', BUNDLE), 'stale');
  assert.throws(() => copySwiftResources(f.messages, f.destination), /Missing linked Swift resource/);
});

test('host linker products cannot supply resources for the target plugin', t => {
  const f = fixture(t);
  const host = join(f.root, 'host', 'swift-rs', 'debug');
  f.addResources(join(host, BUNDLE), 'host');
  f.events[0].linked_paths = [`native=${host}`];
  f.saveEvents();
  assert.throws(() => copySwiftResources(f.messages, f.destination), /Missing linked Swift resource/);
});

test('failed Cargo builds cannot package resources', t => {
  const f = fixture(t);
  f.events[1].success = false;
  f.saveEvents();
  assert.throws(() => copySwiftResources(f.messages, f.destination), /successful Cargo build/);
});

test('the original Xcode Rust phase embeds resources in normal and Acceptance builds', t => {
  const f = fixture(t);
  const bin = join(f.root, 'bin');
  mkdirSync(bin);
  const scripts = join(f.root, 'mobile', 'src-tauri', 'gen', 'apple', 'scripts');
  mkdirSync(scripts, { recursive: true });
  for (const name of ['build-rust-code.sh', 'copy-swift-resources.mjs']) {
    cpSync(new URL(`./${name}`, import.meta.url), join(scripts, name));
  }
  const cargoTarget = join(f.root, 'target');
  const archive = join(cargoTarget, 'aarch64-apple-ios-sim', 'debug', 'libpeers_touch_mobile_lib.a');
  mkdirSync(join(cargoTarget, 'aarch64-apple-ios-sim', 'debug'), { recursive: true });
  writeFileSync(archive, 'test-static-library');
  writeFileSync(join(bin, 'cargo'), '#!/bin/bash\n[[ " $* " == *" --message-format=json-render-diagnostics "* ]] || exit 9\ncat "$TEST_CARGO_MESSAGES"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'nm'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  for (const acceptance of ['0', '1']) {
    const result = spawnSync('bash', [join(scripts, 'build-rust-code.sh')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CONFIGURATION: 'debug', ARCHS: 'arm64',
        SDKROOT: '/Test/iPhoneSimulator.sdk', CARGO_TARGET_DIR: cargoTarget,
        TARGET_BUILD_DIR: join(f.root, `app-${acceptance}`), UNLOCALIZED_RESOURCES_FOLDER_PATH: 'Peers.app',
        MOBILE_TAURI_STATIC_BUNDLE_BUILD: acceptance, TEST_CARGO_MESSAGES: f.messages },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(readFileSync(join(f.root, `app-${acceptance}`, 'Peers.app', BUNDLE, 'en.lproj', 'Localizable.strings'), 'utf8'), 'current');
  }
});
