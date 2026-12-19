import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

import {
  assertLinuxDesktopDependencies,
  atomicReplaceDesktopFiles,
  desktopFrontendLogState,
  desktopInstallAdapter,
  desktopInstallSettings,
  desktopInstallSettingsForPlatform,
  desktopInstallTauriArguments,
  desktopInstallTauriConfig,
  desktopRuntimeIdentity,
  desktopTauriArguments,
  desktopViteEntryUrl,
  desktopViteReadinessUrl,
  ensureDesktopDependencies,
  ensureDesktopGeneratedSources,
  ensureDesktopStation,
  linuxDesktopEntry,
  linuxDesktopLauncher,
  reconcileDesktopRuntime,
  replaceDesktopApplication,
  resolveDesktopWorktree,
  signDesktopApplication,
  waitForDesktopFrontend,
  waitForDesktopVite,
  warmDesktopViteModuleGraph,
} from '../desktop.mjs';
import { ERROR_CODES } from '../errors.mjs';

function dependencyFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-desktop-deps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    values: {
      viteScript: path.join(root, 'apps', 'desktop', 'node_modules', 'vite.js'),
      tauriScript: path.join(root, 'apps', 'desktop', 'node_modules', 'tauri.js'),
      dependencyLog: path.join(root, 'runtime', 'desktop-dependencies-install.log'),
    },
  };
}

function generatedSourceFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-desktop-proto-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const protoRoot = path.join(root, 'model');
  const protoOutput = path.join(root, 'apps', 'desktop', 'src', 'gen', 'proto');
  const modelBuildScript = path.join(protoRoot, 'build.sh');
  fs.mkdirSync(path.join(protoRoot, 'domain', 'chat'), { recursive: true });
  fs.writeFileSync(
    path.join(protoRoot, 'domain', 'chat', 'storage.proto'),
    'syntax = "proto3";\n',
  );
  fs.writeFileSync(modelBuildScript, '#!/bin/bash\n');
  fs.chmodSync(modelBuildScript, 0o755);
  return {
    root,
    output: path.join(protoOutput, 'domain', 'chat', 'storage_pb.ts'),
    values: {
      protoRoot,
      protoOutput,
      modelBuildScript,
      generatedSourceLog: path.join(root, 'runtime', 'desktop-proto.log'),
    },
  };
}

test('desktop development keeps the default Tauri feature set', () => {
  assert.deepEqual(
    desktopTauriArguments('/tmp/tauri.conf.json', {}),
    ['dev', '--no-watch', '--config', '/tmp/tauri.conf.json'],
  );
});

test('isolated Desktop inspects the original Station without provisioning another runtime', async () => {
  const environment = {
    HOME: '/home/example',
    PT_DEV_PROFILE_FILE: '/tmp/client/run.env',
    PT_DEV_PROFILE_FILE_AUTHORITY: 'acceptance-runtime-manifest',
    PT_ACCEPTANCE_RUNTIME_PROFILE_ROOT: '/tmp/client',
  };
  const resolved = {
    reference: { machineProfileName: 'cli-linux' },
    profile: { PT_STATION_MODE: 'local', PT_STATION_URL: 'http://127.0.0.1:18380' },
  };
  const original = {
    profile: 'cli-linux', mode: 'local', url: 'http://127.0.0.1:18380',
    health: { ok: true }, process: { status: 'running' },
  };
  let launches = 0;
  const inspect = async (root, env) => {
    assert.equal(root, '/workspace');
    assert.deepEqual(env, { HOME: '/home/example' });
    return original;
  };
  const launch = async () => { launches += 1; };
  assert.equal(
    await ensureDesktopStation('/workspace', resolved, environment, inspect, launch),
    original,
  );
  for (const changes of [
    { profile: 'foreign' }, { url: 'http://127.0.0.1:18480' },
    { mode: 'remote' }, { health: { ok: false } }, { process: { status: 'absent' } },
  ]) {
    await assert.rejects(
      ensureDesktopStation('/workspace', resolved, environment, async () => ({ ...original, ...changes }), launch),
      (error) => error.code === ERROR_CODES.CHECK_FAILED,
    );
  }
  assert.equal(launches, 0);
  const ordinary = { HOME: '/home/example' };
  await ensureDesktopStation('/workspace', resolved, ordinary, inspect, async (root, env) => {
    assert.equal(root, '/workspace');
    assert.equal(env, ordinary);
    launches += 1;
  });
  assert.equal(launches, 1);
});

