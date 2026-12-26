import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { findExecutable } from './doctor.mjs';
import { DevctlError, ERROR_CODES } from './errors.mjs';
import { probeHttp, waitForHttp, waitForPort } from './health.mjs';
import {
  inspectManagedProcess,
  inspectProcess,
  isPortListening,
  spawnManaged,
  stopManagedProcess,
} from './process-adapter.mjs';
import { resolveEnvRepo, resolveProfile, runtimeEnvironment } from './profile.mjs';
import { startStation, stationStatus } from './station.mjs';
import { prepareNativeRuntime } from '../distribution/native-runtime.mjs';
import {
  desktopInstallAdapter,
  desktopInstallSettingsForPlatform,
  desktopInstallTauriArguments,
  desktopInstallTauriConfig,
  resolveDesktopWorktree,
} from './desktop-install.mjs';

export {
  assertLinuxDesktopDependencies,
  atomicReplaceDesktopFiles,
  desktopInstallAdapter,
  desktopInstallSettings,
  desktopInstallSettingsForPlatform,
  desktopInstallTauriArguments,
  desktopInstallTauriConfig,
  linuxDesktopEntry,
  linuxDesktopLauncher,
  replaceDesktopApplication,
  resolveDesktopWorktree,
  signDesktopApplication,
} from './desktop-install.mjs';

export function desktopViteReadinessUrl(webPort) {
  return `http://127.0.0.1:${webPort}/src/services/desktop_api.ts`;
}

export function desktopViteEntryUrl(webPort) {
  return `http://127.0.0.1:${webPort}/src/main.tsx`;
}

const desktopRequire = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));

function desktopModuleImports(body, url) {
  // Dependencies have been prepared before warming. Keep the existing Desktop
  // parser lazy so dependency diagnosis itself still works without an install.
  const ts = desktopRequire('typescript');
  const source = ts.createSourceFile(url, body, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  if (source.parseDiagnostics.length) {
    throw new DevctlError(ERROR_CODES.CHECK_FAILED, 'Desktop Vite module is invalid JavaScript', { url });
  }
  const imports = [];
  const visit = node => {
    let specifier;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier)) imports.push(specifier.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
}

export async function warmDesktopViteModuleGraph(
  webPort,
  fetchModule = fetch,
  maxModules = 2_000,
) {
  const origin = `http://127.0.0.1:${webPort}`;
  const queue = [desktopViteEntryUrl(webPort)];
  const seen = new Set();
  while (queue.length > 0) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    if (seen.size >= maxModules) {
      throw new DevctlError(
        ERROR_CODES.CHECK_FAILED,
        `Desktop Vite module graph exceeded ${maxModules} modules`,
        { url, modules: seen.size },
      );
    }
    seen.add(url);
    const response = await fetchModule(url);
    if (!response.ok) {
      throw new DevctlError(
        ERROR_CODES.START_TIMEOUT,
        `Desktop Vite module graph failed at ${url}`,
        { url, status: response.status },
      );
    }
    const body = await response.text();
    for (const specifier of desktopModuleImports(body, url)) {
      // Optimized dependencies retain relative chunk imports. They belong to
      // this same transformed graph; bare package names and remote URLs do not.
      if (!specifier.startsWith('/') && !specifier.startsWith('./')
        && !specifier.startsWith('../')) continue;
      const imported = new URL(specifier, url);
      if (imported.origin === origin && !seen.has(imported.href)) {
        queue.push(imported.href);
      }
    }
  }
  return { ok: true, url: desktopViteEntryUrl(webPort), modules: seen.size };
}

export async function waitForDesktopVite(
  webPort,
  mode,
  processAlive,
  waitForReady = waitForHttp,
  warmModuleGraph = warmDesktopViteModuleGraph,
  stabilize = (durationMs) =>
    new Promise((resolve) => setTimeout(resolve, durationMs)),
) {
  const url = desktopViteReadinessUrl(webPort);
  const options = {
    label: `Desktop ${mode} Vite`,
    processAlive,
  };
  await waitForReady(url, options);
  await warmModuleGraph(webPort);
  await stabilize(3_000);
  return waitForReady(url, options);
}

export function desktopFrontendLogState(content) {
  if (content.includes('React app mounted — loading lifecycle attached')) {
    return { ready: true };
  }
  const failure = content
    .split(/\r?\n/u)
    .find(
      (line) =>
        line.includes('RESOURCE LOAD ERROR') ||
        line.includes('MODULE RETRY ERROR') ||
        line.includes('TIMEOUT: React did not mount'),
    );
  return failure ? { ready: false, failure } : { ready: false };
}

