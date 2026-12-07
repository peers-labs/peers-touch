// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfigFromFile, type Plugin } from 'vite';

const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url));
const documentPath = fileURLToPath(new URL('../../index.html', import.meta.url));
const evidenceFlags = [
  'PT_DESKTOP_E2E', 'VITE_ACCEPTANCE_HARNESS', 'VITE_RUNTIME_EVIDENCE_HARNESS',
];

async function initialDocument() {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, configPath);
  const plugin = loaded?.config.plugins?.flat().find(
    (candidate) => candidate && 'name' in candidate && candidate.name === 'peers-touch-boot-surface',
  ) as Plugin | undefined;
  const transform = plugin?.transformIndexHtml;
  if (!transform || typeof transform !== 'object' || !('handler' in transform)) {
    throw new Error('Missing original boot document transform');
  }
  return Reflect.apply(transform.handler, undefined, [
    readFileSync(documentPath, 'utf8'), { path: '/', filename: documentPath },
  ]);
}

describe('Initial Desktop document observation', () => {
  beforeEach(() => {
    for (const flag of evidenceFlags) vi.stubEnv(flag, '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(evidenceFlags)('installs the passive observer before modules with %s', async (flag) => {
    vi.stubEnv(flag, flag === 'PT_DESKTOP_E2E' ? 'true' : '1');
    const html = await initialDocument();
    expect(typeof html).toBe('string');
    if (typeof html !== 'string') throw new Error('Expected an initial HTML document');
    const observer = html.indexOf('window.__PT_WINDOW_OBSERVATIONS__ = []');
    expect(observer).toBeGreaterThan(html.indexOf('id="pt-boot-fallback"'));
    expect(observer).toBeLessThan(html.indexOf('<script type="module"'));
  });

  it('keeps passive observation out of ordinary production documents', async () => {
    vi.stubEnv('VITE_ACCEPTANCE_HARNESS', '0');
    const html = await initialDocument();
    expect(html).not.toContain('__PT_WINDOW_OBSERVATIONS__');
    expect(html).toContain('id="pt-boot-fallback"');
    expect(html).toContain('aria-busy="true" data-tauri-drag-region="deep"');
    expect(html).toContain('id="pt-boot-error" role="alert" data-tauri-drag-region="false"');
    expect(html).toContain('data:image/png;base64,');
  });
});