test('desktop install has one stable development identity', () => {
  assert.deepEqual(
    desktopInstallSettings({}, '/Users/example'),
    {
      appId: 'com.peers.touch.desktop.dev',
      productName: 'Peers Dev',
      deepLinkScheme: 'peers-touch-dev',
      installDirectory: '/Users/example/Applications',
      installPath: '/Users/example/Applications/Peers Dev.app',
    },
  );
});

test('desktop install accepts explicit identifier and destination overrides', () => {
  assert.deepEqual(
    desktopInstallSettings(
      {
        PT_DESKTOP_APP_ID: 'org.example.peers.dev',
        PT_DESKTOP_INSTALL_DIR: '/tmp/desktop-apps',
      },
      '/Users/example',
    ),
    {
      appId: 'org.example.peers.dev',
      productName: 'Peers Dev',
      deepLinkScheme: 'peers-touch-dev',
      installDirectory: '/tmp/desktop-apps',
      installPath: '/tmp/desktop-apps/Peers Dev.app',
    },
  );
});

test('desktop install rejects invalid application identifiers', () => {
  assert.throws(
    () =>
      desktopInstallSettings(
        { PT_DESKTOP_APP_ID: 'invalid_app_id' },
        '/Users/example',
      ),
    (error) => {
      assert.equal(error.code, ERROR_CODES.CHECK_FAILED);
      assert.equal(error.details.appId, 'invalid_app_id');
      return true;
    },
  );
});

test('desktop install appends the worktree label to the macOS name and path', () => {
  const settings = desktopInstallSettings(
    {},
    '/Users/example',
    { label: 'peers-android' },
  );
  assert.equal(settings.productName, 'Peers Dev (peers-android)');
  assert.equal(
    settings.installPath,
    '/Users/example/Applications/Peers Dev (peers-android).app',
  );
  // The registered bundle identity stays stable; only the display name differs.
  assert.equal(settings.appId, 'com.peers.touch.desktop.dev');
});

test('desktop install carries the worktree name into the Tauri config', () => {
  const settings = desktopInstallSettings(
    {},
    '/Users/example',
    { label: 'peers-relay' },
  );
  const config = desktopInstallTauriConfig(
    settings,
    'node tooling/scripts/x.mjs --profile release && pnpm build',
  );
  assert.equal(config.productName, 'Peers Dev (peers-relay)');
  assert.equal(config.identifier, 'com.peers.touch.desktop.dev');
});

test('desktop install labels the Linux entry name and WM class with the worktree', () => {
  const settings = desktopInstallSettingsForPlatform(
    'linux',
    {},
    '/home/example',
    { label: 'peers-social' },
  );
  assert.equal(settings.productName, 'Peers Dev (peers-social)');
  const entry = linuxDesktopEntry(settings, '0123456789abcdef');
  assert.match(entry, /^Name=Peers Dev \(peers-social\)$/mu);
  assert.match(entry, /^StartupWMClass=Peers Dev \(peers-social\)$/mu);
});

test('resolveDesktopWorktree labels only linked worktrees by default', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-worktree-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // A plain directory (like the primary checkout's real `.git` directory) is
  // not a linked worktree and keeps the stable name.
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  assert.equal(resolveDesktopWorktree(root, {}), null);

  // A linked worktree has a `.git` file pointer and uses its directory name.
  const linked = path.join(os.tmpdir(), `peers-linked-${process.pid}`);
  fs.mkdirSync(linked, { recursive: true });
  t.after(() => fs.rmSync(linked, { recursive: true, force: true }));
  fs.writeFileSync(path.join(linked, '.git'), 'gitdir: /main/.git/worktrees/x\n');
  assert.deepEqual(resolveDesktopWorktree(linked, {}), {
    label: path.basename(linked),
  });
});

test('resolveDesktopWorktree honors and sanitizes the explicit suffix override', () => {
  assert.deepEqual(
    resolveDesktopWorktree('/any/root', {
      PT_DESKTOP_WORKTREE_SUFFIX: '  my  wt/name:42  ',
    }),
    { label: 'my wt name 42' },
  );
  assert.equal(
    resolveDesktopWorktree('/any/root', { PT_DESKTOP_WORKTREE_SUFFIX: '   ' }),
    null,
  );
});

test('desktop install builds only the macOS app bundle with dev overrides', () => {
  const settings = desktopInstallSettings({}, '/Users/example');
  const beforeBuildCommand = 'node ../../tooling/scripts/computer-use/prepare-driver.mjs --profile release && pnpm build';
  assert.deepEqual(desktopInstallTauriConfig(settings, beforeBuildCommand), {
    productName: 'Peers Dev',
    identifier: 'com.peers.touch.desktop.dev',
    build: {
      beforeBuildCommand: `${beforeBuildCommand} --mode development`,
    },
    plugins: {
      'deep-link': {
        desktop: {
          schemes: ['peers-touch-dev'],
        },
      },
    },
    bundle: {
      createUpdaterArtifacts: false,
    },
  });
  assert.deepEqual(
    desktopInstallTauriArguments('/tmp/desktop-install.conf.json'),
    [
      'build',
      '--bundles',
      'app',
      '--config',
      '/tmp/desktop-install.conf.json',
    ],
  );
});

