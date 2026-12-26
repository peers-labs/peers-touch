/**
 * MobilePrototype — evidence host for the ONE mobile product surface.
 *
 * There is no second phone UI here: this host only mounts the real product
 * (`MobileApp`) inside a device frame and injects a scenario as its initial
 * AppState. Controlled evidence is a matter of STATE, never a parallel skin
 * (the historical foreign-library-era MobileShell / pages / English demo seeds are
 * deleted). Scenario controls live outside the device.
 *
 * URL contract is preserved: `?scenario=<id>` deep-links a scenario for the
 * acceptance scripts.
 */
import { useEffect, useState } from 'react';
import { northStarVariables, Select, UIProvider } from '@peers-touch/ui';
import { MobileApp } from './MobileApp';
import type { ProductScenario } from './app/model';
import './mobilePrototype.css';

interface ScenarioOption { value: ProductScenario; label: string; scene: string }

const SCENARIOS: ScenarioOption[] = [
  { value: 'agent-tool-view', label: 'Agent · 原工具查看', scene: 'Agent / Recorded tool views' },
  { value: 'agent-tool-view-loading', label: 'Agent · 工具会话读取', scene: 'Agent / Tool session loading' },
  { value: 'agent-reminder-loading', label: 'Agent · 提醒读取', scene: 'Agent / Reminder loading' },
  { value: 'agent-reminder-empty', label: 'Agent · 提醒空态', scene: 'Agent / Reminder empty' },
  { value: 'agent-reminder-error', label: 'Agent · 提醒恢复', scene: 'Agent / Reminder retry' },
  { value: 'agent-reminder-page', label: 'Agent · 提醒分页', scene: 'Agent / Reminder page' },
  { value: 'agent-reminder-detail-loading', label: 'Agent · 提醒详情读取', scene: 'Agent / Reminder detail loading' },
  { value: 'agent-reminder-detail-error', label: 'Agent · 提醒历史恢复', scene: 'Agent / Reminder history retry' },
  { value: 'agent', label: 'Agent · 小派对话', scene: 'Agent / Peer' },
  { value: 'agent-empty', label: 'Agent · 首次使用', scene: 'Agent / First use' },
  { value: 'agent-directory', label: 'Agent · 助手目录', scene: 'Agent / Directory' },
  { value: 'agent-search-loading', label: 'Agent · 检索中', scene: 'Agent / Search loading' },
  { value: 'agent-search-page', label: 'Agent · 检索分页', scene: 'Agent / Search page' },
  { value: 'agent-search-error', label: 'Agent · 检索恢复', scene: 'Agent / Search retry' },
  { value: 'agent-search-process', label: 'Agent · 过程定位', scene: 'Agent / Search process' },
  { value: 'agent-search-request', label: 'Agent · 请求定位', scene: 'Agent / Search request' },
  { value: 'agent-search-legacy', label: 'Agent · 旧消息定位', scene: 'Agent / Search legacy' },
  { value: 'agent-scope-denied', label: 'Agent · 超出账号范围', scene: 'Agent / Scope denial' },
  { value: 'agent-approval', label: 'Agent · 工具审批', scene: 'Agent / Approval' },
  { value: 'agent-expired', label: 'Agent · 审批过期', scene: 'Agent / Expired' },
  { value: 'agent-clarification', label: 'Agent · 等待回答', scene: 'Agent / Clarification' },
  { value: 'agent-offline', label: 'Agent · 离线恢复', scene: 'Agent / Offline' },
  { value: 'agent-model-missing', label: 'Agent · 无可用模型', scene: 'Agent / AI recovery' },
  { value: 'agent-upload-error', label: 'Agent · 附件失败', scene: 'Agent / Attachment error' },
  { value: 'agent-material-unknown', label: 'Agent · 上传待确认', scene: 'Agent / Material readback' },
  { value: 'agent-artifact-native', label: 'Agent · 成果版本与系统操作', scene: 'Agent / Exact artifact version' },
  { value: 'agent-profile-conflict', label: 'Agent · 资料版本冲突', scene: 'Agent / Conflict' },
  { value: 'agent-long-content', label: 'Agent · 长标题与文件名', scene: 'Agent / Long content' },
  { value: 'agent-command-unknown', label: 'Agent · 原请求待确认', scene: 'Agent / Unknown result' },
  { value: 'agent-material-snapshot', label: 'Agent · 已提交资料版本', scene: 'Agent / Submitted material' },
  { value: 'agent-material-revoked', label: 'Agent · 资料授权已撤回', scene: 'Agent / Revoked material' },
  { value: 'agent-desktop-approval', label: 'Agent · 跟进电脑任务', scene: 'Agent / Desktop task' },
  { value: 'agent-desktop-offline', label: 'Agent · 电脑离线', scene: 'Agent / Desktop offline' },
  { value: 'agent-desktop-reconnect', label: 'Agent · 读回电脑恢复', scene: 'Agent / Desktop readback' },
  { value: 'agent-desktop-readonly', label: 'Agent · 任务只可查看', scene: 'Agent / Read only' },
  { value: 'agent-desktop-result', label: 'Agent · 电脑任务成果', scene: 'Agent / Desktop result' },
  { value: 'agent-desktop-local-file', label: 'Agent · 电脑本地文件', scene: 'Agent / Local file' },
  { value: 'default', label: '产品默认（消息）', scene: 'Shell / Chats' },
  { value: 'primary-continuity', label: '一级页面 · 空态与静默同步', scene: 'Shell / Confirmed empty → settled update' },
  { value: 'me-cover', label: '我的 · 封面与下拉', scene: 'Me / Cover pull' },
  { value: 'journey', label: '首启 · 站点选择 / 门禁登录', scene: 'Launch' },
  { value: 'station-offline', label: '首启 · 站点离线', scene: 'Launch / Offline' },
  { value: 'gate-login', label: '门禁 · 邮箱+OAuth 登录', scene: 'Gate / Login' },
  { value: 'gate-login-email', label: '门禁 · 仅邮箱登录', scene: 'Gate / Email' },
  { value: 'gate-login-oauth', label: '门禁 · 仅 OAuth 登录', scene: 'Gate / OAuth' },
  { value: 'gate-invite', label: '门禁 · 邀请码 → 登录链', scene: 'Gate / Invite' },
  { value: 'gate-terms', label: '门禁 · 条款确认表单', scene: 'Gate / Schema' },
  { value: 'gate-custom', label: '门禁 · 自定义 Station 表单', scene: 'Gate / Custom' },
  { value: 'gate-unavailable', label: '门禁 · 不支持的设备审批', scene: 'Gate / Unavailable' },
  { value: 'gate-blocked', label: '门禁 · 禁止进入', scene: 'Gate / Blocked' },
  { value: 'gate-failed', label: '门禁 · 门禁失败', scene: 'Gate / Failed' },
  { value: 'gate-pending', label: '门禁 · 评估中', scene: 'Gate / Pending' },
  { value: 'gate-session-expired', label: '门禁 · 会话过期重登', scene: 'Gate / Re-auth' },
  { value: 'gate-login-failed', label: '门禁 · 登录错误态', scene: 'Gate / Login error' },
  { value: 'gate-oauth-progress', label: '门禁 · OAuth 进行中', scene: 'Gate / OAuth progress' },
  { value: 'gate-oauth-failed', label: '门禁 · OAuth 失败恢复', scene: 'Gate / OAuth failed' },
  { value: 'long-content', label: '长消息 · 标题省略 / 不溢出', scene: 'Shell / Thread' },
  { value: 'long-lists', label: '长列表 · 240 会话/联系人 · 480 消息', scene: 'Shell / Long lists' },
];

