import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-desktop-rust-tests.sh');

async function dryRun(args = [], env = {}) {
  const { stdout } = await execFileAsync('bash', [script, ...args], {
    env: { ...process.env, PT_RUST_DRY_RUN: '1', ...env },
  });
  // printf %q escapes spaces; split on the escaped form is fragile, so assert
  // on the raw tokens the contract requires instead of full argv parsing.
  return stdout;
}

test('serial runner targets the desktop bin with one test thread by default', async () => {
  const out = await dryRun();
  assert.match(out, /cargo test/);
  assert.match(out, /--manifest-path .*apps\/desktop\/src-tauri\/Cargo\.toml/);
  assert.match(out, /--bin peers-touch-desktop/);
  assert.match(out, /--locked/);
  assert.match(out, /-- --test-threads=1/);
});

test('forwards a name filter before the test separator', async () => {
  const out = await dryRun(['ingress_caller']);
  assert.match(out, /ingress_caller/);
  const filterIndex = out.indexOf('ingress_caller');
  const separatorIndex = out.indexOf('--test-threads');
  assert.ok(filterIndex < separatorIndex, 'filter must precede --test-threads');
});

test('allows overriding thread count for resource-isolated runs', async () => {
  const out = await dryRun([], { PT_RUST_TEST_THREADS: '4' });
  assert.match(out, /--test-threads=4/);
});

test('can omit --locked when explicitly requested', async () => {
  const out = await dryRun([], { PT_RUST_NO_LOCKED: '1' });
  assert.doesNotMatch(out, /--locked/);
});