test('desktop install resolves Linux XDG paths without root', () => {
  assert.deepEqual(
    desktopInstallSettingsForPlatform(
      'linux',
      {},
      '/home/example',
    ),
    {
      platform: 'linux',
      appId: 'com.peers.touch.desktop.dev',
      productName: 'Peers Dev',
      deepLinkScheme: 'peers-touch-dev',
      dataHome: '/home/example/.local/share',
      installDirectory: '/home/example/.local/share/peers-touch/apps',
      installPath:
        '/home/example/.local/share/peers-touch/apps/peers-dev.AppImage',
      sourceReceiptPath:
        '/home/example/.local/share/peers-touch/apps/peers-dev.source.json',
      binDirectory: '/home/example/.local/bin',
      launcherPath: '/home/example/.local/bin/peers-dev',
      desktopEntryPath:
        '/home/example/.local/share/applications/com.peers.touch.desktop.dev.desktop',
      desktopFileName: 'com.peers.touch.desktop.dev.desktop',
      iconPath:
        '/home/example/.local/share/icons/hicolor/256x256/apps/com.peers.touch.desktop.dev.png',
    },
  );

  const overridden = desktopInstallSettingsForPlatform(
    'linux',
    {
      XDG_DATA_HOME: '/tmp/xdg-data',
      PT_DESKTOP_INSTALL_DIR: '/tmp/apps',
      PT_DESKTOP_INSTALL_BIN_DIR: '/tmp/bin',
    },
    '/home/example',
  );
  assert.equal(overridden.installPath, '/tmp/apps/peers-dev.AppImage');
  assert.equal(overridden.launcherPath, '/tmp/bin/peers-dev');
  assert.equal(
    overridden.desktopEntryPath,
    '/tmp/xdg-data/applications/com.peers.touch.desktop.dev.desktop',
  );
});

test('desktop install adapter registry preserves macOS and selects AppImage on Linux', () => {
  assert.equal(desktopInstallAdapter('darwin').bundle, 'app');
  assert.equal(desktopInstallAdapter('linux').bundle, 'appimage');
  assert.throws(
    () => desktopInstallAdapter('win32'),
    (error) => error.code === ERROR_CODES.UNSUPPORTED_MODE,
  );
  assert.deepEqual(
    desktopInstallTauriArguments('/tmp/desktop-install.conf.json', 'appimage'),
    [
      'build',
      '--bundles',
      'appimage',
      '--config',
      '/tmp/desktop-install.conf.json',
    ],
  );
  assert.deepEqual(
    desktopInstallTauriArguments(
      '/tmp/desktop-install.conf.json',
      'appimage',
      { PT_DESKTOP_E2E: 'true' },
    ),
    [
      'build',
      '--bundles',
      'appimage',
      '--features',
      'e2e-testing',
      '--config',
      '/tmp/desktop-install.conf.json',
    ],
  );
});

test('Linux install reports exact missing build packages without installing them', () => {
  const calls = [];
  assert.throws(
    () =>
      assertLinuxDesktopDependencies(
        { PATH: '/tools' },
        (name) => `/tools/${name}`,
        (command, args) => {
          calls.push({ command, args });
          return {
            status:
              args[1] === 'webkit2gtk-4.1'
              || args[1] === 'javascriptcoregtk-4.1'
              || args[1] === 'libsoup-3.0'
                ? 1
                : 0,
            stdout: '',
            stderr: '',
          };
        },
      ),
    (error) => {
      assert.equal(error.code, ERROR_CODES.DEPENDENCY_MISSING);
      assert.deepEqual(
        error.details.missingModules.map(({ module }) => module),
        ['webkit2gtk-4.1', 'javascriptcoregtk-4.1', 'libsoup-3.0'],
      );
      assert.match(
        error.details.missingModules[0].packages[0],
        /libwebkit2gtk-4\.1-dev/u,
      );
      return true;
    },
  );
  assert.equal(calls.length, 8);
});

