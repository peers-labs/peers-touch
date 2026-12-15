/**
 * Desktop host boundary for the shared UEA Extension Point kernel.
 *
 * All desktop code imports the registry/loaders from this module rather than
 * the prototype package directly, so the package location and React binding
 * stay an internal detail. The kernel itself is React-free and shared with
 * Mobile; this file only re-exports it.
 */

export {
  ExtensionRegistry,
  globalExtensionRegistry,
  compareContributions,
} from '@peers-touch/prototype-ui-system/extensibility/extension-registry';
export {
  contributionsFromB0Package,
  parseSkillFrontmatter,
  validateManifestIdentity,
} from '@peers-touch/prototype-ui-system/extensibility/b0-loader';
export { EXTENSION_POINTS } from '@peers-touch/prototype-ui-system/extensibility/types';
export type {
  BindingKind,
  ContributionDescriptor,
  ContributionInput,
  ExtensionPointId,
  TrustTier,
} from '@peers-touch/prototype-ui-system/extensibility/types';
export {
  unifyAppletManifests,
  parseAgentBinding,
  AppletManifestError,
} from '@peers-touch/prototype-ui-system/extensibility/applet-manifest';
export {
  loadAppletPackage,
  appletContributionsFromBinding,
} from '@peers-touch/prototype-ui-system/extensibility/applet-loader';
export { checkPermission, isKnownPermission } from '@peers-touch/prototype-ui-system/extensibility/applet-capabilities';
export type {
  UnifiedAppletBinding,
  DeclaredAgentBinding,
} from '@peers-touch/prototype-ui-system/extensibility/applet-manifest';
export type {
  AppletSurfacePayload,
  AppletSurfaceContribution,
} from '@peers-touch/prototype-ui-system/extensibility/applet-loader';
