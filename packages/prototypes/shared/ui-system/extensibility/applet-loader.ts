/**
 * B1 sandboxed-UI loader (UEA C3).
 *
 * Maps a unified applet binding to one or more `ep.ui.surface` contributions.
 * The contribution carries the runtime target/entry and the declared permission
 * set; the renderer still mounts the Lynx/lynx-web surface inside the applet
 * sandbox and the Rust/Mobile gateway enforces the allowlist.
 */

import { EXTENSION_POINTS, type ContributionInput } from './types';
import { unifyAppletManifests, type UnifiedAppletBinding } from './applet-manifest';

export interface AppletSurfacePayload {
  kind: 'applet-surface';
  targets: string[];
  entries: Record<string, string>;
  permissions: string[];
  unverifiedPermissions: string[];
  agentRef?: string;
  requireConsent: boolean;
}

export type AppletSurfaceContribution = ContributionInput<AppletSurfacePayload>;

export interface LoadAppletOptions {
  trust?: ContributionInput['trust'];
  order?: number;
  /** Which surface placement; storefront defaults to the privileged store. */
  placement?: ContributionInput['placement'];
}

export interface LoadedApplet {
  binding: UnifiedAppletBinding;
  contributions: AppletSurfaceContribution[];
}

/** Build the EP contribution(s) for an already-unified binding. */
export function appletContributionsFromBinding(
  binding: UnifiedAppletBinding,
  options: LoadAppletOptions = {},
): LoadedApplet {
  const trust = options.trust ?? (binding.pluginType === 'storefront' ? 'L0-official' : 'L2-community');
  const order = options.order ?? 120;
  const placement = options.placement ?? (binding.pluginType === 'storefront' ? 'primary' : 'extension-zone');

  const contribution: AppletSurfaceContribution = {
    id: `${binding.id}/surface.main`,
    ep: EXTENSION_POINTS.APPLET_SURFACE,
    pluginId: binding.id,
    pluginVersion: binding.version,
    name: binding.id,
    title: binding.name,
    description: binding.description,
    icon: 'puzzle',
    order,
    binding: 'B1-sandboxed-ui',
    trust,
    placement,
    payload: {
      kind: 'applet-surface',
      targets: binding.targets,
      entries: binding.entries,
      permissions: binding.permissions,
      unverifiedPermissions: binding.unverifiedPermissions,
      agentRef: binding.agentBinding?.agentRef,
      requireConsent: binding.agentBinding?.requireConsent ?? true,
    },
  };

  return { binding, contributions: [contribution] };
}

/** Parse the two raw descriptors and produce the B1 EP contribution. */
export function loadAppletPackage(
  plugin: Parameters<typeof unifyAppletManifests>[0],
  applet: Parameters<typeof unifyAppletManifests>[1],
  options: LoadAppletOptions = {},
): LoadedApplet {
  const binding = unifyAppletManifests(plugin, applet);
  return appletContributionsFromBinding(binding, options);
}