export async function waitForDesktopFrontend(
  logPath,
  {
    fromOffset = 0,
    timeoutMs = 90_000,
    intervalMs = 250,
    processAlive,
    // `fromOffset` is a byte offset captured from `fs.statSync(...).size`.
    // Slice the raw buffer at that byte boundary first, then decode — slicing
    // the already-decoded UTF-8 string would index by characters, and any
    // multibyte log line makes the byte offset overshoot the string length,
    // yielding an empty slice and a false mount timeout.
    readLog = () =>
      fs.existsSync(logPath)
        ? fs.readFileSync(logPath).subarray(fromOffset).toString('utf8')
        : '',
    wait = (durationMs) =>
      new Promise((resolve) => setTimeout(resolve, durationMs)),
  } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (processAlive && !processAlive()) {
      throw new DevctlError(
        ERROR_CODES.START_TIMEOUT,
        'Desktop Tauri exited before the renderer mounted',
        { logPath },
      );
    }
    const state = desktopFrontendLogState(readLog());
    if (state.ready) return state;
    if (state.failure) {
      throw new DevctlError(
        ERROR_CODES.START_TIMEOUT,
        'Desktop renderer failed before React mounted',
        { logPath, failure: state.failure },
      );
    }
    await wait(intervalMs);
  }
  throw new DevctlError(
    ERROR_CODES.START_TIMEOUT,
    `Desktop renderer did not mount within ${timeoutMs}ms`,
    { logPath },
  );
}

function desktopValues(root, resolved) {
  const profile = resolved.profile;
  const mode = 'app';
  const runtimeProfile = `${profile.PT_DEV_PROFILE}-app`;
  const webPort = Number(profile.PT_DESKTOP_APP_WEB_PORT);
  return {
    mode,
    runtimeProfile,
    desktopDirectory: path.join(root, 'apps', 'desktop'),
    gatewayPort: Number(profile.PT_DESKTOP_APP_GATEWAY_PORT),
    webPort,
    viteReadinessUrl: desktopViteReadinessUrl(webPort),
    viteService: `desktop-${mode}-vite`,
    tauriService: `desktop-${mode}-tauri`,
    storageRoot: path.join(resolved.paths.profileData, `desktop-${mode}`),
    viteLog: path.join(resolved.paths.profileLogs, `desktop-${mode}-vite.log`),
    tauriLog: path.join(resolved.paths.profileLogs, `desktop-${mode}-tauri.log`),
    appletLog: path.join(resolved.paths.profileLogs, 'desktop-applets-build.log'),
    dependencyLog: path.join(
      resolved.paths.profileLogs,
      'desktop-dependencies-install.log',
    ),
    generatedSourceLog: path.join(
      resolved.paths.profileLogs,
      'desktop-generated-sources.log',
    ),
    appletStamp: path.join(resolved.paths.localDev, 'cache', 'applets-build.sha256'),
    protoRoot: path.join(root, 'model'),
    protoOutput: path.join(root, 'apps', 'desktop', 'src', 'gen', 'proto'),
    modelBuildScript: path.join(root, 'model', 'build.sh'),
    viteScript: path.join(
      root,
      'apps',
      'desktop',
      'node_modules',
      'vite',
      'bin',
      'vite.js',
    ),
    tauriScript: path.join(
      root,
      'apps',
      'desktop',
      'node_modules',
      '@tauri-apps',
      'cli',
      'tauri.js',
    ),
    configPath: path.join(
      resolved.paths.profileData,
      `desktop-${mode}-tauri.conf.json`,
    ),
  };
}

function desktopInstallValues(root, homeDirectory) {
  const workspaceKey = createHash('sha256')
    .update(path.resolve(root))
    .digest('hex')
    .slice(0, 12);
  const stateDirectory = path.join(
    homeDirectory,
    '.peers-touch',
    'dev',
    'desktop-install',
    workspaceKey,
  );
  const desktopDirectory = path.join(root, 'apps', 'desktop');
  return {
    desktopDirectory,
    stateDirectory,
    viteScript: path.join(
      desktopDirectory,
      'node_modules',
      'vite',
      'bin',
      'vite.js',
    ),
    tauriScript: path.join(
      desktopDirectory,
      'node_modules',
      '@tauri-apps',
      'cli',
      'tauri.js',
    ),
    dependencyLog: path.join(stateDirectory, 'dependencies-install.log'),
    generatedSourceLog: path.join(stateDirectory, 'generated-sources.log'),
    appletLog: path.join(stateDirectory, 'applets-build.log'),
    appletStamp: path.join(stateDirectory, 'applets-build.sha256'),
    buildLog: path.join(stateDirectory, 'tauri-build.log'),
    configPath: path.join(stateDirectory, 'tauri.conf.json'),
    protoRoot: path.join(root, 'model'),
    protoOutput: path.join(root, 'apps', 'desktop', 'src', 'gen', 'proto'),
    modelBuildScript: path.join(root, 'model', 'build.sh'),
  };
}

