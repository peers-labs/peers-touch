import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { machineRegistryPath } from '../../scripts/lib/machine-dev-paths.mjs';
import { registerWorkspace, slotPorts } from '../../scripts/local-dev/machine-dev-registry.mjs';
import { DevctlError, ERROR_CODES } from '../errors.mjs';
import { startStation, stopStation } from '../station.mjs';

function removeTemporaryTree(directory) {
  fs.rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 50,
  });
}

function fixtureProfile({
  name,
  mode,
  port,
}) {
  return [
    `PT_DEV_PROFILE=${name}`,
    'PT_DEV_SLOT=0',
    `PT_STATION_MODE=${mode}`,
    `PT_STATION_NAME=${name}`,
    `PT_STATION_URL=http://127.0.0.1:${port}`,
    `PT_STATION_PORT=${port}`,
    'PT_STATION_DEPLOY_ENV=fixture-station',
    `PT_STATION_HEALTH_URL=http://127.0.0.1:${port}/healthz`,
    'PT_DESKTOP_APP_GATEWAY_PORT=3030',
    'PT_DESKTOP_APP_WEB_PORT=3210',
    '',
  ].join('\n');
}

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-station-'));
  t.after(() => removeTemporaryTree(root));
  return root;
}

function writeProfile(root, name, mode, port) {
  const profilePath = path.join(root, `${name}.env`);
  fs.writeFileSync(profilePath, fixtureProfile({
    name,
    mode,
    port,
  }));
  return profilePath;
}

function writeRemoteBridge(root, source) {
  const script = path.join(
    root,
    'tooling',
    'scripts',
    'local-dev',
    'station-dev.sh',
  );
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, source, { mode: 0o755 });
}

function remoteSourceEnvironment(root, environment, {
  commit = git(root, 'rev-parse', 'HEAD'),
  workspaceDigest = 'clean',
  invalid = false,
} = {}) {
  const state = path.join(root, 'remote-source.json');
  fs.writeFileSync(state, JSON.stringify([commit, workspaceDigest, 'b'.repeat(64)]));
  const python = path.join(root, 'source-probe');
  fs.writeFileSync(python, [
    `#!${process.execPath}`,
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'if (args[0] !== "-c" || !args[1].includes("resolve_remote_source_identity")',
    '    || args.at(-1) !== "fixture-station") process.exit(24);',
    invalid ? 'process.stdout.write("invalid identity\\n");'
      : `process.stdout.write(fs.readFileSync(${JSON.stringify(state)}, "utf8"));`,
    '',
  ].join('\n'), { mode: 0o755 });
  return { ...environment, PT_ACCEPTANCE_PYTHON: python };
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function machineEnvironment(t, root, slot = 0) {
  const envRepo = `${root}-env`;
  const home = `${root}-home`;
  const profileDirectory = path.join(
    envRepo,
    'peers-touch',
    'machine-test',
  );
  fs.mkdirSync(profileDirectory, { recursive: true });
  fs.mkdirSync(path.join(home, '.peers-touch', 'dev'), { recursive: true });
  t.after(() => removeTemporaryTree(envRepo));
  t.after(() => removeTemporaryTree(home));

  fs.writeFileSync(path.join(root, 'README.md'), 'fixture\n');
  git(root, 'init');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'add', 'README.md');
  git(root, 'commit', '-m', 'fixture');

  fs.writeFileSync(
    path.join(profileDirectory, 'profile.env.example'),
    fixtureProfile({
      name: 'machine-test',
      mode: 'local',
      port: 18080,
    }).replace(
      'PT_STATION_DEPLOY_ENV=fixture-station',
      'PT_STATION_DEPLOY_ENV=',
    ),
  );
  git(envRepo, 'init');
  git(envRepo, 'config', 'user.email', 'test@example.com');
  git(envRepo, 'config', 'user.name', 'Test');
  git(envRepo, 'add', '.');
  git(envRepo, 'commit', '-m', 'fixture');

  registerWorkspace({
    workspaceRoot: root,
    envRepo,
    home,
    registryPath: machineRegistryPath(home),
    profile: 'machine-test',
    slot,
    capabilities: 'station.connect',
    purpose: 'devctl station test',
    owner: 'test@example.com',
  });
  return {
    ...process.env,
    HOME: home,
    PT_ENV_REPO: envRepo,
    PT_DEV_PROFILE_FILE_AUTHORITY: 'acceptance-runtime-manifest',
    PT_ACCEPTANCE_RUNTIME_PROFILE_ROOT: root,
  };
}

