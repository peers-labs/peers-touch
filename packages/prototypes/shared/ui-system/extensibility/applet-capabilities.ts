/**
 * Applet bridge capability vocabulary (B1 projection).
 *
 * The enforcement authority is the Desktop Rust gateway
 * (`domain/applets::authorize_manifest_permission`, exact dotted-method
 * allowlist) and the Mobile bridge. This shared catalog is the Desktop/Mobile
 * web projection used for consent copy, manifest lint and the EP contribution
 * model. It is intentionally a projection, not a second enforcement authority:
 * a method absent here is reported as `unverified` for review, never silently
 * allowed by this module.
 *
 * Namespaces mirror the `dispatch_applet_capability` match arms in
 * `apps/desktop/src-tauri/src/application/applets/mod.rs`.
 */

export const APPLET_CAPABILITY_NAMESPACES = [
  'app',
  'lifecycle',
  'navigation',
  'storage',
  'network',
  'config',
  'system',
  'ui',
  'device',
  'clipboard',
  'file',
  'events',
  'skills',
  'tasks',
  'agent',
  'atelier',
  'ai',
  'telemetry',
] as const;

export type AppletCapabilityNamespace = (typeof APPLET_CAPABILITY_NAMESPACES)[number];

/**
 * Known dotted methods per namespace, evidenced by the Rust dispatcher and the
 * official hello/storefront manifests. This list grows as bridge methods are
 * added; the Conformance Kit cross-checks real manifests.
 */
export const KNOWN_APPLET_METHODS: Record<AppletCapabilityNamespace, readonly string[]> = {
  app: ['getContext'],
  lifecycle: ['ready', 'reportReady', 'destroy'],
  navigation: ['navigate', 'back'],
  storage: ['get', 'set', 'remove', 'clear', 'keys'],
  network: ['request'],
  config: ['get', 'set', 'getConfig', 'setConfig'],
  system: ['getInfo'],
  ui: ['showToast', 'showConfirm'],
  device: ['vibrate'],
  clipboard: ['read', 'write'],
  file: ['read', 'write', 'pick', 'open'],
  events: ['on', 'off', 'emit', 'subscribe'],
  skills: ['list', 'invoke'],
  tasks: ['start', 'cancel', 'list'],
  agent: ['startSession', 'stream', 'send'],
  atelier: ['workspace.load', 'project.createFromGoal', 'message.send'],
  ai: ['chat', 'generate'],
  telemetry: ['track', 'reportError'],
};

export type PermissionStatus = 'known' | 'unknown-namespace' | 'unknown-action';

export interface PermissionCheck {
  method: string;
  namespace: string;
  action: string;
  status: PermissionStatus;
}

/**
 * Trim a permission string. The Rust gateway lowercases only the capability
 * namespace when building `<namespace>.<action>`; the action keeps its
 * canonical camelCase and `authorize_manifest_permission` is an exact match.
 * So `app.getContext` and `app.getcontext` are different methods, and casing
 * is preserved here rather than normalised away.
 */
export function normalizePermission(permission: string): string {
  return permission.trim();
}

/**
 * Classify one dotted permission method. The bridge convention is
 * `<namespace>.<action>`; some actions themselves contain dots (e.g.
 * `atelier.workspace.load`), so only the first segment is the namespace.
 */
export function checkPermission(rawMethod: string): PermissionCheck {
  const method = rawMethod.trim();
  const dot = method.indexOf('.');
  const namespace = (dot === -1 ? method : method.slice(0, dot)).toLocaleLowerCase();
  const action = dot === -1 ? '' : method.slice(dot + 1);

  if (!(APPLET_CAPABILITY_NAMESPACES as readonly string[]).includes(namespace)) {
    return { method, namespace, action, status: 'unknown-namespace' };
  }
  const knownActions = KNOWN_APPLET_METHODS[namespace as AppletCapabilityNamespace] ?? [];
  // Allow dotted sub-actions: the declared action may be a prefix chain whose
  // first segment is a known action (e.g. workspace.load under atelier).
  const firstAction = action.split('.')[0];
  const actionKnown = knownActions.includes(action) || knownActions.includes(firstAction);
  return {
    method,
    namespace,
    action,
    status: actionKnown ? 'known' : 'unknown-action',
  };
}

export function isKnownPermission(rawMethod: string): boolean {
  return checkPermission(rawMethod).status === 'known';
}
