import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SECURE_INPUT_BUNDLE = 'tauri-plugin-peers-secure-input_tauri-plugin-peers-secure-input.bundle';
const SECURE_INPUT_RESOURCES = ['en.lproj/Localizable.strings', 'zh-Hans.lproj/Localizable.strings'];

export function copySwiftResources(messagesPath, destination) {
  // Cargo emits build-script-executed for cached dependencies too. Its linker
  // paths identify the actual Swift products; scanning target/build would pick
  // stale hashes, features, SDKs or configurations.
  const messages = readFileSync(messagesPath, 'utf8').split('\n').filter(line => line.trim()).map(JSON.parse);
  if (!messages.some(message => message.reason === 'build-finished' && message.success === true)) {
    throw new Error('Swift resources require a successful Cargo build');
  }
  const bundles = new Map();
  for (const message of messages) {
    if (message.reason !== 'build-script-executed' || !message.out_dir) continue;
    const swiftRoot = join(realpathSync(message.out_dir), 'swift-rs');
    for (const linkedPath of message.linked_paths ?? []) {
      const path = linkedPath.replace(/^native=/, '');
      if (!existsSync(path)) continue;
      const products = realpathSync(path);
      const within = relative(swiftRoot, products);
      if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) continue;
      // These are directories Cargo links, not arbitrary Swift intermediate
      // outputs. SwiftPM's configuration symlinks are resolved above.
      for (const entry of readdirSync(products, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.endsWith('.bundle')) continue;
        const source = join(products, entry.name);
        if (bundles.has(entry.name) && bundles.get(entry.name) !== source) {
          throw new Error(`Conflicting linked Swift resource bundle: ${entry.name}`);
        }
        bundles.set(entry.name, source);
      }
    }
  }
  const secureInput = bundles.get(SECURE_INPUT_BUNDLE);
  for (const resource of SECURE_INPUT_RESOURCES) {
    if (!secureInput || !existsSync(join(secureInput, resource))) {
      throw new Error(`Missing linked Swift resource: ${SECURE_INPUT_BUNDLE}/${resource}`);
    }
  }
  mkdirSync(destination, { recursive: true });
  for (const [name, source] of bundles) {
    const target = join(destination, name);
    rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true });
  }
  // Verify the copy at Bundle.main.resourceURL before Xcode signs the App.
  for (const resource of SECURE_INPUT_RESOURCES) {
    const packaged = join(destination, SECURE_INPUT_BUNDLE, resource);
    if (!readFileSync(packaged).equals(readFileSync(join(secureInput, resource)))) {
      throw new Error(`Packaged Swift resource differs from linked product: ${packaged}`);
    }
  }
  return [...bundles.keys()];
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw new Error('Usage: copy-swift-resources.mjs CARGO_MESSAGES APP_RESOURCE_ROOT');
  const bundles = copySwiftResources(process.argv[2], process.argv[3]);
  process.stdout.write(`Embedded linked Swift resources: ${bundles.join(', ')}\n`);
}