function appletSourceFingerprint(root) {
  const hash = createHash('sha256');
  const excluded = new Set(['node_modules', 'dist', 'target', '.git']);
  const roots = [
    path.join(root, 'pnpm-lock.yaml'),
    path.join(root, 'package.json'),
    path.join(root, 'apps', 'desktop', 'package.json'),
    path.join(root, 'apps', 'applets'),
    path.join(root, 'packages', 'applet-contract'),
  ];
  const pending = [...roots];
  const files = [];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!fs.existsSync(current)) {
      continue;
    }
    const stat = fs.statSync(current);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (!excluded.has(entry.name)) {
          pending.push(path.join(current, entry.name));
        }
      }
    } else {
      files.push(current);
    }
  }
  for (const filePath of files.sort()) {
    hash.update(path.relative(root, filePath));
    hash.update(fs.readFileSync(filePath));
  }
  return hash.digest('hex');
}

function desktopProtoRequirements(values) {
  const domainRoot = path.join(values.protoRoot, 'domain');
  const pending = fs.existsSync(domainRoot) ? [domainRoot] : [];
  const requirements = [];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(absolute);
      } else if (
        entry.name.endsWith('.proto')
        && !absolute.endsWith(path.join('ai_box', 'ai_box_message.proto'))
      ) {
        const relative = path.relative(values.protoRoot, absolute);
        requirements.push({
          source: absolute,
          output: path.join(
            values.protoOutput,
            relative.replace(/\.proto$/u, '_pb.ts'),
          ),
        });
      }
    }
  }
  return requirements.sort((left, right) =>
    left.source.localeCompare(right.source));
}

function writeTauriOverride(values, worktreeId) {
  const suffix = worktreeId.replace(/[^A-Za-z0-9]+/gu, '-').replace(/-$/u, '');
  const config = {
    identifier: `com.peertouch.dev.${suffix}.${values.mode}`,
    build: {
      devUrl: `http://127.0.0.1:${values.webPort}`,
      beforeDevCommand: null,
    },
  };
  fs.mkdirSync(path.dirname(values.configPath), { recursive: true });
  fs.writeFileSync(values.configPath, `${JSON.stringify(config, null, 2)}\n`);
}

