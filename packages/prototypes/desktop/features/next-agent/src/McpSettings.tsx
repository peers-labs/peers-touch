import { Button, Checkbox, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { SettingsSection } from '../../../../shared/ui-system/settings/SettingsPrimitives';
import type { Extension, McpConfig } from './capabilities';
import { mcpConfig, mcpProblem, probeMcp } from './mcp';
import { prototypeId } from './identity';
import type { Workspace } from './useWorkspace';

const statusLabels = { connected: '已连接（模拟）', disconnected: '已保存 · 未连接', 'auth-required': '等待授权', error: '连接失败' };
export function McpSettings({ w }: { w: Workspace }) {
  const draft = w.state.extensionDrafts?.MCP;
  const config = draft ? mcpConfig(draft) : undefined;
  const setDraft = (extension?: Extension) => w.setState(s => ({ ...s, extensionDrafts: { ...s.extensionDrafts, MCP: extension } }));
  const change = (values: Partial<McpConfig>) => {
    if (draft && config) setDraft({ ...draft, mcp: { ...config, ...values, status: 'disconnected', authorized: false, catalog: [] } });
  };
  const problem = draft && config ? !draft.name.trim() ? '请填写连接名称。' : mcpProblem(config) : undefined;
  const updateConfig = (id: string, mutate: (config: McpConfig) => McpConfig) => w.setState(s => ({ ...s,
    extensions: s.extensions.map(e => e.id === id ? { ...e, mcp: mutate(mcpConfig(e)) } : e) }));
  return <>
    <div className="na-library-title"><p>MCP 属于你的个人连接目录。绑定给 Agent 后，工具、资源和提示词才出现在任务中。</p>
      <Button actionId="mcp.add" label="添加 MCP" emphasis="primary" onActivate={() => {
        if (draft) { w.notify('已有 MCP 配置草稿，请先保存或放弃。'); return; }
        const e: Extension = { id: prototypeId(), name: '', kind: 'MCP', enabled: true, config: '' };
        setDraft({ ...e, mcp: mcpConfig(e) });
      }}/></div>
    <p className="na-muted">本页探测、OAuth 和目录发现使用明确的模拟服务。保存不表示连接成功；不发起真实命令或网络请求。</p>
    {draft && config && <SettingsSection title="连接配置 · 草稿自动保留"><div className="na-library-editor">
      <Field label="名称"><TextField aria-label="MCP 名称" value={draft.name} onValueChange={name => setDraft({ ...draft, name })}/></Field>
      <div className="na-library-fields">
        <Field label="传输"><Select label="MCP 传输" value={config.transport} options={[{ value: 'http', label: 'Streamable HTTP' }, { value: 'sse', label: 'SSE · 兼容模式' }, { value: 'stdio', label: 'stdio · 命令进程' }]}
          onValueChange={transport => change({ transport: transport as McpConfig['transport'] })}/></Field>
        <Field label="连接运行位置"><Select label="MCP 运行位置" value={config.location} options={[{ value: 'station', label: '我的 Station' }, { value: 'device', label: '当前设备' }]}
          onValueChange={location => change({ location: location as McpConfig['location'] })}/></Field>
      </div>
      {config.transport === 'stdio' ? <>
        <Field label="命令"><TextField aria-label="MCP 命令" value={config.command} onValueChange={command => change({ command })}/></Field>
        <Field label="argv · JSON 数组"><TextArea aria-label="MCP argv" value={config.argv} minimumRows={2} onValueChange={argv => change({ argv })}/></Field>
      </> : <Field label="MCP URL"><TextField aria-label="MCP URL" value={config.url} onValueChange={url => change({ url })}/></Field>}
      <Field label="环境变量引用"><TextArea aria-label="MCP 环境变量引用" value={config.envRefs} minimumRows={2} onValueChange={envRefs => change({ envRefs })}/></Field>
      <Field label="授权方式"><Select label="MCP 授权方式" value={config.auth} options={[{ value: 'none', label: '无需授权' }, { value: 'oauth', label: 'OAuth 授权' }, { value: 'credential', label: '凭据引用' }]}
        onValueChange={auth => change({ auth: auth as McpConfig['auth'] })}/></Field>
      {config.auth === 'credential' && <Field label="凭据引用"><TextField aria-label="MCP 凭据引用" value={config.credentialRef} onValueChange={credentialRef => change({ credentialRef })}/></Field>}
      <details className="na-profile-advanced"><summary>连接高级设置</summary><div className="na-library-editor">
        <Field label="超时（毫秒）"><TextField aria-label="MCP 超时" inputMode="numeric" value={String(config.timeoutMs)} onValueChange={value => change({ timeoutMs: Number(value) })}/></Field>
        <Field label="协议选择"><Select label="MCP 协议" value={config.protocol} options={[{ value: 'auto', label: '自动协商' }, { value: 'legacy', label: 'Legacy' }, { value: 'modern', label: 'Modern' }]}
          onValueChange={protocol => change({ protocol: protocol as McpConfig['protocol'] })}/></Field>
        <Field label="原型服务响应"><Select label="MCP 模拟响应" value={config.fixture} options={[{ value: 'ready', label: '正常示例服务' }, { value: 'offline', label: '设备 / 服务离线' }, { value: 'timeout', label: '连接超时' }, { value: 'tool-error', label: '连接成功，工具报错' }]}
          onValueChange={fixture => change({ fixture: fixture as McpConfig['fixture'] })}/></Field>
      </div></details>
      {problem && <p role="status">{problem}</p>}
      <div className="na-actions"><Button actionId="mcp.save" label="保存 MCP" emphasis="primary" availability={problem ? { kind: 'disabled', reason: problem } : undefined}
        onActivate={() => w.saveExtension({ ...draft, mcp: { ...config, status: 'disconnected', catalog: [], authorized: false, problem: undefined },
          config: config.transport === 'stdio' ? `${config.command} ${config.argv}` : config.url })}/>
        <Button actionId="mcp.discard" label="放弃 MCP 草稿" emphasis="quiet" onActivate={() => setDraft(undefined)}/></div>
    </div></SettingsSection>}
    <SettingsSection title="我的 MCP 连接"><div className="na-library-list">
      {w.state.extensions.filter(e => e.kind === 'MCP').map(e => {
        const config = mcpConfig(e);
        return <article className="na-library-item" key={e.id}><div><h2>{e.name}</h2>
          <small>{config.transport} · {config.location === 'station' ? 'Station' : '当前设备'} · 修订 {e.revision ?? 1} · {statusLabels[config.status]}</small>
          <p>{config.transport === 'stdio' ? `${config.command} ${config.argv}` : config.url}</p>
          {config.problem && <p role="status">{config.problem}</p>}
          <details><summary>能力目录 · {config.catalog.length} 项</summary>{config.catalog.map(item => <p key={item.name}>
            {item.kind} · {item.name}：{item.description} · {item.schema}</p>)}</details>
        </div><div className="na-actions">
          <Button actionId={`mcp.edit.${e.id}`} label="配置" emphasis="quiet" onActivate={() => {
            if (draft && draft.id !== e.id) { w.notify('已有 MCP 草稿，请先处理。'); return; }
            setDraft(draft ?? { ...structuredClone(e), mcp: config });
          }}/>
          <Checkbox label={`启用 ${e.name}`} checked={e.enabled} onChange={event => w.setExtensionEnabled(e.id, event.target.checked)}/>
          <Button actionId={`mcp.probe.${e.id}`} label={config.status === 'connected' ? '重新发现 / 重连' : '探测连接（模拟）'} emphasis="secondary"
            availability={!e.enabled ? { kind: 'disabled', reason: '先启用 MCP 再连接。' } : undefined} onActivate={() => updateConfig(e.id, probeMcp)}/>
          {config.auth === 'oauth' && <Button actionId={`mcp.auth.${e.id}`} label={config.authorized ? '撤销示例授权' : '完成示例 OAuth 授权'} emphasis="quiet"
            onActivate={() => updateConfig(e.id, c => ({ ...c, authorized: !c.authorized, status: 'disconnected', catalog: [], problem: undefined }))}/>}
          <Button actionId={`mcp.disconnect.${e.id}`} label="断开连接" emphasis="quiet"
            onActivate={() => updateConfig(e.id, c => ({ ...c, status: 'disconnected', catalog: [] }))}/>
          <Button actionId={`mcp.remove.${e.id}`} label="删除连接" emphasis="quiet" onActivate={() => w.removeExtension(e.id)}/>
        </div></article>;
      })}
    </div></SettingsSection>
  </>;
}
