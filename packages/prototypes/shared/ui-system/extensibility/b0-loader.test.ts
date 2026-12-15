import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  contributionsFromB0Package,
  parseSkillFrontmatter,
  validateManifestIdentity,
} from './b0-loader';
import { EXTENSION_POINTS } from './types';

const skillManifest = {
  schema: 'peers.plugin/v1',
  id: 'peers.commit-changelog',
  type: 'skill',
  name: 'Commit Changelog',
  version: '0.1.0',
  description: 'Turn commits into a user-facing changelog.',
};

const skillMarkdown = `---
name: commit-changelog
description: 把提交整理成更新日志。用于发布准备。
---

# Commit Changelog
Body.
`;

describe('parseSkillFrontmatter', () => {
  it('reads name and description', () => {
    expect(parseSkillFrontmatter(skillMarkdown)).toEqual({
      name: 'commit-changelog',
      description: '把提交整理成更新日志。用于发布准备。',
    });
  });

  it('returns empty object without frontmatter', () => {
    expect(parseSkillFrontmatter('# No frontmatter')).toEqual({});
  });
});

describe('validateManifestIdentity', () => {
  it('accepts canonical v1 identity', () => {
    expect(validateManifestIdentity(skillManifest).id).toBe('peers.commit-changelog');
  });

  it('rejects v2 schema and bad ids/versions', () => {
    expect(() => validateManifestIdentity({ ...skillManifest, schema: 'peers.plugin/v2' })).toThrow();
    expect(() => validateManifestIdentity({ ...skillManifest, id: 'nope' })).toThrow();
    expect(() => validateManifestIdentity({ ...skillManifest, version: '1.2' })).toThrow();
  });
});

describe('contributionsFromB0Package', () => {
  it('maps a skill to one ep.command B0 contribution', () => {
    const loaded = contributionsFromB0Package(skillManifest, {
      skillMarkdown,
      trust: 'L0-official',
    });
    expect(loaded.pluginId).toBe('peers.commit-changelog');
    expect(loaded.contributions).toHaveLength(1);
    const contribution = loaded.contributions[0];
    expect(contribution.ep).toBe(EXTENSION_POINTS.COMMAND);
    expect(contribution.binding).toBe('B0-content');
    expect(contribution.trust).toBe('L0-official');
    expect(contribution.pluginVersion).toBe('0.1.0');
    expect(contribution.payload).toMatchObject({ kind: 'skill', skillName: 'commit-changelog' });
    expect(contribution.id).toBe('peers.commit-changelog/command.commit-changelog');
  });

  it('returns no contributions for non-B0 types (bound in C3/C4)', () => {
    const loaded = contributionsFromB0Package({ ...skillManifest, type: 'mcp' });
    expect(loaded.contributions).toEqual([]);
  });

  it('defaults trust to community and derives skill name from id', () => {
    const loaded = contributionsFromB0Package(skillManifest);
    expect(loaded.contributions[0].trust).toBe('L2-community');
    expect(loaded.contributions[0].payload).toMatchObject({ skillName: 'commit-changelog' });
  });

  it('exact-source: loads the real R1 peers.commit-changelog package when present', () => {
    const candidates = [
      process.env.PEERS_PLUGINS_HOME ? `${process.env.PEERS_PLUGINS_HOME}/skills/peers.commit-changelog` : '',
      // vitest cwd is this package directory: packages/prototypes/shared/ui-system
      '../../../../../peers-plugins/skills/peers.commit-changelog',
      // Also tolerate running from the workspace root.
      '../peers-plugins/skills/peers.commit-changelog',
    ].filter(Boolean);
    const packageDir = candidates.find((dir) => existsSync(`${dir}/plugin.json`));
    if (!packageDir) {
      // External sibling repo is optional in CI; the hermetic cases above cover logic.
      return;
    }
    const manifest = JSON.parse(readFileSync(`${packageDir}/plugin.json`, 'utf8'));
    const markdown = readFileSync(`${packageDir}/skills/commit-changelog/SKILL.md`, 'utf8');
    const loaded = contributionsFromB0Package(manifest, { skillMarkdown, trust: 'L0-official' });
    expect(loaded.contributions).toHaveLength(1);
    expect(loaded.contributions[0].pluginId).toBe('peers.commit-changelog');
    expect(loaded.contributions[0].payload).toMatchObject({ skillName: 'commit-changelog' });
  });
});