test('Linux launcher and desktop entry bind the AppImage and deep link', () => {
  const settings = desktopInstallSettingsForPlatform(
    'linux',
    {},
    '/home/example',
  );
  assert.equal(
    linuxDesktopLauncher(settings),
    [
      '#!/bin/sh',
      "exec '/home/example/.local/share/peers-touch/apps/peers-dev.AppImage' \"$@\"",
      '',
    ].join('\n'),
  );
  const entry = linuxDesktopEntry(settings, 'a'.repeat(40));
  assert.match(entry, /^Exec="\/home\/example\/\.local\/bin\/peers-dev" %U$/mu);
  assert.match(
    entry,
    /^MimeType=x-scheme-handler\/peers-touch-dev;$/mu,
  );
  assert.match(
    entry,
    new RegExp(`^X-Peers-Touch-Source-Commit=${'a'.repeat(40)}$`, 'mu'),
  );
});

test('Linux atomic install keeps the running inode and replaces the next launch', {
  skip: process.platform === 'win32',
}, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-linux-inode-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, 'new.AppImage');
  const targetPath = path.join(root, 'apps', 'peers-dev.AppImage');
  fs.writeFileSync(sourcePath, 'new');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, 'old');
  const runningDescriptor = fs.openSync(targetPath, 'r');
  t.after(() => fs.closeSync(runningDescriptor));

  atomicReplaceDesktopFiles([
    { sourcePath, targetPath, mode: 0o755 },
  ]);

  assert.equal(fs.readFileSync(runningDescriptor, 'utf8'), 'old');
  assert.equal(fs.readFileSync(targetPath, 'utf8'), 'new');
  assert.equal(fs.statSync(targetPath).mode & 0o777, 0o755);
});

test('Linux atomic install rolls every file back when verification fails', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-linux-rollback-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, 'new.AppImage');
  const appPath = path.join(root, 'apps', 'peers-dev.AppImage');
  const entryPath = path.join(root, 'applications', 'peers.desktop');
  fs.writeFileSync(sourcePath, 'new');
  fs.mkdirSync(path.dirname(appPath), { recursive: true });
  fs.mkdirSync(path.dirname(entryPath), { recursive: true });
  fs.writeFileSync(appPath, 'old-app');
  fs.writeFileSync(entryPath, 'old-entry');

  assert.throws(
    () =>
      atomicReplaceDesktopFiles(
        [
          { sourcePath, targetPath: appPath, mode: 0o755 },
          { content: 'new-entry', targetPath: entryPath, mode: 0o644 },
        ],
        () => {
          throw new Error('verify failed');
        },
      ),
    (error) =>
      error.code === ERROR_CODES.CHECK_FAILED
      && error.message.includes('atomically install'),
  );

  assert.equal(fs.readFileSync(appPath, 'utf8'), 'old-app');
  assert.equal(fs.readFileSync(entryPath, 'utf8'), 'old-entry');
  assert.equal(
    fs.readdirSync(path.dirname(appPath)).some(
      (entry) => entry.includes('.installing-') || entry.includes('.previous-'),
    ),
    false,
  );
});

test('Linux adapter installs AppImage, launcher, entry, icon and protocol handler', {
  skip: process.platform === 'win32',
}, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-linux-adapter-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const settings = desktopInstallSettingsForPlatform(
    'linux',
    {
      XDG_DATA_HOME: path.join(root, 'share'),
      PT_DESKTOP_INSTALL_BIN_DIR: path.join(root, 'bin'),
    },
    root,
  );
  const sourcePath = path.join(root, 'Peers.AppImage');
  const iconSourcePath = path.join(root, 'icon.png');
  fs.writeFileSync(sourcePath, 'appimage');
  fs.writeFileSync(iconSourcePath, 'icon');
  let queryCount = 0;
  const calls = [];
  const runCommand = (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'query') {
      queryCount += 1;
      return {
        status: 0,
        stdout:
          queryCount === 1
            ? 'previous.desktop\n'
            : `${settings.desktopFileName}\n`,
        stderr: '',
      };
    }
    return { status: 0, stdout: '', stderr: '' };
  };

  const installed = desktopInstallAdapter('linux').install({
    environment: {},
    findProgram: () => '/usr/bin/xdg-mime',
    iconSourcePath,
    runCommand,
    settings,
    sourceCommit: 'b'.repeat(40),
    sourcePath,
  });

  assert.equal(fs.readFileSync(settings.installPath, 'utf8'), 'appimage');
  assert.match(
    fs.readFileSync(settings.launcherPath, 'utf8'),
    /exec '.+peers-dev\.AppImage' "\$@"/u,
  );
  assert.match(
    fs.readFileSync(settings.desktopEntryPath, 'utf8'),
    /x-scheme-handler\/peers-touch-dev/u,
  );
  assert.equal(fs.readFileSync(settings.iconPath, 'utf8'), 'icon');
  assert.equal(
    JSON.parse(fs.readFileSync(settings.sourceReceiptPath, 'utf8')).sourceCommit,
    'b'.repeat(40),
  );
  assert.deepEqual(installed, {
    installPath: settings.installPath,
    launcherPath: settings.launcherPath,
    desktopEntryPath: settings.desktopEntryPath,
    iconPath: settings.iconPath,
    sourceReceiptPath: settings.sourceReceiptPath,
  });
  assert.deepEqual(calls.at(-2).args, [
    'default',
    settings.desktopFileName,
    'x-scheme-handler/peers-touch-dev',
  ]);
  assert.deepEqual(calls.at(-1).args, [
    'query',
    'default',
    'x-scheme-handler/peers-touch-dev',
  ]);
});