async function startHealthServer(
  t,
  port = 0,
  isHealthy = () => true,
  buildCommit = 'unknown',
) {
  const server = http.createServer((request, response) => {
    const healthy = isHealthy();
    if (healthy && request.url === '/app-meta/version') {
      const commit =
        typeof buildCommit === 'function' ? buildCommit() : buildCommit;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        service: 'peers-touch-station',
        build_commit: commit,
      }));
      return;
    }
    response.writeHead(healthy ? 200 : 503);
    response.end(healthy ? 'ok' : 'not ready');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return address.port;
}

async function claimLocalStationFixture(t) {
  for (let slot = 0; slot <= 99; slot += 1) {
    try {
      const port = await startHealthServer(t, slotPorts(slot).station);
      return { slot, port };
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  throw new Error('No canonical local Station port is available for the test fixture');
}

test(
  'remote start reuses a healthy Station without invoking the deployment bridge',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root));
    const port = await startHealthServer(
      t,
      0,
      () => true,
      git(root, 'rev-parse', 'HEAD').slice(0, 12),
    );
    const profilePath = writeProfile(root, 'remote-test', 'remote', port);
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'printf "remote\\n" > "$PWD/remote-bridge-ran"',
        '',
      ].join('\n'),
    );

    const result = await startStation(root, {
      ...environment,
      PT_DEV_PROFILE_FILE: profilePath,
    });

    assert.equal(result.deployed, false);
    assert.equal(result.reused, true);
    assert.equal(result.mode, 'remote');
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), false);
  },
);

test(
  'remote start recreates a runtime variant at the same source',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root));
    const port = await startHealthServer(t, 0, () => true, git(root, 'rev-parse', 'HEAD'));
    const profilePath = writeProfile(root, 'remote-test', 'remote', port);
    writeRemoteBridge(root, [
      '#!/usr/bin/env bash', 'set -euo pipefail',
      'printf "recreated\\n" > "$PWD/remote-bridge-ran"', '',
    ].join('\n'));
    const result = await startStation(root, {
      ...environment, PT_DEV_PROFILE_FILE: profilePath,
      PT_STATION_RECREATE_RUNTIME: 'true',
    });
    assert.equal(result.deployed, true);
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), true);
  },
);

test(
  'remote start honors an explicit product source commit',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const productCommit = 'a'.repeat(40);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root), {
      commit: productCommit,
    });
    const port = await startHealthServer(
      t,
      0,
      () => true,
      productCommit,
    );
    const profilePath = writeProfile(
      root,
      'remote-product-source',
      'remote',
      port,
    );
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'printf "remote\\n" > "$PWD/remote-bridge-ran"',
        '',
      ].join('\n'),
    );

    const result = await startStation(root, {
      ...environment,
      PT_BUILD_SOURCE_COMMIT: productCommit,
      PT_DEV_PROFILE_FILE: profilePath,
    });

    assert.equal(result.deployed, false);
    assert.equal(result.reused, true);
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), false);
  },
);

test(
  'remote start deploys when the healthy Station build is stale',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const markerPath = path.join(root, 'remote-stale-deployed');
    const environment = machineEnvironment(t, root);
    fs.writeFileSync(path.join(root, 'source-update.txt'), 'advanced\n');
    git(root, 'add', 'source-update.txt');
    git(root, 'commit', '-m', 'test: advance source after registration');
    const currentCommit = git(root, 'rev-parse', 'HEAD');
    const remoteEnvironment = remoteSourceEnvironment(root, environment);
    const port = await startHealthServer(
      t,
      0,
      () => true,
      () => fs.existsSync(markerPath) ? currentCommit : 'a'.repeat(40),
    );
    const profilePath = writeProfile(root, 'remote-stale', 'remote', port);
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'printf \"deployed\\n\" > \"$PWD/remote-stale-deployed\"',
        '',
      ].join('\n'),
    );

    const result = await startStation(root, {
      ...remoteEnvironment,
      PT_DEV_PROFILE_FILE: profilePath,
    });

    assert.equal(result.deployed, true);
    assert.equal(result.build.commit, currentCommit);
    assert.equal(fs.readFileSync(markerPath, 'utf8'), 'deployed\n');
  },
);

