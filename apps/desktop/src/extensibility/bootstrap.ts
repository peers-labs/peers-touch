/**
 * Composition glue between installed plugin descriptors and the EP registry.
 *
 * The C1 Rust install kernel records installed packages in `records.json`; the
 * C3 Tauri command will feed those descriptors (manifest + skill markdown)
 * here. This module is the single place that turns a B0 package into registered
 * contributions and returns a disposer for uninstall.
 */

import {
  contributionsFromB0Package,
  globalExtensionRegistry,
  type TrustTier,
} from './registry';

export interface InstalledB0Plugin {
  /** Parsed `plugin.json` object. */
  manifest: unknown;
  /** Raw SKILL.md markdown for skill packages (frontmatter extraction). */
  skillMarkdown?: string;
  /** Verified trust tier from the source/signature layer. */
  trust?: TrustTier;
}

/**
 * Register all B0 contributions of one installed plugin.
 * Returns a disposer that removes exactly those contributions.
 */
export function registerB0Plugin(plugin: InstalledB0Plugin): () => void {
  const loaded = contributionsFromB0Package(plugin.manifest, {
    skillMarkdown: plugin.skillMarkdown,
    trust: plugin.trust,
  });
  const disposers = loaded.contributions.map((contribution) =>
    globalExtensionRegistry.register(contribution),
  );
  return () => {
    for (const disposer of disposers) disposer.dispose();
  };
}
