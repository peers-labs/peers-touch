import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DevctlError, ERROR_CODES } from '../errors.mjs';
import {
  inspectManagedProcess,
  inspectProcess,
  isPortListening,
  spawnManaged,
  stopManagedProcess,
} from '../process-adapter.mjs';
import { writeRuntimeState } from '../runtime-state.mjs';

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-process-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('spawns, identifies, and stops an owned process tree', async (t) => {
  const directory = temporaryDirectory(t);
  const marker = `devctl-owned-${Date.now()}`;
  const record = spawnManaged({
    stateDirectory: directory,
    service: 'fixture',
    profile: 'test',
    worktreeId: 'fixture',
    command: process.execPath,
    args: ['-e', 'setInterval(() => {}, 1000)', marker],
    cwd: directory,
    environment: process.env,
    logPath: path.join(directory, 'fixture.log'),
    identityTokens: [marker],
    sourceCommit: 'a'.repeat(40),
  });
  t.after(() => {
    if (inspectProcess(record.pid)) {
      try {
        stopManagedProcess(directory, 'fixture');
      } catch {
        // The assertion below reports ownership failures.
      }
    }
  });

  await new Promise((resolve) => setTimeout(resolve, 300));
  const managed = inspectManagedProcess(directory, 'fixture');
  assert.equal(managed.status, 'running');
  assert.equal(managed.record.sourceCommit, 'a'.repeat(40));
  assert.equal(stopManagedProcess(directory, 'fixture').status, 'stopped');
  assert.equal(inspectProcess(record.pid), undefined);
});

test('refuses to stop a live process with mismatched identity', (t) => {
  const directory = temporaryDirectory(t);
  writeRuntimeState(directory, {
    service: 'foreign',
    profile: 'test',
    worktreeId: 'fixture',
    pid: process.pid,
    command: process.execPath,
    args: [],
    commandFingerprint: 'foreign',
    identityTokens: ['definitely-not-in-this-command-line'],
    ports: [],
    startedAt: new Date().toISOString(),
    logPath: path.join(directory, 'foreign.log'),
  });

  assert.throws(
    () => stopManagedProcess(directory, 'foreign'),
    (error) =>
      error instanceof DevctlError
      && error.code === ERROR_CODES.PROCESS_IDENTITY_MISMATCH,
  );
  assert.ok(inspectProcess(process.pid));
});

test('confirms exit after an owned process ignores SIGTERM', {
  skip: process.platform === 'win32',
}, async (t) => {
  const directory = temporaryDirectory(t);
  const marker = `devctl-ignore-term-${Date.now()}`;
  const ready = path.join(directory, 'ready');
  const record = spawnManaged({
    stateDirectory: directory,
    service: 'fixture',
    profile: 'test',
    worktreeId: 'fixture',
    command: process.execPath,
    args: [
      '-e',
      "process.on('SIGTERM', () => {}); require('node:fs').writeFileSync('ready', ''); setInterval(() => {}, 1000)",
      marker,
    ],
    cwd: directory,
    environment: process.env,
    logPath: path.join(directory, 'fixture.log'),
    identityTokens: [marker],
  });
  t.after(() => {
    if (inspectProcess(record.pid)) {
      stopManagedProcess(directory, 'fixture', 200);
    }
  });
  const deadline = Date.now() + 5_000;
  while (!fs.existsSync(ready) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(fs.existsSync(ready), 'child installed its SIGTERM handler');
  process.kill(record.pid, 'SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(inspectProcess(record.pid), 'child ignored SIGTERM');
  assert.equal(stopManagedProcess(directory, 'fixture', 200).status, 'stopped');
  assert.equal(inspectProcess(record.pid), undefined);
  assert.equal(inspectManagedProcess(directory, 'fixture').status, 'absent');
});

test('reports an unused local port as not listening', async () => {
  assert.equal(await isPortListening(9), false);
});
