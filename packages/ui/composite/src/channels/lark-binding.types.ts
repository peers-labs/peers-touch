export type LarkAppMode = 'managed' | 'existing';
export type LarkAuthentication = 'app_secret' | 'client_assertion';
export type LarkBindingPhase = 'form' | 'wait_scan' | 'phone_confirm' | 'account_loading' | 'account_ready' | 'provisioning' | 'wait_admin'
  | 'wait_identity' | 'reauth_required' | 'ready' | 'failed' | 'expired' | 'cancelled';
export type LarkBindingAction = 'begin' | 'check' | 'connect' | 'back' | 'close'
  | 'retry' | 'console' | 'identity-help' | 'preview-advance' | 'direct' | 'change-account' | 'continue';
export interface LarkBindingDraft {
  name: string;
  platform: 'feishu' | 'lark';
  appId: string;
  appSecret: string;
  authentication: LarkAuthentication;
  avatarDataUrl: string;
}
export interface LarkBindingModel {
  open: boolean;
  purpose?: 'create' | 'replace';
  mode: LarkAppMode;
  phase: LarkBindingPhase;
  draft: LarkBindingDraft;
  busy?: boolean;
  error?: string;
  qrValue?: string;
  expiresLabel?: string;
  appIdentity?: { appId: string; name: string; avatarUrl?: string };
  consoleUrl?: string;
  serviceIdentity?: { name: string; ready: boolean };
  validation?: { valid: boolean; detail: string };
  steps?: Array<{ id: string; label: string; state: 'pending' | 'active' | 'complete' | 'failed' }>;
  preview?: boolean;
  entry?: 'account' | 'direct';
  account?: { name: string; tenantName: string; avatarUrl?: string };
  applications?: Array<{ appId: string; name: string }>;
  assertionEnabled?: boolean;
  stationAssertionConfigured?: boolean;
}
export interface LarkBindingSurfaceProps {
  model: LarkBindingModel;
  intents: {
    onMode: (mode: LarkAppMode) => void;
    onField: <K extends keyof LarkBindingDraft>(field: K, value: LarkBindingDraft[K]) => void;
    onAction: (action: LarkBindingAction) => void;
    onAvatarFiles: (files: readonly File[]) => void;
    onAvatarRejected: () => void;
  };
  locale: 'zh' | 'en';
}
