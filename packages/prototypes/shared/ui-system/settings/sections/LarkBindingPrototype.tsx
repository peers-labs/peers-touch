import { useState } from 'react';
import { LarkBindingSurface, readLarkBotAvatar, larkBindingCopy, type LarkBindingAction, type LarkBindingDraft,
  type LarkBindingModel, type LarkBindingPhase } from '@peers-touch/ui-composite/channels';

const emptyDraft = (): LarkBindingDraft => ({
  name: '', platform: 'feishu', appId: '', appSecret: '', authentication: 'app_secret', avatarDataUrl: '',
});
const scenarios: LarkBindingPhase[] = ['wait_admin', 'wait_identity', 'reauth_required', 'failed', 'expired', 'cancelled'];

/** Fixture state only; all dialog rendering is shared with the product adapter. */
export function LarkBindingPrototype({ open, locale, binding, onClose, onConnected }: {
  binding?: Pick<LarkBindingDraft, 'name' | 'platform' | 'appId' | 'authentication'>;
  open: boolean; locale: 'zh' | 'en'; onClose: () => void;
  onConnected: (name: string, platform: 'feishu' | 'lark', appId: string, authentication: LarkBindingDraft['authentication'], avatarUrl?: string) => void;
}) {
  const [model, setModel] = useState<LarkBindingModel>(() => ({
    open, purpose: binding ? 'replace' : 'create', mode: binding ? 'existing' : 'managed',
    phase: 'form', entry: binding ? 'direct' : 'account', draft: { ...emptyDraft(), ...binding }, preview: true,
    serviceIdentity: new URLSearchParams(location.search).get('larkService') === 'ready'
      ? { name: 'preview.station.service (preview)', ready: true } : undefined,
  }));
  const patch = (value: Partial<LarkBindingModel>) => setModel(current => ({ ...current, ...value }));
  const onAction = (action: LarkBindingAction) => {
    const zh = locale === 'zh';
    switch (action) {
      case 'close': onClose(); break;
      case 'back': patch({ phase: model.account ? 'account_ready' : 'form', entry: 'account', mode: 'managed',
        draft: { ...model.draft, appId: '', appSecret: '' }, error: undefined, validation: undefined }); break;
      case 'change-account': patch({ phase: 'wait_scan', entry: 'account', mode: 'managed', account: undefined, applications: undefined,
        qrValue: `peers-touch://prototype/lark/${encodeURIComponent(model.draft.name)}`,
        expiresLabel: zh ? '二维码 5 分钟内有效' : 'QR code expires in 5 minutes',
        draft: { ...model.draft, appId: '', appSecret: '' }, error: undefined, validation: undefined }); break;
      case 'direct': patch({ phase: 'form', entry: 'direct', mode: 'existing' }); break;
      case 'begin':
        patch({ phase: 'wait_scan', qrValue: `peers-touch://prototype/lark/${encodeURIComponent(model.draft.name)}`,
          expiresLabel: zh ? '二维码 5 分钟内有效' : 'QR code expires in 5 minutes' }); break;
      case 'check':
        patch({ validation: model.draft.authentication === 'client_assertion' && !model.serviceIdentity?.ready
          ? { valid: false, detail: zh ? '请先为 Station 配置服务身份，并在 TSP 绑定此应用。' : 'Configure the Station identity and bind this app in TSP first.' }
          : { valid: true, detail: zh ? '应用身份、消息与权限检查通过（预览）。' : 'App, messaging and permission checks passed (preview).' } }); break;
      case 'continue':
        if (model.mode === 'managed' && model.assertionEnabled && !model.stationAssertionConfigured) {
          patch({ error: zh ? 'Station 尚未启用无密钥服务身份，请联系管理员配置后再试。'
            : 'Station service identity is not configured. Ask your administrator, then retry.' });
          break;
        }
        patch({ phase: 'provisioning',
          draft: { ...model.draft, authentication: model.assertionEnabled ? 'client_assertion' : 'app_secret' },
          appIdentity: { appId: model.mode === 'existing' ? model.draft.appId : 'cli_preview_app',
            avatarUrl: model.mode === 'managed' ? model.draft.avatarDataUrl || undefined : undefined,
            name: model.mode === 'existing' ? model.applications?.find(app => app.appId === model.draft.appId)?.name ?? '' : model.draft.name },
          consoleUrl: 'https://open.feishu.cn',
          steps: [{ id: 'identity', label: zh ? '应用身份' : 'App identity', state: 'complete' },
            { id: 'auth', label: zh ? '认证与消息能力' : 'Authentication and messaging', state: 'active' }] }); break;
      case 'connect':
        onConnected(model.appIdentity?.name || model.draft.name || model.draft.appId, model.draft.platform,
          model.appIdentity?.appId || model.draft.appId, model.draft.authentication, model.appIdentity?.avatarUrl);
        onClose(); break;
      case 'retry':
        patch(['expired', 'reauth_required', 'cancelled'].includes(model.phase)
          ? { phase: 'wait_scan', error: undefined }
          : { phase: 'provisioning', error: undefined }); break;
      case 'preview-advance':
        if (model.phase === 'wait_scan') {
          patch({ phase: 'phone_confirm' });
        } else if (model.phase === 'phone_confirm') {
          patch({ phase: 'account_loading' });
        } else if (model.phase === 'account_loading') {
          patch({ phase: 'account_ready', account: { name: zh ? '预览账号' : 'Preview account', tenantName: zh ? '预览企业' : 'Preview enterprise',
            avatarUrl: new URLSearchParams(location.search).get('larkAvatar') || undefined },
            applications: new URLSearchParams(location.search).get('larkApps') === 'empty' ? [] : [{ appId: 'cli_existing_preview', name: zh ? '已有助手' : 'Existing assistant' }],
            assertionEnabled: new URLSearchParams(location.search).get('larkPolicy') === 'keyless',
            stationAssertionConfigured: new URLSearchParams(location.search).get('larkService') === 'ready' });
        } else {
          const requested = new URLSearchParams(location.search).get('larkScenario') as LarkBindingPhase;
          const phase = scenarios.includes(requested) ? requested
            : model.draft.authentication === 'client_assertion' && !model.serviceIdentity?.ready ? 'wait_identity' : 'ready';
          patch({ phase, steps: model.steps?.map(step => ({ ...step,
            state: phase === 'ready' ? 'complete' : step.id === 'identity' ? 'complete' : 'pending' })),
            error: phase === 'failed' ? zh ? '应用缺少机器人消息权限。请在应用后台补齐后重新检查。'
              : 'Bot messaging permission is missing. Update the app console and check again.'
              : phase === 'wait_identity' ? zh ? 'Station 尚未启用无密钥服务身份。请联系管理员配置并绑定此 App ID，再重新检查。'
                : 'Station keyless service identity is not configured. Ask the administrator to configure it and bind this App ID, then check again.'
                : undefined });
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
    onAvatarRejected: () => patch({ error: larkBindingCopy[locale].avatarInvalid }),
    onAvatarFiles: async files => {
      if (!files[0]) return;
      patch({ busy: true });
      try {
        const avatarDataUrl = await readLarkBotAvatar(files[0]);
        setModel(current => ({ ...current, error: undefined, draft: { ...current.draft, avatarDataUrl } }));
      } catch { patch({ error: larkBindingCopy[locale].avatarInvalid }); }
      finally { patch({ busy: false }); }
    },
  }} />;
}