test('desktop install signs and verifies the staged macOS application', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-codesign-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const codesign = path.join(root, 'codesign');
  fs.writeFileSync(codesign, '');
  const calls = [];

  assert.deepEqual(
    signDesktopApplication(
      '/tmp/Peers Dev.app',
      (command, args, options) => {
        calls.push({ command, args, options });
        return { status: 0, stdout: '', stderr: '' };
      },
      codesign,
    ),
    { signed: true, appPath: '/tmp/Peers Dev.app' },
  );
  assert.deepEqual(calls, [
    {
      command: codesign,
      args: ['--force', '--deep', '--sign', '-', '/tmp/Peers Dev.app'],
      options: { encoding: 'utf8', windowsHide: true },
    },
    {
      command: codesign,
      args: ['--verify', '--deep', '--strict', '/tmp/Peers Dev.app'],
      options: { encoding: 'utf8', windowsHide: true },
    },
  ]);
});

test('desktop install atomically replaces the previous application', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-install-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, 'build', 'Peers Dev.app');
  const installPath = path.join(root, 'Applications', 'Peers Dev.app');
  fs.mkdirSync(sourcePath, { recursive: true });
  fs.mkdirSync(installPath, { recursive: true });
  fs.writeFileSync(path.join(sourcePath, 'version.txt'), 'new');
  fs.writeFileSync(path.join(installPath, 'version.txt'), 'old');

  assert.equal(
    replaceDesktopApplication(sourcePath, installPath, (stagingPath) => {
      fs.writeFileSync(path.join(stagingPath, 'signed.txt'), 'signed');
    }),
    installPath,
  );
  assert.equal(
    fs.readFileSync(path.join(installPath, 'version.txt'), 'utf8'),
    'new',
  );
  assert.equal(
    fs.readFileSync(path.join(installPath, 'signed.txt'), 'utf8'),
    'signed',
  );
  assert.equal(
    fs.readdirSync(path.dirname(installPath)).some(
      (entry) => entry.includes('.installing-') || entry.includes('.previous-'),
    ),
    false,
  );
});

