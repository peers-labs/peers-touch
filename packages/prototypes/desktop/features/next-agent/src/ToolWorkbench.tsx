import { Button, Field, Markdown, TextArea } from '@peers-touch/ui';
import { mcpConfig, mcpConnectionProblem } from './mcp';
import { pluginConfig, pluginConnectionProblem } from './plugins';
import type { Workspace } from './useWorkspace';
import { PermissionCard } from './PermissionCard';

export function ToolWorkbench({ w }: { w: Workspace }) {
  const t = w.task, draft = t.toolDraft;
  const connections = w.state.extensions.filter(e => (e.kind === 'MCP' || e.kind === 'Plugin') && w.agent?.extensionIds.includes(e.id));
  return <div className="na-context">
    {t.pendingPermission?.continuation === 'tool' && <PermissionCard w={w}/>}
    <h2>工具、资源与提示词</h2><p className="na-muted">这些手动调用属于当前任务。连接位置、参数和结果分别记录；结果由你加入下一轮资料或草稿后使用。调用均为模拟。</p>
    {connections.map(e => {
      const plugin = e.kind === 'Plugin', problem = plugin ? pluginConnectionProblem(e) : mcpConnectionProblem(e);
      const catalog = plugin ? pluginConfig(e).catalog : mcpConfig(e).catalog;
      return <section key={e.id}><h3>{e.name} · {e.kind} · {plugin || mcpConfig(e).location === 'station' ? 'Station' : '当前设备'}</h3>
      {problem ? <p role="status">{problem} 配置入口：Settings → AI → {plugin ? 'Plugins' : 'MCP'}。</p>
        : catalog.map(item => <div key={item.name} className="na-library-editor">
          <p>{item.kind} · {item.name}：{item.description}</p>
          <Button actionId={`${plugin ? 'plugin' : 'mcp'}.choose.${e.id}.${item.name}`} label={item.kind === 'tool' ? '准备调用工具' : item.kind === 'resource' ? '准备读取资源' : '准备获取提示词'} emphasis="quiet"
            onActivate={() => w.patch({ toolDraft: { extensionId: e.id, name: item.name, kind: item.kind, argumentsText: item.schema } })}/>
        </div>)}
    </section>; })}
    {!connections.length && <p className="na-muted">尚未绑定 MCP / Plugin。先在 Settings → AI 配置，再到 Profile 绑定。</p>}
    {draft?.open === false && <Button actionId="tool.resume-draft" label="继续之前的调用参数" emphasis="quiet"
      onActivate={() => w.patch({ toolDraft: { ...draft, open: true } })}/>}
    {draft && draft.open !== false && <section aria-label="工具调用草稿"><h3>{draft.name}</h3><Field label="调用参数 · JSON">
      <TextArea aria-label="工具调用参数" minimumRows={4} value={draft.argumentsText} onValueChange={argumentsText => w.patch({ toolDraft: { ...draft, argumentsText } })}/></Field>
      <div className="na-actions"><Button actionId="tool.execute" label="执行模拟调用" emphasis="primary"
        availability={w.agent?.mode === 'plan' || (t.agentSnapshot?.mode === 'plan' && w.active) ? { kind: 'disabled', reason: '这个助手只做计划，改为执行模式后再调用工具。' } : undefined}
        onActivate={w.callTool}/><Button actionId="tool.cancel" label="取消调用，保留参数" emphasis="quiet" onActivate={() => w.patch({
          toolDraft: { ...draft, open: false }, notes: [...t.notes, `取消了 ${draft.name} 的待调用请求；参数草稿保留，未执行（模拟）。`] })}/></div>
    </section>}
    <section aria-label="工具调用回执"><h3>调用记录 · {t.toolCalls.length}</h3>
      {!!t.hookReceipts.length && <details><summary>Hook 追踪</summary>{t.hookReceipts.filter(r => r.event.startsWith('tool.')).map(r => <p key={r.id}>
        {r.name} · {r.event} · {r.status} · {r.detail}</p>)}</details>}
      {t.toolCalls.map(call => <article key={call.id} className="na-library-editor" data-tool-call={call.id}>
        <strong>{call.name} · {call.status === 'success' ? '成功（模拟）' : '失败（模拟）'}</strong>
        <small>{call.owner} · {call.location} · 修订 {call.revision} · {call.source ? `${call.source}@${call.version} · ` : ''}{call.time}</small>
        <details><summary>参数</summary><pre className="na-history-json">{call.argumentsText}</pre></details>
        {call.error ? <p role="status">{call.error}</p> : <Markdown content={call.result ?? ''}/>}
        <div className="na-actions"><Button actionId={`tool.retry.${call.id}`} label="用原参数重新准备" emphasis="quiet" onActivate={() => w.patch({
          toolDraft: { extensionId: call.extensionId, name: call.name, kind: call.kind, argumentsText: call.argumentsText } })}/>
          {call.status === 'success' && <Button actionId={`tool.adopt.${call.id}`} label={call.kind === 'prompt' ? '放入任务草稿' : '加入下一轮资料'} emphasis="secondary"
            onActivate={() => {
              if (call.kind === 'prompt') w.patch({ draft: [t.draft, call.result].filter(Boolean).join('\n\n') });
              else w.patch({ sources: [...t.sources.filter(s => s.id !== `tool:${call.id}`),
                { id: `tool:${call.id}`, name: `${call.owner} ${call.name} · 修订 ${call.revision}`, text: call.result ?? '', readStatus: 'ready' }] });
              w.notify('已加入下一轮输入。当前采用快照不变。');
            }}/>}
        </div>
      </article>)}
    </section>
  </div>;
}
