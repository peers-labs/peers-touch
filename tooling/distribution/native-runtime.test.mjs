import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { nativeRuntimeResource, nativeRuntimeTarget, prepareNativeRuntime } from './native-runtime.mjs';

test('native helper resource follows the original Desktop platform and architecture', () => {
  const root = '/source';
  const windows = nativeRuntimeResource(root, 'windows', 'x86_64');
  assert.equal(windows.os, 'windows');
  assert.equal(windows.arch, 'amd64');
  assert.deepEqual(Object.values(windows.resources), ['native-runtime/native-cli-runtime.exe']);
  assert.equal(nativeRuntimeResource(root, 'macos', 'aarch64').os, 'darwin');
  assert.throws(() => nativeRuntimeResource(root, 'unknown', 'x64'));
});

test('native helper follows explicit Cargo cross and universal targets', () => {
  assert.equal(nativeRuntimeTarget('/source', { CARGO_BUILD_TARGET: 'aarch64-pc-windows-msvc' }).arch, 'arm64');
  assert.equal(nativeRuntimeTarget('/source', { CARGO_BUILD_TARGET: 'x86_64-unknown-linux-musl' }).os, 'linux');
  assert.equal(nativeRuntimeTarget('/source', { CARGO_BUILD_TARGET: 'universal-apple-darwin' }).arch, 'universal');
  assert.throws(() => nativeRuntimeTarget('/source', { CARGO_BUILD_TARGET: 'custom-target.json' }));
  assert.throws(() => nativeRuntimeTarget('/source', { CARGO_BUILD_TARGET: 'universal-unknown-linux-gnu' }));
});

test('macOS universal helper combines both original Go builds before bundling', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peers-native-universal-'));
  try {
    const target = nativeRuntimeTarget(root, { CARGO_BUILD_TARGET: 'universal-apple-darwin' });
    const calls = [];
    prepareNativeRuntime(root, {}, target, (program, args, options) => {
      calls.push({ program, args, options });
      const output = args[args.indexOf(program === 'lipo' ? '-output' : '-o') + 1];
      fs.writeFileSync(output, program);
      return { status: 0, stdout: 'built\n' };
    });
    assert.deepEqual(calls.slice(0, 2).map((call) => [call.options.env.GOOS, call.options.env.GOARCH]),
      [['darwin', 'amd64'], ['darwin', 'arm64']]);
    assert.equal(calls[2].program, 'lipo');
    assert.equal(calls[2].args.at(-1), target.output);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('helper build compiles the original owner and preserves its complete failure log', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'peers-native-build-'));
  const target = nativeRuntimeResource(root, 'linux', 'arm64');
  try {
    let command;
    const built = prepareNativeRuntime(root, { PATH: '/bin' }, target, (program, args, options) => {
      command = { program, args, options };
      fs.writeFileSync(target.output, 'original helper');
      return { status: 0, stdout: 'build output\n', stderr: 'build diagnostics\n' };
    });
    assert.equal(built.output, target.output);
    assert.equal(command.options.cwd, path.join(root, 'apps', 'station', 'app'));
    assert.equal(command.options.env.GOOS, 'linux');
    assert.equal(command.options.env.GOARCH, 'arm64');
    assert.equal(command.args.at(-1), './cmd/native-cli-runtime');
    assert.equal(fs.readFileSync(`${target.output}.build.log`, 'utf8'), 'build output\nbuild diagnostics\n');
    assert.throws(() => prepareNativeRuntime(root, {}, target, () =>
      ({ status: 1, stdout: 'before error\n', stderr: 'first build failure\n' })), /build failed/);
    assert.equal(fs.readFileSync(`${target.output}.build.log`, 'utf8'), 'before error\nfirst build failure\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