test('macOS installation keeps one registered app, removes the build copy and preserves data', {
  skip: process.platform !== 'darwin',
}, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-single-install-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, 'build', 'Peers Dev.app');
  const installPath = path.join(root, 'Applications', 'Peers Dev.app');
  const contents = path.join(sourcePath, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  fs.copyFileSync('/usr/bin/true', path.join(contents, 'MacOS', 'peers-test'));
  fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>peers-test</string>
<key>CFBundleIdentifier</key><string>com.peers.touch.desktop.dev</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`);
  const data = path.join(root, 'Library', 'Application Support', 'peers-touch', 'account.db');
  fs.mkdirSync(path.dirname(data), { recursive: true });
  fs.writeFileSync(data, 'existing-account-and-chat-data');
  const registered = new Set([sourcePath]);
  const installed = desktopInstallAdapter('darwin').install({
    sourcePath,
    settings: { installPath },
    runCommand(command, args, options) {
      if (!command.endsWith('/lsregister')) return spawnSync(command, args, options);
      if (args[0] === '-u') registered.delete(args[1]);
      else registered.add(args[1]);
      return { status: 0 };
    },
  });
  assert.equal(installed.installPath, installPath);
  assert.equal(fs.existsSync(sourcePath), false);
  assert.equal(fs.existsSync(path.join(installPath, 'Contents', 'MacOS', 'peers-test')), true);
  assert.deepEqual([...registered], [installPath]);
  assert.equal(fs.readFileSync(data, 'utf8'), 'existing-account-and-chat-data');
  assert.equal(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', installPath]).status, 0);
});

test('desktop waits for the Vite dependency canary before launching Tauri', async () => {
  assert.equal(
    desktopViteReadinessUrl(3210),
    'http://127.0.0.1:3210/src/services/desktop_api.ts',
  );
  const processAlive = () => true;
  const calls = [];
  const warmups = [];
  const stabilizationDurations = [];
  const result = await waitForDesktopVite(
    3210,
    'app',
    processAlive,
    async (url, options) => {
      calls.push({ url, options });
      return { ok: true, status: 200 };
    },
    async (webPort) => {
      warmups.push(webPort);
      return { ok: true, modules: 2 };
    },
    async (durationMs) => {
      stabilizationDurations.push(durationMs);
    },
  );
  assert.deepEqual(result, { ok: true, status: 200 });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.deepEqual(call, {
      url: 'http://127.0.0.1:3210/src/services/desktop_api.ts',
      options: {
        label: 'Desktop app Vite',
        processAlive,
      },
    });
  }
  assert.deepEqual(warmups, [3210]);
  assert.deepEqual(stabilizationDurations, [3_000]);
});

test('desktop warms the transformed Vite module graph', async () => {
  assert.equal(
    desktopViteEntryUrl(3210),
    'http://127.0.0.1:3210/src/main.tsx',
  );
  const modules = new Map([
    [
      'http://127.0.0.1:3210/src/main.tsx',
      "import App from \"./App.tsx\"; import \"/src/index.css\"; import \"/node_modules/.vite/deps/ui.js?v=current\"; const note = 'import \":\"';",
    ],
    ['http://127.0.0.1:3210/src/App.tsx', 'import "../src/index.css"; export default {};'],
    ['http://127.0.0.1:3210/src/index.css', 'export default \"\";'],
    [
      'http://127.0.0.1:3210/node_modules/.vite/deps/ui.js?v=current',
      'import "./chunk-shared.js"; import "bare-package"; import "//foreign.example/remote.js";',
    ],
    [
      'http://127.0.0.1:3210/node_modules/.vite/deps/chunk-shared.js',
      `export { default } from "../../../src/App.tsx";
       const hint = "lazy(() => import('./MyComponent'))";
       /* import "./comment.js"; */
       const lazy = () => import(\`../../../src/index.css\`);`,
    ],
  ]);
  const requested = [];
  const result = await warmDesktopViteModuleGraph(3210, async (url) => {
    requested.push(url);
    return {
      ok: modules.has(url),
      status: modules.has(url) ? 200 : 404,
      text: async () => modules.get(url) ?? '',
    };
  });
  assert.deepEqual(result, {
    ok: true,
    url: 'http://127.0.0.1:3210/src/main.tsx',
    modules: 5,
  });
  assert.deepEqual(new Set(requested), new Set(modules.keys()));
  assert.equal(requested.length, modules.size);
});

test('desktop warming retains failure and graph limits for relative chunks', async () => {
  const relativeGraph = async (url) => ({
    ok: !url.endsWith('/missing.js'),
    status: url.endsWith('/missing.js') ? 404 : 200,
    text: async () => 'import "./missing.js";',
  });
  await assert.rejects(
    warmDesktopViteModuleGraph(3210, relativeGraph),
    error => error.details.status === 404
      && error.details.url === 'http://127.0.0.1:3210/src/missing.js',
  );
  await assert.rejects(
    warmDesktopViteModuleGraph(3210, relativeGraph, 1),
    error => error.details.modules === 1,
  );
  await assert.rejects(
    warmDesktopViteModuleGraph(3210, async () => ({
      ok: true, status: 200, text: async () => 'import {',
    })),
    error => error.message === 'Desktop Vite module is invalid JavaScript',
  );
});

test('desktop frontend readiness distinguishes mount from boot failure', async () => {
  assert.deepEqual(
    desktopFrontendLogState(
      '[frontend] [500ms] React app mounted — loading lifecycle attached',
    ),
    { ready: true },
  );
  assert.deepEqual(
    desktopFrontendLogState(
      '[frontend] [400ms] RESOURCE LOAD ERROR: http://127.0.0.1/main.tsx',
    ),
    {
      ready: false,
      failure:
        '[frontend] [400ms] RESOURCE LOAD ERROR: http://127.0.0.1/main.tsx',
    },
  );

  const result = await waitForDesktopFrontend('/tmp/desktop.log', {
    processAlive: () => true,
    readLog: () =>
      '[frontend] [500ms] React app mounted — loading lifecycle attached',
    wait: async () => {},
  });
  assert.deepEqual(result, { ready: true });
});