test(
  'remote deployment bridge preserves the inherited lease descriptor',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const markerPath = path.join(root, 'remote-lease-inherited');
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root));
    const port = await startHealthServer(
      t,
      0,
      () => fs.existsSync(markerPath),
      git(root, 'rev-parse', 'HEAD'),
    );
    const profilePath = writeProfile(root, 'remote-lease', 'remote', port);
    const leasePath = path.join(root, 'lease.lock');
    fs.writeFileSync(leasePath, 'lease\n');
    const leaseFd = fs.openSync(leasePath, 'r');
    t.after(() => fs.closeSync(leaseFd));
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'eval ": <&${PT_MACHINE_LEASE_FD}"',
        'printf "inherited\\n" > "$PWD/remote-lease-inherited"',
        '',
      ].join('\n'),
    );

    await startStation(root, {
      ...environment,
      PT_DEV_PROFILE_FILE: profilePath,
      PT_MACHINE_LEASE_FD: String(leaseFd),
    });

    assert.equal(
      fs.readFileSync(markerPath, 'utf8'),
      'inherited\n',
    );
  },
);

test(
  'remote start repairs a stale checkout even when the live Station matches',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root), {
      commit: 'a'.repeat(40),
    });
    const currentCommit = git(root, 'rev-parse', 'HEAD');
    const port = await startHealthServer(t, 0, () => true, currentCommit);
    const profilePath = writeProfile(root, 'remote-checkout', 'remote', port);
    writeRemoteBridge(root, [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      `printf '%s\\n' '${JSON.stringify([currentCommit, 'clean', 'b'.repeat(64)])}' > "$PWD/remote-source.json"`,
      'printf "repaired\\n" > "$PWD/remote-bridge-ran"',
      '',
    ].join('\n'));
    const result = await startStation(root, {
      ...environment, PT_DEV_PROFILE_FILE: profilePath,
    });
    assert.equal(result.deployed, true);
    assert.equal(result.deploymentSource.commit, currentCommit);
    assert.equal(result.deploymentSource.workspaceDigest, 'clean');
    assert.equal(fs.readFileSync(path.join(root, 'remote-bridge-ran'), 'utf8'), 'repaired\n');
  },
);

test(
  'remote start refuses a dirty checkout before invoking the bridge',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root), {
      workspaceDigest: 'dirty',
    });
    const port = await startHealthServer(t, 0, () => true, git(root, 'rev-parse', 'HEAD'));
    const profilePath = writeProfile(root, 'remote-dirty', 'remote', port);
    writeRemoteBridge(root, '#!/usr/bin/env bash\ntouch "$PWD/remote-bridge-ran"\n');
    await assert.rejects(startStation(root, {
      ...environment, PT_DEV_PROFILE_FILE: profilePath,
    }), (error) => error instanceof DevctlError
      && error.code === ERROR_CODES.REMOTE_SOURCE_DIRTY);
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), false);
  },
);

test(
  'remote start cannot reuse an unreadable checkout identity',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root), {
      invalid: true,
    });
    const port = await startHealthServer(t, 0, () => true, git(root, 'rev-parse', 'HEAD'));
    const profilePath = writeProfile(root, 'remote-unreadable', 'remote', port);
    writeRemoteBridge(root, '#!/usr/bin/env bash\ntouch "$PWD/remote-bridge-ran"\n');
    await assert.rejects(startStation(root, {
      ...environment, PT_DEV_PROFILE_FILE: profilePath,
    }), (error) => error instanceof DevctlError
      && error.code === ERROR_CODES.CHECK_FAILED);
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), false);
  },
);

test(
  'remote start rejects checkout drift after a successful deployment bridge',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const environment = remoteSourceEnvironment(root, machineEnvironment(t, root), {
      commit: 'a'.repeat(40),
    });
    const port = await startHealthServer(t, 0, () => true, git(root, 'rev-parse', 'HEAD'));
    const profilePath = writeProfile(root, 'remote-post-deploy', 'remote', port);
    writeRemoteBridge(root, '#!/usr/bin/env bash\ntouch "$PWD/remote-bridge-ran"\n');
    await assert.rejects(startStation(root, {
      ...environment, PT_DEV_PROFILE_FILE: profilePath,
    }), (error) => error instanceof DevctlError
      && error.code === ERROR_CODES.REMOTE_SOURCE_MISMATCH
      && error.details.deploymentCommit === 'a'.repeat(40));
    assert.equal(fs.existsSync(path.join(root, 'remote-bridge-ran')), true);
  },
);

