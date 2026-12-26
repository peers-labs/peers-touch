export const CapabilityMethod = {
  AppGetContext: 'app.getContext',
  IdentityGet: 'identity.get',
  AppGetLaunchOptions: 'app.getLaunchOptions',
  LifecycleOnReady: 'lifecycle.onReady',
  LifecycleReportReady: 'lifecycle.reportReady',
  LifecycleOnShow: 'lifecycle.onShow',
  LifecycleOnHide: 'lifecycle.onHide',
  LifecycleOnPause: 'lifecycle.onPause',
  LifecycleOnResume: 'lifecycle.onResume',
  LifecycleOnDestroy: 'lifecycle.onDestroy',
  LifecycleDestroy: 'lifecycle.destroy',
  NavigationOpenApplet: 'navigation.openApplet',
  NavigationCloseApplet: 'navigation.closeApplet',
  NavigationNavigateTo: 'navigation.navigateTo',
  NavigationRedirectTo: 'navigation.redirectTo',
  NavigationBack: 'navigation.back',
  NetworkRequest: 'network.request',
  NetworkUpload: 'network.upload',
  // SDK `network.uploadBinary` and the Desktop Rust host dispatch this exact
  // method (application/applets/mod.rs); the TS adoption gate and JSON schema
  // enum must accept the byte-for-byte name the dashboard OSS flow declares.
  NetworkUploadBinary: 'network.uploadBinary',
  NetworkDownload: 'network.download',
  // SDK `file.pick`; the Desktop host opens the native picker and imports the
  // selection into the applet sandbox. Mobile bridge support is tracked
  // separately and is not implied by the shared contract.
  FilePick: 'file.pick',
  StorageGet: 'storage.get',
  StorageSet: 'storage.set',
  StorageRemove: 'storage.remove',
  StorageClear: 'storage.clear',
  StorageKeys: 'storage.keys',
  StorageGetInfo: 'storage.getInfo',
  ConfigGet: 'config.get',
  SystemGetInfo: 'system.getInfo',
  SystemGetTheme: 'system.getTheme',
  SystemGetNetworkType: 'system.getNetworkType',
  UiShowToast: 'ui.showToast',
  UiShowLoading: 'ui.showLoading',
  UiHideLoading: 'ui.hideLoading',
  UiShowModal: 'ui.showModal',
  UiShowActionSheet: 'ui.showActionSheet',
  UiSetNavigationBar: 'ui.setNavigationBar',
  UiSetHeader: 'ui.setHeader',
  DeviceGetSafeArea: 'device.getSafeArea',
  DeviceGetWindowInfo: 'device.getWindowInfo',
  DeviceVibrate: 'device.vibrate',
  ClipboardGetText: 'clipboard.getText',
  ClipboardSetText: 'clipboard.setText',
  FileRead: 'file.read',
  FileWrite: 'file.write',
  FileDelete: 'file.delete',
  FileList: 'file.list',
  FileGetInfo: 'file.getInfo',
  EventsEmit: 'events.emit',
  EventsSubscribe: 'events.subscribe',
  EventsUnsubscribe: 'events.unsubscribe',
  EventsPoll: 'events.poll',
  SkillsRegister: 'skills.register',
  SkillsList: 'skills.list',
  SkillsInvoke: 'skills.invoke',
  TasksStart: 'tasks.start',
  TasksGet: 'tasks.get',
  TasksCancel: 'tasks.cancel',
  AgentStartSession: 'agent.startSession',
  AgentSend: 'agent.send',
  AgentStream: 'agent.stream',
  AiGenerate: 'ai.generate',
  AiChat: 'ai.chat',
  TelemetryTrack: 'telemetry.track',
  TelemetryReportError: 'telemetry.reportError',
  TelemetryMark: 'telemetry.mark',
  // D21 plugin store gateway. The Rust gateway owns the trust/PDP decision
  // (StoreMethod in store_gateway.rs); these strings must stay byte-for-byte
  // aligned with it so a granted storefront manifest passes the TS adoption
  // gate and the JSON schema enum.
  StoreListSources: 'store.listSources',
  StoreListEntries: 'store.listEntries',
  StoreAddSource: 'store.addSource',
  StoreRemoveSource: 'store.removeSource',
  StoreInstall: 'store.install',
  StoreUninstall: 'store.uninstall',
} as const;

export type CapabilityMethod = (typeof CapabilityMethod)[keyof typeof CapabilityMethod];

export const CapabilityMethods = Object.values(CapabilityMethod);

export const CAPABILITY_METHODS_SCHEMA = Object.freeze([...CapabilityMethods]);

export type AppletPermission = CapabilityMethod;

export function isCapabilityMethod(value: unknown): value is CapabilityMethod {
  return typeof value === 'string' && (CapabilityMethods as string[]).includes(value);
}

/** Visual emphasis a host header action may request. */
export type HeaderActionTone = 'default' | 'primary' | 'danger';

/**
 * One business action an applet injects into the host page header. The host
 * owns the header frame and renders these inside its actions slot; activation
 * is returned to the applet through the `ui.headerAction` host event.
 */
export interface HeaderAction {
  /** Stable identifier echoed back in the header-action event. */
  id: string;
  label: string;
  /** Optional icon name resolved by the host icon set. */
  icon?: string;
  tone?: HeaderActionTone;
  disabled?: boolean;
}

/** Params for `ui.setHeader`. Every field is optional; omitted fields keep
 *  the previous header value, while an explicit empty `actions` clears them. */
export interface SetHeaderParams {
  title?: string;
  subtitle?: string;
  actions?: HeaderAction[];
}

export interface NetworkRequestParams {
  service: string;
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  stream?: boolean;
}

export interface NetworkResponse<TBody = unknown> {
  status: number;
  headers: Record<string, string>;
  body: TBody;
}

export interface NetworkUploadParams {
  service: string;
  path: string;
  filePath?: string;
  fileName?: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface NetworkDownloadParams {
  service: string;
  path: string;
  filePath?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface StorageInfo {
  quotaBytes: number;
  usedBytes: number;
  keys: string[];
}

export interface AppRuntimeContext {
  appletId: string;
  sessionId: string;
  platform: 'desktop' | 'android' | 'ios' | 'harmony' | 'web' | 'standalone';
  runtime: 'lynx' | 'lynx-web' | 'web-host' | 'standalone';
  sdkVersion: string;
  bridgeProtocol: 'peers-touch.applet.bridge';
  launchParams?: Record<string, unknown>;
}

export interface SystemInfo {
  platform: AppRuntimeContext['platform'];
  hostVersion?: string;
  locale?: string;
  theme?: 'light' | 'dark' | 'system';
  networkType?: 'wifi' | 'cellular' | 'ethernet' | 'offline' | 'unknown';
}

export interface SafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface WindowInfo {
  width: number;
  height: number;
  pixelRatio: number;
}

export interface FileEntry {
  path: string;
  kind: 'file' | 'directory';
  sizeBytes: number;
}

export interface FileInfo {
  quotaBytes: number;
  usedBytes: number;
  entries: FileEntry[];
}
