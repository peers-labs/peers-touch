import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// Keep build/cache/source validation in the single official-worker producer.
// Node selects the Python launcher used on each supported development host.
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prepare-driver.py');
const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [
  script, ...process.argv.slice(2),
], { stdio: 'inherit', windowsHide: true });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