test(
  'remote deployment bridge failure returns a typed bounded error',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const profilePath = writeProfile(root, 'remote-failure', 'remote', 18080);
    const environment = machineEnvironment(t, root);
    writeRemoteBridge(
      root,
      '#!/usr/bin/env bash\nexit 23\n',
    );

    await assert.rejects(
      startStation(root, {
        ...environment,
        PT_DEV_PROFILE_FILE: profilePath,
      }),
      (error) =>
        error instanceof DevctlError
        && error.code === ERROR_CODES.REMOTE_DEPLOY_FAILED
        && error.details.status === 23,
    );
  },
);

test(
  'remote deployment bridge preserves a structured upstream failure',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const profilePath = writeProfile(root, 'remote-structured', 'remote', 18080);
    const environment = machineEnvironment(t, root);
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        'printf \'%s\\n\' \'{"status":"BLOCKED","code":"WORKSPACE_CAPABILITY_MISSING","message":"deploy capability is missing","detail":{"missingCapabilities":["station.deploy"]}}\' >&2',
        'exit 2',
        '',
      ].join('\n'),
    );

    await assert.rejects(
      startStation(root, {
        ...environment,
        PT_DEV_PROFILE_FILE: profilePath,
      }),
      (error) =>
        error instanceof DevctlError
        && error.code === 'WORKSPACE_CAPABILITY_MISSING'
        && error.message === 'deploy capability is missing'
        && error.details.upstream.missingCapabilities[0] === 'station.deploy',
    );
  },
);

test(
  'remote deployment bridge reports a missing runtime environment directly',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporaryRoot(t);
    const profilePath = writeProfile(root, 'remote-env', 'remote', 18080);
    const environment = machineEnvironment(t, root);
    writeRemoteBridge(
      root,
      [
        '#!/usr/bin/env bash',
        "printf '%s\\n' \"Couldn't find env file: /runtime/station.env\" >&2",
        'exit 15',
        '',
      ].join('\n'),
    );

    await assert.rejects(
      startStation(root, {
        ...environment,
        PT_DEV_PROFILE_FILE: profilePath,
      }),
      (error) =>
        error instanceof DevctlError
        && error.code === ERROR_CODES.REMOTE_ENV_REQUIRED
        && error.message.includes('/runtime/station.env'),
    );
  },
);

test('local start still rejects a healthy unowned Station port', async (t) => {
  const root = temporaryRoot(t);
  const { slot, port } = await claimLocalStationFixture(t);
  const profilePath = writeProfile(root, 'local-test', 'local', port);
  const environment = machineEnvironment(t, root, slot);

  await assert.rejects(
    startStation(root, {
      ...environment,
      PT_DEV_PROFILE_FILE: profilePath,
    }),
    (error) =>
      error instanceof DevctlError
      && error.code === ERROR_CODES.PORT_CONFLICT,
  );
});