function pnpmInvocation(pnpm) {
  if (process.platform !== 'win32') {
    return { command: pnpm, prefix: [] };
  }
  const script = path.join(
    path.dirname(pnpm),
    'node_modules',
    'pnpm',
    'bin',
    'pnpm.cjs',
  );
  if (!fs.existsSync(script)) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Unable to resolve the pnpm JavaScript entrypoint from ${pnpm}`,
      { pnpm, expected: script },
    );
  }
  return { command: process.execPath, prefix: [script] };
}

export function desktopTauriArguments(configPath, environment = process.env) {
  const args = ['dev', '--no-watch'];
  if (environment.PT_ACCEPTANCE_NATIVE_DEV === '1') {
    args.push('--features', 'acceptance-webdriver');
  } else if (environment.PT_DESKTOP_E2E === 'true') {
    args.push('--features', 'e2e-testing');
  }
  args.push('--config', configPath);
  return args;
}

export function desktopRuntimeIdentity(values, environment = process.env) {
  return {
    profile: environment.PT_PROFILE ?? values.runtimeProfile,
    storageRoot: environment.PEERS_STORAGE_ROOT ?? values.storageRoot,
  };
}

export function ensureDesktopDependencies(
  root,
  invocation,
  environment,
  values,
  runCommand = spawnSync,
) {
  const requiredTools = [values.viteScript, values.tauriScript];
  const missingBefore = requiredTools.filter(
    (toolScript) => !fs.existsSync(toolScript),
  );
  if (missingBefore.length === 0) {
    return { installed: false, missingBefore };
  }

  const result = runCommand(
    invocation.command,
    [...invocation.prefix, 'install', '--frozen-lockfile'],
    {
      cwd: root,
      env: environment,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 600_000,
    },
  );
  fs.mkdirSync(path.dirname(values.dependencyLog), { recursive: true });
  fs.writeFileSync(
    values.dependencyLog,
    `${result.stdout ?? ''}${result.stderr ?? ''}`,
  );
  if (result.error || result.status !== 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Desktop dependency installation failed; see ${values.dependencyLog}`,
      {
        status: result.status,
        signal: result.signal,
        cause: result.error?.message,
        missingTools: missingBefore,
      },
    );
  }

  const missingAfter = requiredTools.filter(
    (toolScript) => !fs.existsSync(toolScript),
  );
  if (missingAfter.length > 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Desktop dependencies are incomplete after installation; see ${values.dependencyLog}`,
      { missingTools: missingAfter },
    );
  }
  return { installed: true, missingBefore };
}

export function ensureDesktopGeneratedSources(
  root,
  environment,
  values,
  runCommand = spawnSync,
) {
  const requirements = desktopProtoRequirements(values);
  const missingBefore = requirements
    .filter(({ output }) => !fs.existsSync(output))
    .map(({ output }) => output);
  if (missingBefore.length === 0) {
    return { generated: false, missingBefore };
  }

  const bash = findExecutable('bash', environment);
  if (!bash || !fs.existsSync(values.modelBuildScript)) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      'Desktop generated-source builder is unavailable',
      { bash, modelBuildScript: values.modelBuildScript },
    );
  }
  const result = runCommand(bash, [values.modelBuildScript, '--typescript-only'], {
    cwd: root,
    env: environment,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 600_000,
  });
  fs.mkdirSync(path.dirname(values.generatedSourceLog), { recursive: true });
  fs.writeFileSync(
    values.generatedSourceLog,
    `${result.stdout ?? ''}${result.stderr ?? ''}`,
  );
  if (result.error || result.status !== 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Desktop generated-source preparation failed; see ${values.generatedSourceLog}`,
      {
        status: result.status,
        signal: result.signal,
        cause: result.error?.message,
        missingOutputs: missingBefore,
      },
    );
  }

  const missingAfter = requirements
    .filter(({ output }) => !fs.existsSync(output))
    .map(({ output }) => output);
  if (missingAfter.length > 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Desktop generated sources are incomplete; see ${values.generatedSourceLog}`,
      { missingOutputs: missingAfter },
    );
  }
  return { generated: true, missingBefore };
}

function runAppletBuild(root, invocation, environment, values) {
  const fingerprint = appletSourceFingerprint(root);
  if (
    fs.existsSync(values.appletStamp)
    && fs.readFileSync(values.appletStamp, 'utf8').trim() === fingerprint
    && fs.existsSync(path.join(root, 'apps', 'desktop', 'applets-dist', 'index.json'))
  ) {
    return { built: false, fingerprint };
  }
  const result = spawnSync(
    invocation.command,
    [...invocation.prefix, 'applets:build'],
    {
      cwd: root,
      env: environment,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  fs.mkdirSync(path.dirname(values.appletLog), { recursive: true });
  fs.writeFileSync(values.appletLog, `${result.stdout ?? ''}${result.stderr ?? ''}`);
  if (result.status !== 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Applet build failed; see ${values.appletLog}`,
      { status: result.status },
    );
  }
  fs.mkdirSync(path.dirname(values.appletStamp), { recursive: true });
  fs.writeFileSync(values.appletStamp, `${fingerprint}\n`);
  return { built: true, fingerprint };
}

function windowsDeveloperEnvironment(environment) {
  if (process.platform !== 'win32') {
    return environment;
  }
  const vsDevCmdCandidates = [
    environment.PT_VSDEVCMD,
    'C:\\BuildTools\\Common7\\Tools\\VsDevCmd.bat',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools\\Common7\\Tools\\VsDevCmd.bat',
  ].filter(Boolean);
  const vsDevCmd = vsDevCmdCandidates.find((candidate) => fs.existsSync(candidate));
  if (!vsDevCmd) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      'Visual Studio Build Tools developer environment is required for Desktop',
      { candidates: vsDevCmdCandidates },
    );
  }
  const result = spawnSync(
    environment.ComSpec ?? process.env.ComSpec ?? 'cmd.exe',
    ['/d', '/s', '/c', 'call', vsDevCmd, '-arch=x64', '>nul', '&&', 'set'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      `Unable to load Visual Studio developer environment from ${vsDevCmd}`,
      { stderr: result.stderr.trim() },
    );
  }
  const developerEnvironment = { ...environment };
  for (const line of result.stdout.split(/\r?\n/u)) {
    const separator = line.indexOf('=');
    if (separator > 0) {
      developerEnvironment[line.slice(0, separator)] = line.slice(separator + 1);
    }
  }
  delete developerEnvironment.CC;
  delete developerEnvironment.CXX;
  delete developerEnvironment.AR;
  developerEnvironment.VSLANG = '1033';
  developerEnvironment.OPENSSL_SRC_PERL =
    environment.OPENSSL_SRC_PERL || 'C:\\Strawberry\\perl\\bin\\perl.exe';
  return developerEnvironment;
}

async function assertPortsAvailable(values) {
  for (const [label, port] of [
    ['Vite', values.webPort],
    ['Gateway', values.gatewayPort],
  ]) {
    if (await isPortListening(port)) {
      throw new DevctlError(
        ERROR_CODES.PORT_CONFLICT,
        `${label} port is occupied by an unmanaged process: ${port}`,
        { label, port },
      );
    }
  }
}

