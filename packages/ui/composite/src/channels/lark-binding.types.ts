export type LarkAppMode = 'managed' | 'existing';
export type LarkAuthentication = 'app_secret' | 'client_assertion';
export type LarkBindingPhase = 'form' | 'wait_scan' | 'provisioning' | 'wait_admin'
  | 'wait_identity' | 'reauth_required' | 'ready' | 'failed' | 'expired' | 'cancelled';
export type LarkBindingAction = 'begin' | 'check' | 'connect' | 'back' | 'close'
  | 'retry' | 'console' | 'identity-help' | 'preview-advance';
export interface LarkBindingDraft {
  name: string;
  platform: 'feishu' | 'lark';
  appId: string;
  appSecret: string;
  authentication: LarkAuthentication;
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
  appIdentity?: { appId: string; name: string };
  consoleUrl?: string;
  serviceIdentity?: { name: string; ready: boolean };
  validation?: { valid: boolean; detail: string };
  steps?: Array<{ id: string; label: string; state: 'pending' | 'active' | 'complete' | 'failed' }>;
  preview?: boolean;
}
export interface LarkBindingSurfaceProps {
  model: LarkBindingModel;
  intents: {
    onMode: (mode: LarkAppMode) => void;
    onField: <K extends keyof LarkBindingDraft>(field: K, value: LarkBindingDraft[K]) => void;
    onAction: (action: LarkBindingAction) => void;
  };
  locale: 'zh' | 'en';
}