async function localSourceFixture(t, { drift = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-local-source-'));
  let env;
  t.after(() => env && stopStation(root, env));
  t.after(() => removeTemporaryTree(root));
  let slot;
  for (let candidate = 0; candidate <= 99; candidate += 1) {
    const reservation = http.createServer();
    try {
      await new Promise((resolve, reject) => {
        reservation.once('error', reject);
        reservation.listen(slotPorts(candidate).station, '127.0.0.1', resolve);
      });
      slot = candidate;
      await new Promise((resolve) => reservation.close(resolve));
      break;
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
    }
  }
  assert.notEqual(slot, undefined, 'a canonical fixture port is required');
  const environment = machineEnvironment(t, root, slot);
  const profilePath = writeProfile(root, 'local-source', 'local', slotPorts(slot).station);
  const tools = path.join(root, 'fixture-tools');
  const conf = path.join(root, 'apps', 'station', 'app', 'conf');
  fs.mkdirSync(tools, { recursive: true });
  fs.mkdirSync(conf, { recursive: true });
  fs.writeFileSync(path.join(conf, 'peers-sqlite.yml'), 'fixture: true\n');
  fs.writeFileSync(path.join(root, '.gitignore'), '.local/\ndata/\nlogs/\n/station.json\n');
  const runtime = path.join(tools, 'runtime.mjs');
  fs.writeFileSync(runtime, [
    '#!/usr/bin/env node',
    'import http from "node:http";',
    'if (process.env.PEERS_NODE_ROLE !== "station") process.exit(29);',
    'http.createServer((request, response) => {',
    '  response.writeHead(200, {"content-type": "application/json"});',
    '  response.end(JSON.stringify({',
    '    service: "peers-touch-station",',
    '    build_commit: process.env.PEERS_TOUCH_BUILD_COMMIT,',
    '    build_workspace_digest: process.env.PEERS_TOUCH_BUILD_WORKSPACE_DIGEST,',
    '    role: process.env.PEERS_NODE_ROLE,',
    '    pid: process.pid',
    '  }));',
    '}).listen(Number(process.env.PT_STATION_PORT), "127.0.0.1");',
    '',
  ].join('\n'), { mode: 0o755 });
  fs.writeFileSync(path.join(tools, 'go'), [
    '#!/usr/bin/env node',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'const args = process.argv.slice(2);',
    'const output = args[args.indexOf("-o") + 1];',
    `fs.copyFileSync(${JSON.stringify(runtime)}, output);`,
    'fs.chmodSync(output, 0o755);',
    'if (process.env.FIXTURE_SOURCE_DRIFT === "true") {',
    '  fs.appendFileSync(path.join(process.env.PROJECT_ROOT, "README.md"), "drift\\n");',
    '}',
    '',
  ].join('\n'), { mode: 0o755 });
  git(root, 'add', '.');
  git(root, 'commit', '-m', 'test: local source runtime fixture');
  env = {
    ...environment,
    PT_DEV_PROFILE_FILE: profilePath,
    PATH: `${tools}${path.delimiter}${environment.PATH}`,
    FIXTURE_SOURCE_DRIFT: String(drift),
  };
  return { root, env, port: slotPorts(slot).station };
}

test(
  'local source launch stamps the real source, sets Station role and rebuilds changed workspaces',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, env, port } = await localSourceFixture(t);
    const first = await startStation(root, env);
    assert.equal(first.health.ok, true);
    assert.equal(first.build.commit, git(root, 'rev-parse', 'HEAD'));
    assert.equal(first.build.workspaceDigest, 'clean');
    const version = await (await fetch(`http://127.0.0.1:${port}/app-meta/version`)).json();
    assert.equal(version.role, 'station');

    const reused = await startStation(root, env);
    assert.equal(reused.reused, true);
    assert.equal(reused.process.record.pid, first.process.record.pid);

    fs.appendFileSync(path.join(root, 'README.md'), 'uncommitted source\n');
    const rebuilt = await startStation(root, env);
    assert.equal(rebuilt.health.ok, true);
    assert.notEqual(rebuilt.process.record.pid, first.process.record.pid);
    const expected = execFileSync(
      env.PT_ACCEPTANCE_PYTHON || 'python3',
      [
        '-c',
        'from pathlib import Path; import sys; from tooling.acceptance.core.attestation import source_workspace_digest; sys.stdout.write(source_workspace_digest(Path(sys.argv[1])) + "\\n")',
        root,
      ],
      { cwd: path.resolve(import.meta.dirname, '..', '..', '..'), env, encoding: 'utf8' },
    ).trim();
    assert.match(expected, /^sha256:[0-9a-f]{64}$/u);
    assert.equal(rebuilt.build.workspaceDigest, expected);
  },
);

test(
  'local source drift during compilation refuses to launch the produced binary',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, env, port } = await localSourceFixture(t, { drift: true });
    await assert.rejects(
      startStation(root, env),
      (error) => error instanceof DevctlError
        && error.code === ERROR_CODES.CHECK_FAILED
        && error.message.includes('changed during compilation')
        && error.details.expectedSource.workspaceDigest === 'clean'
        && error.details.observedSource.workspaceDigest.startsWith('sha256:'),
    );
    await assert.rejects(fetch(`http://127.0.0.1:${port}/app-meta/version`));
  },
);
