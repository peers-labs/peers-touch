/**
 * B0 content-package loader (UEA C2).
 *
 * Maps a validated `peers.plugin/v1` package descriptor (and, for skills, the
 * `SKILL.md` frontmatter) into serializable EP contributions. The loader is
 * pure and framework-agnostic; the host install layer feeds it the manifests
 * recorded by the Rust install kernel (C1) or the Station catalog (C4).
 *
 * B0 packages carry instructions/content rather than executable code:
 *  - `skill` -> one `ep.command` contribution (the skill becomes invocable);
 *  - future i18n namespace / template packs map to their own EPs.
 *
 * Trust is NOT inferred from the id string here: it is supplied by the caller
 * from the verified source/signature/install record (D15 trust chain).
 */

import {
  EXTENSION_POINTS,
  type BindingKind,
  type ContributionInput,
  type TrustTier,
} from './types';

/** Structural subset of `plugin.json` the loader needs. */
export interface PluginManifestLike {
  schema?: unknown;
  id?: unknown;
  type?: unknown;
  name?: unknown;
  version?: unknown;
  description?: unknown;
}

export interface SkillFrontmatter {
  name?: string;
  description?: string;
}

export interface LoadB0Options {
  /** Verified trust tier from the source/signature layer. */
  trust?: TrustTier;
  /** Explicit order override base. */
  order?: number;
}

export interface LoadedB0Package {
  pluginId: string;
  pluginVersion: string;
  contributions: ContributionInput[];
}

const PLUGIN_SCHEMA_V1 = 'peers.plugin/v1';
const ID_PATTERN = /^[a-z0-9]+(\.[a-z0-9-]+)+$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Minimal YAML-frontmatter reader for SKILL.md (name/description only). */
export function parseSkillFrontmatter(markdown: string): SkillFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) return {};
  const result: SkillFrontmatter = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key === 'name') result.name = value;
    if (key === 'description') result.description = value;
  }
  return result;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/**
 * Validate the load-bearing identity fields. Full schema validation is the
 * Conformance Kit's job; this guards the runtime mapping.
 */
export function validateManifestIdentity(manifest: unknown): {
  id: string;
  version: string;
  type: string;
  name: string;
} {
  const value = (manifest ?? {}) as PluginManifestLike;
  if (value.schema !== PLUGIN_SCHEMA_V1) {
    throw new Error(`unsupported plugin schema: ${String(value.schema)}`);
  }
  const id = asString(value.id);
  const version = asString(value.version);
  const type = asString(value.type);
  const name = asString(value.name);
  if (!id || !ID_PATTERN.test(id)) throw new Error(`invalid plugin id: ${String(value.id)}`);
  if (!version || !SEMVER_PATTERN.test(version)) {
    throw new Error(`invalid plugin version: ${String(value.version)}`);
  }
  if (!type) throw new Error('plugin type is required');
  if (!name) throw new Error('plugin name is required');
  return { id, version, type, name };
}

/**
 * Map one B0 package to contributions. Returns an empty list for non-B0 types
 * (applet/mcp/agent/provider are bound by later milestones), and throws on an
 * invalid identity manifest so a bad package never reaches the registry.
 */
export function contributionsFromB0Package(
  manifest: unknown,
  options: LoadB0Options & { skillMarkdown?: string } = {},
): LoadedB0Package {
  const identity = validateManifestIdentity(manifest);
  const trust: TrustTier = options.trust ?? 'L2-community';
  const baseOrder = options.order ?? 100;
  const description = asString((manifest as PluginManifestLike | null)?.description);

  if (identity.type !== 'skill') {
    // B1/B2 packages are mapped by their own loaders in C3/C4.
    return { pluginId: identity.id, pluginVersion: identity.version, contributions: [] };
  }

  const frontmatter = options.skillMarkdown ? parseSkillFrontmatter(options.skillMarkdown) : {};
  const skillName = frontmatter.name || identity.id.split('.').pop() || identity.id;
  const skillDescription = frontmatter.description || description;

  const binding: BindingKind = 'B0-content';
  const contribution: ContributionInput<{
    kind: 'skill';
    skillName: string;
    entry: 'SKILL.md';
  }> = {
    id: `${identity.id}/command.${skillName}`,
    ep: EXTENSION_POINTS.COMMAND,
    pluginId: identity.id,
    pluginVersion: identity.version,
    name: skillName,
    title: identity.name,
    description: skillDescription,
    icon: 'sparkles',
    order: baseOrder,
    binding,
    trust,
    placement: 'extension-zone',
    payload: { kind: 'skill', skillName, entry: 'SKILL.md' },
  };

  return {
    pluginId: identity.id,
    pluginVersion: identity.version,
    contributions: [contribution],
  };
}