test('desktop frontend readiness reads byte offsets safely across multibyte logs', async () => {
  // Regression: fromOffset is a byte offset from fs.statSync(...).size. The
  // default reader must slice the raw byte buffer before UTF-8 decoding;
  // slicing the decoded string by that offset returns '' whenever the log
  // contains multibyte characters and causes false mount timeouts.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'devctl-frontend-'));
  const logPath = path.join(directory, 'desktop-app-tauri.log');
  const prefix = '[frontend] 中文日志与 emoji 😀 交通灯三灯就绪\n'.repeat(200);
  const marker =
    '[frontend] [841ms] React app mounted — loading lifecycle attached\n';
  fs.writeFileSync(logPath, `${prefix}${marker}`);
  const prefixByteOffset = Buffer.byteLength(prefix, 'utf8');
  assert.ok(prefixByteOffset > prefix.length, 'fixture must contain multibyte content');

  const result = await waitForDesktopFrontend(logPath, {
    fromOffset: prefixByteOffset,
    processAlive: () => true,
    wait: async () => {},
  });
  assert.deepEqual(result, { ready: true });
  fs.rmSync(directory, { recursive: true, force: true });
});

test('desktop acceptance enables the embedded WebDriver feature', () => {
  assert.deepEqual(
    desktopTauriArguments('/tmp/tauri.conf.json', {
      PT_DESKTOP_E2E: 'true',
    }),
    [
      'dev',
      '--no-watch',
      '--features',
      'e2e-testing',
      '--config',
      '/tmp/tauri.conf.json',
    ],
  );
});

test('desktop development uses profile-scoped runtime identity defaults', () => {
  assert.deepEqual(
    desktopRuntimeIdentity(
      {
        runtimeProfile: 'one-app',
        storageRoot: '/tmp/one/desktop-app',
      },
      {},
    ),
    {
      profile: 'one-app',
      storageRoot: '/tmp/one/desktop-app',
    },
  );
});

test('desktop acceptance preserves explicit client runtime identity', () => {
  assert.deepEqual(
    desktopRuntimeIdentity(
      {
        runtimeProfile: 'chat-native-disposable-app',
        storageRoot: '/tmp/chat-native-disposable/desktop-app',
      },
      {
        PT_PROFILE: 'foundation-native',
        PEERS_STORAGE_ROOT: '/tmp/pt-agent-v2-run/native/storage',
      },
    ),
    {
      profile: 'foundation-native',
      storageRoot: '/tmp/pt-agent-v2-run/native/storage',
    },
  );
});

test('desktop dependency preparation is a no-op when tool entrypoints exist', (t) => {
  const fixture = dependencyFixture(t);
  for (const toolScript of [
    fixture.values.viteScript,
    fixture.values.tauriScript,
  ]) {
    fs.mkdirSync(path.dirname(toolScript), { recursive: true });
    fs.writeFileSync(toolScript, '');
  }

  const result = ensureDesktopDependencies(
    fixture.root,
    { command: 'pnpm', prefix: [] },
    {},
    fixture.values,
    () => {
      assert.fail('dependency installation should not run');
    },
  );

  assert.deepEqual(result, { installed: false, missingBefore: [] });
});

