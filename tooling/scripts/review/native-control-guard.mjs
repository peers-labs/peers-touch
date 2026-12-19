#!/usr/bin/env node
/**
 * native-control-guard — global ratchet for form-control component unification.
 *
 * The client UI identity contract (docs/client/common/ui-identity/components.md
 * §7) requires ordinary text entry to compose peers-ui Field/TextField/TextArea
 * and selection to compose Select. Native controls are allowed only for cases
 * the design system does not own (file pickers, range sliders, segmented PIN,
 * the composer's native input, acceptance harnesses).
 *
 * The APPROVED inventory below is the current, exact set of native form controls
 * in the product surfaces. It is a ratchet:
 *   - a control not listed here is NEW drift and fails the run;
 *   - an entry whose control was migrated away becomes "unused" and also fails,
 *     forcing the list to shrink in the same change (mirrors the
 *     primitive-layer-guard baseline discipline).
 *
 * Migrate a backlog entry to the named primitive and delete its row here.
 * Run: node tooling/scripts/review/native-control-guard.mjs [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const SCAN_ROOTS = ['apps/desktop/src', 'apps/mobile/src'];
const EXT = new Set(['.tsx']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.local', 'coverage']);

/**
 * key = `${relFile}#${tag}${inputType ? ':' + inputType : ''}`.
 * count = number of opening tags. `kind` is either 'native-required' (the
 * platform primitive must stay native) or 'migration-backlog' (target given).
 */
export const APPROVED = {
  // ---- desktop: genuinely native-only controls -------------------------
  'apps/desktop/src/components/ChatInput.tsx#input:file': {
    count: 1, kind: 'native-required', reason: 'attachment file picker',
  },
  'apps/desktop/src/components/chat/AttachmentItem.tsx#input:range': {
    count: 1, kind: 'native-required', reason: 'voice seek range slider',
  },
  'apps/desktop/src/components/common/PinInput.tsx#input:password': {
    count: 1, kind: 'native-required', reason: 'canonical segmented PIN primitive itself',
  },
  'apps/desktop/src/pages/AgentProfilePage.tsx#input:file': {
    count: 1, kind: 'native-required', reason: 'avatar/file picker',
  },
  // ---- desktop: composite-owned search grammar --------------------------
  // CommandMenu renders the shared ui-composite search input grammar
  // (ptc-search-input / 53px command frame + kbd slot), the same class used by
  // GlobalSearchSurface. A plain TextField would introduce a second search
  // look, so this is composite-owned rather than a migration target.
  'apps/desktop/src/components/CommandMenu.tsx#input:text': {
    count: 1, kind: 'native-required', reason: 'shared ui-composite ptc-search-input command grammar',
  },
  // The SettingsPage PIN workflow now composes components/common/PinInput
  // (see components/settings/PinSecurityDialog); its inline digit cells and
  // the former SettingsPage#input:text backlog row were removed together.
  // ---- mobile: native-required ----------------------------------------
  'apps/mobile/src/pages/ChatPage.tsx#input:file': {
    count: 2, kind: 'native-required', reason: 'file + camera capture inputs',
  },
  'apps/mobile/src/pages/settings/SettingsAcceptanceSurface.tsx#select': {
    count: 5, kind: 'native-required',
    reason: 'acceptance/automation harness selects driven by native drivers',
  },
  // Mobile Moments text entries were migrated to the shared @peers-touch/ui
  // TextField/TextArea (inline-edit / embedded framing); their data-acceptance-id
  // selectors are preserved for the acceptance Gates.
};

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(entry.name)) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

const TAG_RE = /<(input|select|textarea)\b([^>]*?)(?:\/?>)/gs;

export function scanInventory() {
  const actual = new Map();
  for (const root of SCAN_ROOTS) {
    const rootAbs = path.join(repoRoot, root);
    for (const file of walk(rootAbs)) {
      const rel = path.relative(repoRoot, file).split(path.sep).join('/');
      const src = fs.readFileSync(file, 'utf8');
      let m;
      TAG_RE.lastIndex = 0;
      while ((m = TAG_RE.exec(src))) {
        const tag = m[1];
        const attrs = m[2] || '';
        const typeMatch = /\btype=["']?([\w-]+)/.exec(attrs);
        const type = tag === 'input' ? (typeMatch ? typeMatch[1] : 'text') : '';
        const key = `${rel}#${tag}${tag === 'input' ? `:${type}` : ''}`;
        actual.set(key, (actual.get(key) ?? 0) + 1);
      }
    }
  }
  return actual;
}

export function evaluate() {
  const actual = scanInventory();
  const unknown = [];
  const countMismatch = [];
  for (const [key, count] of actual) {
    const approved = APPROVED[key];
    if (!approved) unknown.push({ key, count });
    else if (approved.count !== count) countMismatch.push({ key, expected: approved.count, actual: count });
  }
  const unused = [];
  for (const key of Object.keys(APPROVED)) {
    if (!actual.has(key)) unused.push(key);
  }
  const backlog = Object.entries(APPROVED)
    .filter(([, v]) => v.kind === 'migration-backlog')
    .map(([key, v]) => ({ key, target: v.target }));
  return { ok: unknown.length === 0 && countMismatch.length === 0 && unused.length === 0,
    unknown, countMismatch, unused, backlog, totalControls: [...actual.values()].reduce((a, b) => a + b, 0) };
}

function main() {
  const result = evaluate();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`Native control inventory: ${result.totalControls} controls, ${result.backlog.length} migration-backlog entries.`);
    for (const b of result.backlog) console.log(`  backlog ${b.key} -> ${b.target}`);
    if (result.unknown.length) {
      console.error('\nNEW unapproved native controls (migrate to peers-ui or add a reasoned entry):');
      for (const u of result.unknown) console.error(`  +${u.count} ${u.key}`);
    }
    if (result.countMismatch.length) {
      console.error('\nNative control count changed vs the approved inventory:');
      for (const c of result.countMismatch) console.error(`  ${c.key}: expected ${c.expected}, found ${c.actual}`);
    }
    if (result.unused.length) {
      console.error('\nApproved entries no longer present — remove them from APPROVED in the same change:');
      for (const key of result.unused) console.error(`  - ${key}`);
    }
  }
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