function resolveScenario(): ProductScenario {
  const requested = new URLSearchParams(window.location.search).get('scenario');
  // Legacy harness scenario ids map onto product state scenarios; unknown
  // ids fall back to the normal product surface rather than a second skin.
  const legacy: Record<string, ProductScenario> = {
    journey: 'journey',
    'station-removal': 'journey',
    'session-revoked': 'journey',
    'station-offline': 'station-offline',
    'long-lists': 'long-lists',
    'search-controlled': 'long-lists',
    'long-content': 'long-content',
  };
  const known = SCENARIOS.some(s => s.value === requested);
  if (known) return requested as ProductScenario;
  if (requested && legacy[requested]) return legacy[requested];
  return 'default';
}

export function MobilePrototype() {
  const [scenario, setScenario] = useState<ProductScenario>(resolveScenario);
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('scenario', scenario);
    window.history.replaceState(null, '', url);
  }, [scenario]);

  const meta = SCENARIOS.find(s => s.value === scenario) ?? SCENARIOS[0];

  return (
    <UIProvider theme="light" className="mp-provider" style={northStarVariables('light')}>
      <div className="mp-workbench">
        <div className="mp-evidence-toolbar">
          <span>Scenario</span>
          <Select
            aria-label="Evidence scenario"
            value={scenario}
            options={SCENARIOS.map(s => ({ value: s.value, label: s.label }))}
            onValueChange={value => setScenario((Array.isArray(value) ? value[0] : value) as ProductScenario)}
          />
        </div>
        <div className="mp-scene-label">
          <span>1. {meta.scene}</span>
        </div>

        <div className="mp-device" role="region" aria-label="Mobile device preview">
          <div className="mp-device-screen">
            {/* key remounts the product per scenario so injected state resets. */}
            <MobileApp key={scenario} scenario={scenario} />
          </div>
        </div>
      </div>
    </UIProvider>
  );
}

export default MobilePrototype;