export function reconcileDesktopRuntime(
  stateDirectory,
  values,
  existing,
  sourceCommit,
  stopProcess = stopManagedProcess,
) {
  const processStates = [
    existing.web.process,
    existing.gateway.process,
  ];
  if (processStates.some(({ status }) => status === 'foreign')) {
    throw new DevctlError(
      ERROR_CODES.PROCESS_IDENTITY_MISMATCH,
      `Desktop ${values.mode} has a foreign runtime-state record`,
    );
  }
  const reusable =
    existing.web.health.ok
    && existing.gateway.listening
    && processStates.every(({ status }) => status === 'running')
    && processStates.every(
      ({ record }) => record.sourceCommit === sourceCommit,
    );
  if (reusable) {
    return { reused: true, stopped: [] };
  }
  return {
    reused: false,
    stopped: [values.tauriService, values.viteService].map((service) =>
      stopProcess(stateDirectory, service)),
  };
}

export async function desktopStatus(
  root,
  environment = process.env,
) {
  const resolved = resolveProfile(root, environment);
  const values = desktopValues(root, resolved);
  const runtimeIdentity = desktopRuntimeIdentity(values, environment);
  const [viteReady, gatewayReady] = await Promise.all([
    probeHttp(values.viteReadinessUrl),
    isPortListening(values.gatewayPort),
  ]);
  return {
    profile: resolved.reference.profileName,
    mode: values.mode,
    runtimeProfile: runtimeIdentity.profile,
    web: {
      url: `http://127.0.0.1:${values.webPort}/`,
      health: viteReady,
      process: inspectManagedProcess(
        resolved.paths.profileState,
        values.viteService,
      ),
    },
    gateway: {
      port: values.gatewayPort,
      listening: gatewayReady,
      process: inspectManagedProcess(
        resolved.paths.profileState,
        values.tauriService,
      ),
    },
  };
}

export async function ensureDesktopStation(
  root,
  resolved,
  environment,
  inspectStation = stationStatus,
  launchStation = startStation,
) {
  if (!environment.PT_DEV_PROFILE_FILE) {
    return launchStation(root, environment);
  }
  // The isolated client owns its state, not a second Station. The original
  // Provisioner has already readied the machine-bound service.
  const stationEnvironment = { ...environment };
  for (const key of [
    'PT_DEV_PROFILE_FILE',
    'PT_DEV_PROFILE_FILE_AUTHORITY',
    'PT_ACCEPTANCE_RUNTIME_PROFILE_ROOT',
  ]) {
    delete stationEnvironment[key];
  }
  const status = await inspectStation(root, stationEnvironment);
  if (
    status.profile !== resolved.reference.machineProfileName
    || status.mode !== resolved.profile.PT_STATION_MODE
    || status.url.replace(/\/+$/u, '') !== resolved.profile.PT_STATION_URL.replace(/\/+$/u, '')
    || !status.health.ok
    || (status.mode === 'local' && status.process.status !== 'running')
  ) {
    throw new DevctlError(
      ERROR_CODES.CHECK_FAILED,
      'Isolated Desktop requires its original machine-bound Station to be ready',
      { profile: status.profile, mode: status.mode, url: status.url, processStatus: status.process.status },
    );
  }
  return status;
}

const ACCOUNT_PROVISION_SCRIPT = path.join(
  'tooling',
  'scripts',
  'local-dev',
  'provision-desktop-account.mjs',
);

export function accountProvisionMarkerPath(resolved, actor) {
  return path.join(resolved.paths.profileState, `account-provision-${actor}.json`);
}

