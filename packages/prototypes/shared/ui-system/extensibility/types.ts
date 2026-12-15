/**
 * Universal Extension Point (UEA) frontend contribution model.
 *
 * This is the framework-agnostic, serializable kernel shared by Desktop and
 * Mobile renderers. It deliberately contains no React and no host imports so
 * the same descriptor can later arrive from the Rust install kernel / Station
 * catalog over Tauri or the gateway. Renderers map descriptors to concrete
 * components; the registry never stores JSX.
 *
 * Contract source: `model/domain/extensibility/extension_point.proto` and
 * `docs/architecture/shared/extensibility/design.md`.
 */

/**
 * Stable extension-point ids. The `ep.<domain>.<surface>` namespace is owned by
 * the corresponding EP contract; adding a new id requires an EP descriptor.
 */
export const EXTENSION_POINTS = {
  /** Declarative settings section/card contribution (B0 content/UI). */
  SETTINGS_SECTION: 'ep.settings.section',
  /** A command/template/action contribution (skill / B0 content). */
  COMMAND: 'ep.command',
  /** Primary/secondary navigation item. Third parties default to the
   *  partner extension zone, never the locked primary rail (D / C2 boundary). */
  RAIL_ITEM: 'ep.ui.rail.item',
  /** A rendered applet surface (B1). */
  APPLET_SURFACE: 'ep.ui.surface',
} as const;

export type ExtensionPointId = (typeof EXTENSION_POINTS)[keyof typeof EXTENSION_POINTS] | (string & {});

/** Binding kind mirrors `BindingKind` in extension_point.proto (B0..B3). */
export type BindingKind = 'B0-content' | 'B1-sandboxed-ui' | 'B2-process' | 'B3-spi';

/** Trust tier mirrors `TrustTier` (L0..L3). */
export type TrustTier = 'L0-official' | 'L1-verified' | 'L2-community' | 'L3-untrusted';

/** Where a contribution is allowed to surface. */
export type ContributionPlacement = 'primary' | 'extension-zone' | 'settings';

/**
 * A single contribution descriptor. This is the wire/runtime shape produced
 * by the B0 loader from a `peers.plugin/v1` package and consumed by renderers.
 */
export interface ContributionDescriptor<TPayload = unknown> {
  /** Globally unique contribution id, `<pluginId>/<name>`. */
  id: string;
  /** Extension point this contribution binds to. */
  ep: ExtensionPointId;
  /** Owning plugin id (canonical dotted id). */
  pluginId: string;
  pluginVersion: string;
  /** Stable contribution name within the plugin. */
  name: string;
  /** Resolved display title (host resolves i18n keys when `titleKey` is set). */
  title: string;
  /** Optional i18n key; renderers prefer it over `title` when available. */
  titleKey?: string;
  description?: string;
  descriptionKey?: string;
  /** Icon id from the host icon set (renderer maps it; never a raw URL). */
  icon?: string;
  /** Lower sorts first; built-ins use the host order scale. */
  order: number;
  binding: BindingKind;
  trust: TrustTier;
  placement: ContributionPlacement;
  /** Whether the user has enabled this contribution. */
  enabled: boolean;
  /** Serializable, EP-specific payload (command ref, section kind, …). */
  payload?: TPayload;
}

/** Input used by loaders/built-ins to register a contribution. */
export type ContributionInput<TPayload = unknown> = Omit<
  ContributionDescriptor<TPayload>,
  'enabled'
> & {
  enabled?: boolean;
};

/** A registered EP descriptor describing the contract a host exposes. */
export interface ExtensionPointDescriptor {
  id: ExtensionPointId;
  /** Allowed binding kinds for this point. */
  acceptedBindings: BindingKind[];
  /** Minimum trust required for direct/primary placement. */
  primaryTrust?: TrustTier;
  /** Human-readable owner document path (governance trace). */
  ownerDoc?: string;
}

export type ContributionListener = () => void;