test('desktop dependency preparation installs the frozen workspace lockfile', (t) => {
  const fixture = dependencyFixture(t);
  const environment = { TEST_MARKER: 'desktop-dependencies' };
  const calls = [];

  const result = ensureDesktopDependencies(
    fixture.root,
    { command: '/tools/pnpm', prefix: ['shim.cjs'] },
    environment,
    fixture.values,
    (command, args, options) => {
      calls.push({ command, args, options });
      for (const toolScript of [
        fixture.values.viteScript,
        fixture.values.tauriScript,
      ]) {
        fs.mkdirSync(path.dirname(toolScript), { recursive: true });
        fs.writeFileSync(toolScript, '');
      }
      return { status: 0, stdout: 'installed\n', stderr: '' };
    },
  );

  assert.equal(result.installed, true);
  assert.deepEqual(result.missingBefore, [
    fixture.values.viteScript,
    fixture.values.tauriScript,
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, '/tools/pnpm');
  assert.deepEqual(calls[0].args, [
    'shim.cjs',
    'install',
    '--frozen-lockfile',
  ]);
  assert.equal(calls[0].options.cwd, fixture.root);
  assert.equal(calls[0].options.env, environment);
  assert.equal(
    fs.readFileSync(fixture.values.dependencyLog, 'utf8'),
    'installed\n',
  );
});

test('desktop dependency preparation preserves a typed install failure', (t) => {
  const fixture = dependencyFixture(t);

  assert.throws(
    () =>
      ensureDesktopDependencies(
        fixture.root,
        { command: '/tools/pnpm', prefix: [] },
        {},
        fixture.values,
        () => ({
          status: 1,
          signal: null,
          stdout: '',
          stderr: 'lockfile mismatch\n',
        }),
      ),
    (error) =>
      error.code === ERROR_CODES.DEPENDENCY_MISSING
      && error.message.includes('dependency installation failed'),
  );
  assert.equal(
    fs.readFileSync(fixture.values.dependencyLog, 'utf8'),
    'lockfile mismatch\n',
  );
});

test('desktop generated-source preparation fills missing proto bindings once', (t) => {
  const fixture = generatedSourceFixture(t);
  const calls = [];
  const runCommand = (command, args, options) => {
    calls.push({ command, args, options });
    fs.mkdirSync(path.dirname(fixture.output), { recursive: true });
    fs.writeFileSync(fixture.output, 'export {};\n');
    return { status: 0, stdout: 'generated\n', stderr: '' };
  };

  const generated = ensureDesktopGeneratedSources(
    fixture.root,
    process.env,
    fixture.values,
    runCommand,
  );
  const reused = ensureDesktopGeneratedSources(
    fixture.root,
    process.env,
    fixture.values,
    runCommand,
  );

  assert.equal(generated.generated, true);
  assert.deepEqual(generated.missingBefore, [fixture.output]);
  assert.equal(reused.generated, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, [fixture.values.modelBuildScript, '--typescript-only']);
  assert.equal(
    fs.readFileSync(fixture.values.generatedSourceLog, 'utf8'),
    'generated\n',
  );
});

test('desktop partial managed runtime is stopped before restart', () => {
  const stopped = [];
  const values = {
    mode: 'app',
    tauriService: 'desktop-app-tauri',
    viteService: 'desktop-app-vite',
  };
  const result = reconcileDesktopRuntime(
    '/runtime',
    values,
    {
      web: {
        health: { ok: true },
        process: {
          status: 'running',
          record: { sourceCommit: 'old' },
        },
      },
      gateway: {
        listening: false,
        process: { status: 'stale', record: {} },
      },
    },
    'current',
    (stateDirectory, service) => {
      stopped.push({ stateDirectory, service });
      return { status: 'stopped' };
    },
  );

  assert.equal(result.reused, false);
  assert.deepEqual(stopped, [
    { stateDirectory: '/runtime', service: 'desktop-app-tauri' },
    { stateDirectory: '/runtime', service: 'desktop-app-vite' },
  ]);
});

test('desktop reuses only a complete source-matched managed runtime', () => {
  const values = {
    mode: 'app',
    tauriService: 'desktop-app-tauri',
    viteService: 'desktop-app-vite',
  };
  const existing = {
    web: {
      health: { ok: true },
      process: {
        status: 'running',
        record: { sourceCommit: 'current' },
      },
    },
    gateway: {
      listening: true,
      process: {
        status: 'running',
        record: { sourceCommit: 'current' },
      },
    },
  };

  assert.deepEqual(
    reconcileDesktopRuntime(
      '/runtime',
      values,
      existing,
      'current',
      () => assert.fail('source-matched runtime must not be stopped'),
    ),
    { reused: true, stopped: [] },
  );
});

test('desktop recycles a complete managed runtime from another source commit', () => {
  const stopped = [];
  const values = {
    mode: 'app',
    tauriService: 'desktop-app-tauri',
    viteService: 'desktop-app-vite',
  };
  const result = reconcileDesktopRuntime(
    '/runtime',
    values,
    {
      web: {
        health: { ok: true },
        process: {
          status: 'running',
          record: { sourceCommit: 'old' },
        },
      },
      gateway: {
        listening: true,
        process: {
          status: 'running',
          record: { sourceCommit: 'old' },
        },
      },
    },
    'current',
    (_stateDirectory, service) => {
      stopped.push(service);
      return { status: 'stopped' };
    },
  );

  assert.equal(result.reused, false);
  assert.deepEqual(stopped, [
    'desktop-app-tauri',
    'desktop-app-vite',
  ]);
});

test('desktop never reconciles a foreign runtime-state record', () => {
  assert.throws(
    () =>
      reconcileDesktopRuntime(
        '/runtime',
        {
          mode: 'app',
          tauriService: 'desktop-app-tauri',
          viteService: 'desktop-app-vite',
        },
        {
          web: {
            health: { ok: true },
            process: { status: 'foreign', record: {} },
          },
          gateway: {
            listening: false,
            process: { status: 'absent' },
          },
        },
        'current',
        () => assert.fail('foreign runtime must not be stopped'),
      ),
    (error) =>
      error.code === ERROR_CODES.PROCESS_IDENTITY_MISMATCH,
  );
});