// Profile-driven dev/test account injection over the loopback gateway.
// Runs only when the profile selects PT_TEST_ACTOR and no successful
// provisioning marker exists; the marker prevents a second password login
// (which would rotate the webview session) on later starts.
export function runAccountProvisioning(
  root,
  resolved,
  environment,
  { force = false } = {},
) {
  const actor = environment.PT_TEST_ACTOR;
  if (!actor) {
    return { action: 'skipped', reason: 'no PT_TEST_ACTOR', exitCode: 0 };
  }
  const marker = accountProvisionMarkerPath(resolved, actor);
  if (!force && fs.existsSync(marker)) {
    return { action: 'skipped', reason: 'marker', marker, exitCode: 0 };
  }
  const scriptPath = path.join(root, ACCOUNT_PROVISION_SCRIPT);
  const provisionEnv = {
    ...environment,
    // Auto-create the first backup (and recreate after a Station reset) when
    // the window-backed Secure Content runtime is ready.
    PT_TEST_RECOVERY_ENSURE: '1',
    PT_TEST_PROFILE: resolved.reference.profileName,
    PT_ENV_REPO: resolveEnvRepo(root, environment) ?? environment.PT_ENV_REPO,
    PT_TEST_RECOVERY_CACHE_FILE: path.join(
      resolved.paths.profileState,
      `recovery-phrase-${actor}.secret`,
    ),
  };
  const result = spawnSync(process.execPath, [scriptPath, '--json', '--ensure'], {
    cwd: root,
    env: provisionEnv,
    encoding: 'utf8',
    windowsHide: true,
  });
  let parsed = null;
  try {
    parsed = JSON.parse(result.stdout || '{}');
  } catch {
    parsed = null;
  }
  process.stdout.write(result.stdout || '');
  if (result.stderr) process.stderr.write(result.stderr);
  const ok = result.status === 0 && parsed?.ok === true;
  if (ok) {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(
      marker,
      JSON.stringify(
        {
          actor,
          action: parsed.action,
          actorPtid: parsed.actorPtid ?? null,
          at: new Date().toISOString(),
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
  }
  return {
    exitCode: result.status ?? 1,
    action: parsed?.action ?? 'failed',
    message: parsed?.message ?? null,
    marker,
  };
}

// Manual `desktop account-provision` entry; forces a fresh injection.
export function provisionDesktopAccount(root, environment = process.env) {
  const resolved = resolveProfile(root, environment);
  const childEnvironment = runtimeEnvironment(resolved, environment);
  return runAccountProvisioning(root, resolved, childEnvironment, { force: true });
}

export async function startDesktop(
  root,
  environment = process.env,
) {
  const resolved = resolveProfile(root, environment);
  const values = desktopValues(root, resolved);
  const mode = values.mode;
  const runtimeEnv = runtimeEnvironment(resolved, environment);
  const runtimeIdentity = desktopRuntimeIdentity(values, environment);
  const pnpm = findExecutable('pnpm', runtimeEnv);
  if (!pnpm) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      'pnpm is required to start Desktop',
    );
  }
  const pnpmCommand = pnpmInvocation(pnpm);
  const dependencyState = ensureDesktopDependencies(
    root,
    pnpmCommand,
    runtimeEnv,
    values,
  );
  const sourceCommit = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  }).stdout?.trim();
  if (!/^[0-9a-f]{40,64}$/u.test(sourceCommit ?? '')) {
    throw new DevctlError(
      ERROR_CODES.CHECK_FAILED,
      'Current Git commit is unavailable for Desktop runtime ownership',
    );
  }
  const existing = await desktopStatus(root, environment);
  const reconciliation = reconcileDesktopRuntime(
    resolved.paths.profileState,
    values,
    existing,
    sourceCommit,
  );
  const generatedSourceState = ensureDesktopGeneratedSources(
    root,
    runtimeEnv,
    values,
  );
  await ensureDesktopStation(root, resolved, environment);
  if (reconciliation.reused) {
    const accountProvisioning = runAccountProvisioning(
      root,
      resolved,
      runtimeEnv,
    );
    return {
      ...existing,
      dependenciesInstalled: dependencyState.installed,
      generatedSourcesPrepared: generatedSourceState.generated,
      accountProvisioning,
      reused: true,
    };
  }
  if (mode === 'native') {
    // Make owns startup; it disables Tauri's beforeDevCommand. Consume the
    // same native producer that standalone Tauri and distribution use.
    const preparation = spawnSync(process.execPath, [
      path.join(root, 'tooling', 'scripts', 'computer-use', 'prepare-driver.mjs'),
      '--profile', 'dev',
    ], {
      cwd: root, env: runtimeEnv, encoding: 'utf8', windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    const driverLog = path.join(resolved.paths.profileLogs, 'desktop-cua-driver.log');
    fs.mkdirSync(path.dirname(driverLog), { recursive: true });
    fs.writeFileSync(driverLog, `${preparation.stdout ?? ''}${preparation.stderr ?? ''}`);
    if (preparation.error || preparation.status !== 0) {
      throw new DevctlError(
        ERROR_CODES.DEPENDENCY_MISSING,
        `Desktop Cua Driver preparation failed; see ${driverLog}`,
        { status: preparation.status, cause: preparation.error?.message },
      );
    }
  }
  await assertPortsAvailable(values);

  fs.mkdirSync(runtimeIdentity.storageRoot, { recursive: true });
  runAppletBuild(root, pnpmCommand, runtimeEnv, values);
  const nativeRuntime = prepareNativeRuntime(root, runtimeEnv);
  writeTauriOverride(values, resolved.reference.worktreeId);

  const childEnvironment = windowsDeveloperEnvironment({
    ...runtimeEnv,
    PT_NATIVE_RUNTIME_HELPER: nativeRuntime.output,
    PT_PROFILE: runtimeIdentity.profile,
    // Profile Station is delivered through its own source-tagged channel so
    // the app can classify it as the environment tier. An externally supplied
    // PEERS_STATION_URL passes through runtimeEnv unchanged as the injected
    // tier; the Profile value must never overwrite it (NCP-D22/NCP-D23).
    PEERS_PROFILE_STATION_URL: resolved.profile.PT_STATION_URL,
    PEERS_STATION_MODE: resolved.profile.PT_STATION_MODE,
    PEERS_STORAGE_ROOT: runtimeIdentity.storageRoot,
    PT_GATEWAY_PORT: String(values.gatewayPort),
    VITE_GATEWAY_PORT: String(values.gatewayPort),
    CARGO_BUILD_JOBS: environment.CARGO_BUILD_JOBS ?? '1',
    ...(environment.PT_ACCEPTANCE_NATIVE_DEV === '1'
      ? {
          TAURI_WEBDRIVER_PORT:
            environment.PT_ACCEPTANCE_WEBDRIVER_PORT
            ?? environment.TAURI_WEBDRIVER_PORT,
          VITE_ACCEPTANCE_HARNESS: '1',
          VITE_RUNTIME_EVIDENCE_HARNESS: '1',
        }
      : {}),
  });

  const vite = spawnManaged({
    stateDirectory: resolved.paths.profileState,
    service: values.viteService,
    profile: resolved.reference.profileName,
    worktreeId: resolved.reference.worktreeId,
    command: process.execPath,
    args: [
      values.viteScript,
      '--force',
      '--host',
      '127.0.0.1',
      '--port',
      String(values.webPort),
    ],
    cwd: values.desktopDirectory,
    environment: childEnvironment,
    logPath: values.viteLog,
    ports: [values.webPort],
    readinessUrl: values.viteReadinessUrl,
    identityTokens: ['vite', String(values.webPort)],
    sourceCommit,
  });

  try {
    await waitForDesktopVite(
      values.webPort,
      mode,
      () => Boolean(inspectProcess(vite.pid)),
    );
    const tauriLogOffset = fs.existsSync(values.tauriLog)
      ? fs.statSync(values.tauriLog).size
      : 0;
    const tauri = spawnManaged({
      stateDirectory: resolved.paths.profileState,
      service: values.tauriService,
      profile: resolved.reference.profileName,
      worktreeId: resolved.reference.worktreeId,
      command: process.execPath,
      args: [
        values.tauriScript,
        ...desktopTauriArguments(values.configPath, childEnvironment),
      ],
      cwd: values.desktopDirectory,
      environment: childEnvironment,
      logPath: values.tauriLog,
      ports: [values.gatewayPort],
      identityTokens: ['tauri', path.basename(values.configPath)],
      sourceCommit,
    });
    await waitForPort(values.gatewayPort, {
      label: `Desktop ${mode} Gateway`,
      processAlive: () => Boolean(inspectProcess(tauri.pid)),
      timeoutMs: 1_800_000,
    });
    let accountProvisioning;
    try {
      accountProvisioning = runAccountProvisioning(
        root,
        resolved,
        childEnvironment,
      );
      if (accountProvisioning.exitCode === 4) {
        process.stdout.write(
          '[account-provision] restart Desktop once to finish identity recovery.\n',
        );
      } else if (accountProvisioning.exitCode !== 0) {
        process.stdout.write(
          `[account-provision] injection skipped/failed (exit ${accountProvisioning.exitCode}): ${accountProvisioning.message ?? ''}\n`,
        );
      }
    } catch (error) {
      accountProvisioning = { action: 'error', message: error.message };
      process.stdout.write(`[account-provision] ${error.message}\n`);
    }
    await waitForDesktopFrontend(values.tauriLog, {
      fromOffset: tauriLogOffset,
      processAlive: () => Boolean(inspectProcess(tauri.pid)),
    });
    const status = await desktopStatus(root, environment);
    if (
      !status.web.health.ok
      || !status.gateway.listening
      || status.web.process.status !== 'running'
      || status.gateway.process.status !== 'running'
    ) {
      throw new DevctlError(
        ERROR_CODES.START_TIMEOUT,
        `Desktop ${mode} did not reach a fully healthy managed state`,
        { status },
      );
    }
    return {
      ...status,
      dependenciesInstalled: dependencyState.installed,
      generatedSourcesPrepared: generatedSourceState.generated,
    };
  } catch (error) {
    for (const service of [values.tauriService, values.viteService]) {
      try {
        stopManagedProcess(resolved.paths.profileState, service);
      } catch {
        // Preserve the original startup error.
      }
    }
    throw error;
  }
}

export async function installDesktop(
  root,
  environment = process.env,
  platform = process.platform,
) {
  const adapter = desktopInstallAdapter(platform);
  const homeDirectory = environment.HOME
    || (platform === 'win32' ? environment.USERPROFILE : undefined);
  if (!homeDirectory) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      'HOME is required to install Desktop',
      { platform },
    );
  }
  const worktree = resolveDesktopWorktree(root, environment);
  const settings = desktopInstallSettingsForPlatform(
    platform,
    environment,
    homeDirectory,
    worktree,
  );
  const values = desktopInstallValues(root, homeDirectory);
  const pnpm = findExecutable('pnpm', environment);
  if (!pnpm) {
    throw new DevctlError(
      ERROR_CODES.DEPENDENCY_MISSING,
      'pnpm is required to install Desktop',
    );
  }
  const pnpmCommand = pnpmInvocation(pnpm);
  const platformPrerequisites = adapter.prepare(
    environment,
    findExecutable,
    spawnSync,
  );
  const dependencyState = ensureDesktopDependencies(
    root,
    pnpmCommand,
    environment,
    values,
  );
  const generatedSourceState = ensureDesktopGeneratedSources(
    root,
    environment,
    values,
  );
  const appletState = runAppletBuild(
    root,
    pnpmCommand,
    environment,
    values,
  );
  const sourceCommit = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  }).stdout?.trim();
  if (!/^[0-9a-f]{40,64}$/u.test(sourceCommit ?? '')) {
    throw new DevctlError(
      ERROR_CODES.CHECK_FAILED,
      'Current Git commit is unavailable for Desktop installation',
    );
  }

  fs.mkdirSync(values.stateDirectory, { recursive: true });
  const nativeRuntime = prepareNativeRuntime(root, environment);
  const committed = JSON.parse(fs.readFileSync(
    path.join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8',
  ));
  const config = desktopInstallTauriConfig(settings, committed.build?.beforeBuildCommand);
  config.bundle = {
    ...config.bundle,
    resources: {
      ...(committed.bundle?.resources ?? {}),
      ...(config.bundle?.resources ?? {}),
      ...nativeRuntime.resources,
    },
  };
  fs.writeFileSync(
    values.configPath,
    `${JSON.stringify(config, null, 2)}\n`,
  );
  adapter.clean(root, settings);
  const buildEnvironment = {
    ...environment,
    CARGO_BUILD_JOBS: environment.CARGO_BUILD_JOBS ?? '1',
    PT_BUILD_SOURCE_COMMIT: sourceCommit,
    PT_NATIVE_RUNTIME_HELPER: nativeRuntime.output,
  };
  const result = spawnSync(
    process.execPath,
    [
      values.tauriScript,
      ...desktopInstallTauriArguments(
        values.configPath,
        adapter.bundle,
        buildEnvironment,
      ),
    ],
    {
      cwd: values.desktopDirectory,
      env: buildEnvironment,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: 3_600_000,
    },
  );
  fs.writeFileSync(
    values.buildLog,
    `${result.stdout ?? ''}${result.stderr ?? ''}`,
  );
  if (result.error || result.status !== 0) {
    throw new DevctlError(
      ERROR_CODES.CHECK_FAILED,
      `Desktop application build failed; see ${values.buildLog}`,
      {
        status: result.status,
        signal: result.signal,
        cause: result.error?.message,
      },
    );
  }

  const installedSourceCommit = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  }).stdout?.trim();
  if (installedSourceCommit !== sourceCommit) {
    throw new DevctlError(
      ERROR_CODES.CHECK_FAILED,
      'Git source changed while Desktop was building; rerun the installation',
      { sourceCommit, installedSourceCommit },
    );
  }
  const sourcePath = adapter.resolveArtifact(root, settings);
  const installed = adapter.install({
    environment,
    findProgram: findExecutable,
    iconSourcePath: path.join(
      root,
      'apps',
      'desktop',
      'src-tauri',
      'icons',
      '128x128@2x.png',
    ),
    runCommand: spawnSync,
    settings,
    sourceCommit,
    sourcePath,
  });

  return {
    platform,
    appId: settings.appId,
    productName: settings.productName,
    deepLinkScheme: settings.deepLinkScheme,
    installPath: settings.installPath,
    sourceCommit,
    dependenciesInstalled: dependencyState.installed,
    generatedSourcesPrepared: generatedSourceState.generated,
    appletsBuilt: appletState.built,
    buildLog: values.buildLog,
    platformPrerequisites,
    ...installed,
  };
}

export async function stopDesktop(
  root,
  environment = process.env,
) {
  const resolved = resolveProfile(root, environment);
  const values = desktopValues(root, resolved);
  const results = [];
  for (const service of [values.tauriService, values.viteService]) {
    results.push(stopManagedProcess(resolved.paths.profileState, service));
  }
  return { profile: resolved.reference.profileName, mode: values.mode, results };
}

export async function restartDesktop(
  root,
  environment = process.env,
) {
  await stopDesktop(root, environment);
  return startDesktop(root, environment);
}
