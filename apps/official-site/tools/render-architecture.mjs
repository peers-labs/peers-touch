#!/usr/bin/env node
// Build-time generator for the architecture diagram readers.
//
// Source of truth:  apps/official-site/architecture/<slug>.<locale>.json
//                   (Archify candidate or canonical repository spec reference)
// Generated output: apps/official-site/public/architecture-assets/<slug>.<locale>.html
//                   (self-contained readers, gitignored; Astro copies public/ into dist/)
//
// The standalone HTML readers are deliberately NOT committed: they are large
// generated artifacts (~0.8MB each) produced by the vendored archify renderer.
// This script runs before `astro build` and can also be run directly:
//   node tools/render-architecture.mjs

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverDiagramSpecs, renderDiagram } from '../../../tooling/scripts/architecture/diagram-render.mjs';
import { renderProviderReader, renderProviderReview } from './provider-reader.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const sourceDir = join(appRoot, 'architecture');
const outputDir = join(appRoot, 'public', 'architecture-assets');
const archifyBin = join(appRoot, 'tools', 'archify', 'bin', 'archify.mjs');
const canonicalSpecs = new Map(discoverDiagramSpecs().map(spec => [spec.source, spec]));
const providerReview = [];

const SLUGS = [
  'product-world',
  'architecture',
  'desktop-center',
  'mobile-center',
  'station-center',
  'federation-center',
  'connectivity',
  'authority',
  'crypto',
  'secret-provisioning',
  'agent-execution',
  'provider-plugins',
  'provider-plugin-domains',
  'provider-plugin-loading',
  'provider-contract',
  'provider-experience',
  'provider-hooks',
  'applet-runtime',
  'plugin-lifecycle',
  'plugin-runtime',
  'plugin-discovery',
  'plugin-message-flow',
  'plugin-sandbox',
  'contracts',
  'deployment',
  'release-burn-flow',
  'bootstrap-meta-layers',
  'journey-access-route',
  'journey-same-station',
  'journey-device-messaging',
  'journey-federation-governance',
  'journey-cross-station',
  'journey-send-verdict',
  'journey-agent-execution',
  'journey-agent-resources',
  'journey-realtime-call',
  'journey-group-call',
];
const LOCALES = ['en', 'zh'];

// The authored candidates carry source-evidence anchors pinned to a specific
// repository revision. Those revisions are not present in every build
// environment (and never in immutable historical builds), while the website
// readers present the diagrams rather than run evidence verification. Strip
// evidence so the renderer is pure and deterministic at build time.
function stripEvidence(node) {
  if (Array.isArray(node)) return node.map(stripEvidence);
  if (node && typeof node === 'object') {
    const dropped = new Set([
      'sources',
      'source',
      'repository',
      'revision',
      'evidence',
      'sourceRefs',
    ]);
    return Object.fromEntries(
      Object.entries(node)
        .filter(([key]) => !dropped.has(key))
        .map(([key, value]) => [key, stripEvidence(value)]),
    );
  }
  return node;
}

rmSync(outputDir, { recursive: true, force: true });
mkdirSync(outputDir, { recursive: true });
const tmpDir = mkdtempSync(join(tmpdir(), 'archify-candidates-'));

let rendered = 0;
try {
  const supportedTypes = new Set([
    'architecture',
    'sequence',
    'workflow',
    'dataflow',
    'lifecycle',
    'class',
  ]);
  for (const locale of LOCALES) {
    for (const slug of SLUGS) {
      const candidate = JSON.parse(
        readFileSync(join(sourceDir, `${slug}.${locale}.json`), 'utf8'),
      );
      if (candidate.canonicalSpec) {
        const spec = canonicalSpecs.get(candidate.canonicalSpec);
        if (!spec || candidate.locale !== locale || !Array.isArray(candidate.notes)) {
          throw new Error(`${slug}.${locale}: invalid canonical diagram reference`);
        }
        writeFileSync(join(outputDir, `${slug}.${locale}.html`),
          renderProviderReader(candidate, spec));
        writeFileSync(join(outputDir, spec.output), renderDiagram(spec));
        if (locale === 'zh') providerReview.push({ candidate, spec });
        rendered += 1;
        continue;
      }
      const diagramType = candidate.diagram_type || 'architecture';
      if (!supportedTypes.has(diagramType)) {
        throw new Error(
          `${slug}.${locale}.json uses unsupported diagram_type: ${diagramType}`,
        );
      }
      const sanitizedPath = join(tmpDir, `${slug}.${locale}.json`);
      writeFileSync(sanitizedPath, JSON.stringify(stripEvidence(candidate)));
      execFileSync(
        process.execPath,
        [
          archifyBin,
          'render',
          diagramType,
          sanitizedPath,
          join(outputDir, `${slug}.${locale}.html`),
          '--quality',
          'showcase',
        ],
        { stdio: ['ignore', 'ignore', 'inherit'] },
      );
      rendered += 1;
    }
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}
writeFileSync(join(outputDir, 'provider-design-review.zh.html'),
  renderProviderReview(providerReview));

process.stdout.write(
  `rendered ${rendered} architecture readers -> public/architecture-assets\n`,
);
