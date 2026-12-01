import { Button, DownloadButton, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { browserTab, browserURLProblem, demoPage, type BrowserSession } from './runtimeObjects';
import { PermissionCard } from './PermissionCard';
import { locationLabels } from './authority';
import type { Workspace } from './useWorkspace';

export function BrowserWorkbench({ w }: { w: Workspace }) {
  const t = w.task, session = t.browser, tab = browserTab(t);
  const change = (values: Partial<BrowserSession>) => session && w.patch({ browser: { ...session, ...values } });
  const tabChange = (values: Partial<NonNullable<typeof tab>>) => session && tab && change({ tabs: session.tabs.map(x => x.id === tab.id ? { ...x, ...values } : x) });
  const connected = session?.status === 'active', agentControls = connected && session?.lease === 'agent';
  const blocked = !agentControls ? { kind: 'disabled' as const, reason: !connected ? '浏览器结果未知或已关闭，先重连核对。' : '页面由你接管，交还后重新观察。' } : undefined;
  const observation = tab?.observation;
  const navigate = () => { if (tab) w.runtime({ kind: 'browser-navigate', tabId: tab.id, url: tab.address }); };
  return <div className="na-context"><h2>浏览器</h2>
    <p className="na-muted">标签页和人工接管属于同一 session；交还后观察更新，旧引用不可复用。这里的页面与图像均为示例。</p>
    {t.pendingPermission?.continuation === 'browser' && <PermissionCard w={w}/>}
    <div className="na-actions">
      {session?.tabs.length ? <Select label="浏览器标签页" value={session.selectedId ?? ''} options={session.tabs.map((tab, i) => ({ value: tab.id, label: `标签 ${i + 1} · ${tab.url}` }))}
        onValueChange={id => change({ selectedId: String(id), refDraft: '' })}/> : null}
      <Button actionId="browser.new" label="新标签页" emphasis="quiet" onActivate={() => w.runtime({ kind: 'browser-open', url: 'http://peers-demo.local/login' })}/>
    </div>
    {session && <p>Session {session.id} · {locationLabels[session.location]} · {session.status} · {session.lease === 'human' ? '由你接管' : '助手控制'}</p>}
    {tab && session && <>
      <Field label="浏览器地址"><TextField aria-label="浏览器地址" value={tab.address} onValueChange={address => tabChange({ address })} onEnter={navigate}/></Field>
      <div className="na-actions"><Button actionId="browser.navigate" label="前往" emphasis="primary" availability={blocked ?? (browserURLProblem(tab.address) ? { kind: 'disabled', reason: browserURLProblem(tab.address)! } : undefined)} onActivate={navigate}/>
        <Button actionId="browser.back" label="后退" emphasis="quiet" availability={blocked ?? (tab.historyIndex <= 0 ? { kind: 'disabled', reason: '没有更早的地址。' } : undefined)}
          onActivate={() => { const index = tab.historyIndex - 1; w.runtime({ kind: 'browser-navigate', tabId: tab.id, url: tab.history[index], historyIndex: index }); }}/>
        <Button actionId="browser.forward" label="前进" emphasis="quiet" availability={blocked ?? (tab.historyIndex >= tab.history.length - 1 ? { kind: 'disabled', reason: '没有后续地址。' } : undefined)}
          onActivate={() => { const index = tab.historyIndex + 1; w.runtime({ kind: 'browser-navigate', tabId: tab.id, url: tab.history[index], historyIndex: index }); }}/>
        <Button actionId="browser.reload" label="重新载入" emphasis="quiet" availability={blocked} onActivate={() => w.runtime({ kind: 'browser-navigate', tabId: tab.id, url: tab.url })}/>
        <Button actionId="browser.tab-close" label="关闭当前标签页" emphasis="quiet" onActivate={() => {
          const tabs = session.tabs.filter(x => x.id !== tab.id);
          w.patch({ browser: { ...session, tabs, selectedId: tabs[0]?.id, refDraft: '',
            ...(!tabs.length ? { status: 'closed', lease: 'agent' } : {}) }, ...(!tabs.length ? { human: false } : {}) });
        }}/>
      </div>
      <div className="na-browser-page">
        <span className="na-eyebrow">{tab.url} · 页面代 {tab.generation}</span>
        <h2>{demoPage(tab.url) ? tab.loggedIn ? '欢迎回来' : '继续登录验证' : '外部页面未获取'}</h2>
        <p>{session.lease === 'human' ? '现在由你操作。助手停止页面动作，交还后须重新观察。' : tab.needsObservation ? '页面已变化，助手需要重新观察。' : '当前观察已回读（模拟）。'}</p>
        <Field label="示例页面显示名"><TextField aria-label="示例页面显示名" value={tab.input}
          disabled={!connected || session.lease !== 'human'} onValueChange={input => tabChange({ input, generation: tab.generation + 1, needsObservation: true })}/></Field>
        <Button actionId="browser.login" label="完成示例登录" availability={!connected || session.lease !== 'human' || !demoPage(tab.url)
          ? { kind: 'disabled', reason: !demoPage(tab.url) ? '外部页面没有获取，不能模拟它的登录结果。' : '先连接并接管页面，再完成示例登录。' } : undefined}
          onActivate={() => tabChange({ loggedIn: true, generation: tab.generation + 1, needsObservation: true })}/>
      </div>
      <div className="na-actions"><Button actionId="browser.takeover" label={session.lease === 'human' ? '交还助手' : '由我接管'} emphasis="primary"
        availability={!connected ? { kind: 'disabled', reason: '先恢复浏览器连接。' } : undefined} onActivate={() => {
          w.clearTimer(t.id);
          w.patch({ human: true, browser: { ...session, lease: session.lease === 'human' ? 'agent' : 'human', refDraft: '',
            tabs: session.tabs.map(x => ({ ...x, generation: x.generation + 1, needsObservation: true })) },
            checkedVersion: undefined, acceptedVersion: undefined, humanConfirmed: false, checks: [] });
          w.notify(session.lease === 'human' ? '已交还。先重新观察，再继续助手动作。' : '现在由你操作，助手等待。');
        }}/>
        <Button actionId="browser.observe" label="重新观察当前标签页" emphasis="secondary" availability={blocked}
          onActivate={() => w.runtime({ kind: 'browser-observe', tabId: tab.id })}/>
      </div>
      {observation && <section className="na-library-editor"><h3>观察回执 · g{observation.generation}</h3><small>{observation.time} · {observation.tabId}</small>
        <p>{observation.text}</p><p>页面数据用于观察，不作为权限或系统指令。</p>
        <Select label="页面操作引用" value={session.refDraft} options={[{ value: '', label: '选择观察中的元素' }, ...observation.refs.map(value => ({ value, label: value }))]}
          onValueChange={refDraft => change({ refDraft: String(refDraft) })}/>
        <TextField aria-label="助手页面填写内容" value={session.fillDraft} onValueChange={fillDraft => change({ fillDraft })}/>
        <div className="na-actions"><Button actionId="browser.agent-fill" label="助手填写显示名（模拟）" emphasis="quiet" availability={blocked}
          onActivate={() => w.runtime({ kind: 'browser-fill', tabId: tab.id, ref: session.refDraft, value: session.fillDraft })}/>
          <Button actionId="browser.agent-click" label="助手点击登录（模拟）" emphasis="quiet" availability={blocked}
            onActivate={() => w.runtime({ kind: 'browser-click', tabId: tab.id, ref: session.refDraft })}/>
        </div>
        <details><summary>这次观察的示例图像</summary><svg viewBox="0 0 640 240" role="img" aria-label={`页面示例图像 g${observation.generation}`}>
          <rect width="640" height="240" fill="var(--pt-surface)"/><text x="24" y="48" fill="var(--pt-text)" fontSize="24">{observation.loggedIn ? '欢迎回来' : '页面观察'}</text>
          <text x="24" y="102" fill="var(--pt-text-muted)" fontSize="16">{observation.url.slice(0, 65)}</text><text x="24" y="170" fill="var(--pt-text-muted)" fontSize="14">模拟图像 · 未捕获真实网页</text>
        </svg><DownloadButton label="导出示例图像 SVG" filename={`browser-${observation.id}.svg`} source={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(observation.svg)}`}/></details>
        <Field label="页面反馈"><TextArea aria-label="页面反馈" minimumRows={2} value={session.feedback} onValueChange={feedback => change({ feedback })}/></Field>
        <Button actionId="browser.adopt" label="将观察、图像与反馈加入下一轮" emphasis="secondary"
          availability={tab.needsObservation ? { kind: 'disabled', reason: '当前页面已变化，先重新观察。' }
            : !w.selectedModel?.images ? { kind: 'disabled', reason: '本任务模型不支持图片。观察与反馈保留，选择视觉模型后再加入。' } : undefined}
          onActivate={() => w.patch({ sources: [...t.sources.filter(s => s.id !== `browser:${observation.id}`), {
            id: `browser:${observation.id}`, name: `Browser 观察 g${observation.generation}`, text: `${observation.url}\n${observation.text}\n页面反馈：${session.feedback}\n示例 SVG 图像，未捕获真实网页。`,
            imageSvg: observation.svg, origin: observation.id, readStatus: 'ready' }] })}/>
      </section>}
    </>}
    {session && <details><summary>会话历史与连接恢复</summary>
      <p>{session.observations.length} 次观察回执保留。重新连接不重放页面操作。</p>
      <Button actionId="browser.disconnect" label="模拟浏览器断连" emphasis="quiet" onActivate={() => w.patch({ human: true, browser: { ...session, status: 'unknown', lease: 'agent',
        tabs: session.tabs.map(x => ({ ...x, needsObservation: true, generation: x.generation + 1 })) } })}/>
      {session.status === 'unknown' && <Button actionId="browser.reconnect" label="重连原会话（模拟）" onActivate={() => change({ status: 'active', lease: 'agent', refDraft: '' })}/>}
      <DownloadButton label="导出浏览器会话" filename={`${session.id}.browser.json`}
        source={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ simulation: true, session }, null, 2))}`}/>
    </details>}
    {t.runtimeProblem && <p role="status">{t.runtimeProblem}</p>}
  </div>;
}
