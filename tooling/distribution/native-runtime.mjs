// Build the existing Go native location owner for the Desktop target. This
// module prepares a bundle resource; CLI installation stays in the Go owner.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export function nativeRuntimeResource(root, platform = process.platform, architecture = process.arch) {
  const os = { linux: 'linux', darwin: 'darwin', macos: 'darwin', win32: 'windows', windows: 'windows' }[platform];
  const arch = { x64: 'amd64', x86_64: 'amd64', amd64: 'amd64', arm64: 'arm64', aarch64: 'arm64',
    universal: 'universal' }[architecture];
  if (!os || !arch) throw new Error(`Unsupported native runtime target: ${platform}/${architecture}`);
  if (arch === 'universal' && os !== 'darwin') throw new Error('Universal native runtime requires macOS');
  const name = os === 'windows' ? 'native-cli-runtime.exe' : 'native-cli-runtime';
  const output = path.join(root, 'tooling', 'distribution', 'build', 'native-runtime', `${os}-${arch}`, name);
  const source = path.relative(path.join(root, 'apps', 'desktop', 'src-tauri'), output).split(path.sep).join('/');
  return { os, arch, output, resources: { [source]: `native-runtime/${name}` } };
}

export function nativeRuntimeTarget(root, environment = process.env) {
  const triple = environment.CARGO_BUILD_TARGET;
  if (!triple) return nativeRuntimeResource(root);
  const match = /^(x86_64|aarch64|universal)-(apple-darwin|pc-windows-(?:gnu|msvc)|unknown-linux-(?:gnu|musl))$/u.exec(triple);
  if (!match) throw new Error(`Unsupported native runtime Rust target: ${triple}`);
  const platform = match[2] === 'apple-darwin' ? 'darwin'
    : match[2].startsWith('pc-windows-') ? 'windows' : 'linux';
  return { ...nativeRuntimeResource(root, platform, match[1]), rustTarget: triple };
}

export function prepareNativeRuntime(root, environment = process.env, target = nativeRuntimeTarget(root, environment), run = spawnSync) {
  fs.mkdirSync(path.dirname(target.output), { recursive: true });
  if (target.arch === 'universal') {
    const slices = ['amd64', 'arm64'].map((arch) =>
      prepareNativeRuntime(root, environment, nativeRuntimeResource(root, 'darwin', arch), run));
    const result = run('lipo', ['-create', ...slices.map((slice) => slice.output), '-output', target.output], {
      env: environment, encoding: 'utf8', windowsHide: true, timeout: 60_000,
    });
    const log = `${target.output}.build.log`;
    fs.writeFileSync(log, `${result.stdout ?? ''}${result.stderr ?? ''}`);
    if (result.error || result.status !== 0 || !fs.existsSync(target.output)) {
      throw new Error(`Native runtime universal helper build failed; see ${log}`);
    }
    return target;
  }
  const result = run(environment.GO ?? 'go',
    ['build', '-trimpath', '-o', target.output, './cmd/native-cli-runtime'], {
      cwd: path.join(root, 'apps', 'station', 'app'),
      env: { ...environment, GOOS: target.os, GOARCH: target.arch, CGO_ENABLED: '0' },
      encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 600_000,
    });
  const log = `${target.output}.build.log`;
  fs.writeFileSync(log, `${result.stdout ?? ''}${result.stderr ?? ''}`);
  if (result.error || result.status !== 0 || !fs.existsSync(target.output)) {
    throw new Error(`Native runtime helper build failed; see ${log}`);
  }
  return target;
}
