import { useState } from 'react';
import { LarkBindingSurface, type LarkBindingAction, type LarkBindingDraft,
  type LarkBindingModel, type LarkBindingPhase } from '@peers-touch/ui-composite/channels';

const emptyDraft = (): LarkBindingDraft => ({
  name: '', platform: 'feishu', appId: '', appSecret: '', authentication: 'app_secret',
});
const scenarios: LarkBindingPhase[] = ['wait_admin', 'wait_identity', 'reauth_required', 'failed', 'expired', 'cancelled'];

/** Fixture state only; all dialog rendering is shared with the product adapter. */
export function LarkBindingPrototype({ open, locale, binding, onClose, onConnected }: {
  binding?: Pick<LarkBindingDraft, 'name' | 'platform' | 'appId' | 'authentication'>;
  open: boolean; locale: 'zh' | 'en'; onClose: () => void;
  onConnected: (name: string, platform: 'feishu' | 'lark', appId: string, authentication: LarkBindingDraft['authentication']) => void;
}) {
  const [model, setModel] = useState<LarkBindingModel>(() => ({
    open, purpose: binding ? 'replace' : 'create', mode: binding ? 'existing' : 'managed',
    phase: 'form', draft: { ...emptyDraft(), ...binding }, preview: true,
    serviceIdentity: new URLSearchParams(location.search).get('larkService') === 'ready'
      ? { name: 'preview.station.service (preview)', ready: true } : undefined,
  }));
  const patch = (value: Partial<LarkBindingModel>) => setModel(current => ({ ...current, ...value }));
  const onAction = (action: LarkBindingAction) => {
    const zh = locale === 'zh';
    switch (action) {
      case 'close': onClose(); break;
      case 'back': patch({ phase: 'form', error: undefined, validation: undefined }); break;
      case 'begin':
        patch({ phase: 'wait_scan', qrValue: `peers-touch://prototype/lark/${encodeURIComponent(model.draft.name)}`,
          expiresLabel: zh ? '二维码 5 分钟内有效' : 'QR code expires in 5 minutes' }); break;
      case 'check':
        patch({ validation: model.draft.authentication === 'client_assertion' && !model.serviceIdentity?.ready
          ? { valid: false, detail: zh ? '请先为 Station 配置服务身份，并在 TSP 绑定此应用。' : 'Configure the Station identity and bind this app in TSP first.' }
          : { valid: true, detail: zh ? '应用身份、消息与权限检查通过（预览）。' : 'App, messaging and permission checks passed (preview).' } }); break;
      case 'connect':
        onConnected(model.appIdentity?.name || model.draft.name || model.draft.appId, model.draft.platform,
          model.appIdentity?.appId || model.draft.appId, model.draft.authentication);
        onClose(); break;
      case 'retry':
        patch(['expired', 'reauth_required', 'cancelled'].includes(model.phase)
          ? { phase: 'wait_scan', error: undefined }
          : { phase: 'provisioning', error: undefined }); break;
      case 'preview-advance':
        if (model.phase === 'wait_scan') {
          patch({ phase: 'provisioning', appIdentity: { appId: 'cli_preview_app', name: model.draft.name },
            consoleUrl: model.draft.platform === 'lark' ? 'https://open.larksuite.com' : 'https://open.feishu.cn',
            steps: [
              { id: 'identity', label: zh ? '取得应用身份' : 'App identity', state: 'complete' },
              { id: 'auth', label: zh ? '检查认证方式' : 'Authentication', state: 'active' },
              { id: 'messages', label: zh ? '检查消息能力' : 'Messaging', state: 'pending' },
            ] });
        } else {
          const requested = new URLSearchParams(location.search).get('larkScenario') as LarkBindingPhase;
          const phase = scenarios.includes(requested) ? requested
            : model.draft.authentication === 'client_assertion' && !model.serviceIdentity?.ready ? 'wait_identity' : 'ready';
          patch({ phase, steps: model.steps?.map(step => ({ ...step,
            state: phase === 'ready' ? 'complete' : step.id === 'identity' ? 'complete' : 'pending' })),
            error: phase === 'failed' ? zh ? '应用缺少机器人消息权限。请在应用后台补齐后重新检查。'
              : 'Bot messaging permission is missing. Update the app console and check again.' : undefined });
        }
        break;
      case 'identity-help':
        patch({ error: zh ? '需管理员完成 App ID 与 PSM 绑定，并在 Station 部署环境配置 ZTI 或 doas 身份。App Secret 用户无需此配置。'
          : 'An administrator must bind App ID to PSM and configure ZTI or doas in the Station environment. App Secret does not require this setup.' }); break;
      case 'console':
        window.open(model.consoleUrl, '_blank', 'noopener,noreferrer'); break;
    }
  };
  return <LarkBindingSurface model={{ ...model, open }} locale={locale} intents={{
    onMode: mode => patch({ mode, error: undefined, validation: undefined }),
    onField: (field, value) => setModel(current => ({ ...current,
      draft: { ...current.draft, [field]: value,
        ...(field === 'authentication' ? { appSecret: '' } : {}) },
      validation: undefined, error: undefined })),
    onAction,
  }} />;
}
