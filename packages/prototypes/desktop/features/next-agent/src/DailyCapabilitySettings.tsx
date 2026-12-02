import { Button, Checkbox, Field, Select, TextArea, TextField } from '@peers-touch/ui';
import { discoveryCatalog } from './dailyCapabilities';
import { dueLabel, newSchedule, scheduleProblem } from './schedules';
import type { Workspace } from './useWorkspace';
import type { CapabilitySection } from './CapabilitySettings';

export function DiscoverSettings({ w, onNavigate }: { w: Workspace; onNavigate: (section: CapabilitySection) => void }) {
  const d = w.state.discovery;
  const items = discoveryCatalog.filter(e => (!d.kind || e.kind === d.kind) && [e.name, e.config, e.kind].join(' ').includes(d.query));
  return <div className="na-library-editor">
    <p>发现可安装到个人目录的能力。这里是原型示例目录，安装只保存配置；绑定、MCP 连接和 Plugin 激活分别完成。</p>
    <Field label="发现能力"><TextField aria-label="发现能力" appearance="search" value={d.query}
      onValueChange={query => w.setState(s => ({ ...s, discovery: { ...s.discovery, query } }))}/></Field>
    <Select label="能力类型" value={d.kind} options={[{ value: '', label: '全部' }, ...['Skill', 'MCP', 'Plugin'].map(value => ({ value, label: value }))]}
      onValueChange={kind => w.setState(s => ({ ...s, discovery: { ...s.discovery, kind: String(kind) } }))}/>
    <Select label="目录连接演练" value={d.fixture} options={[{ value: 'ready', label: '目录可用' }, { value: 'offline', label: '目录离线' }]}
      onValueChange={fixture => w.setState(s => ({ ...s, discovery: { ...s.discovery, fixture: fixture as typeof d.fixture, problem: undefined } }))}/>
    {items.map(e => {
      const installed = w.state.extensions.some(x => x.id === e.id), section = e.kind === 'Skill' ? 'skills' : e.kind === 'Plugin' ? 'plugins' : 'mcp';
      return <section key={e.id}><h3>{e.name} · {e.kind} · 1.0.0</h3><p>{e.config}</p>
        <p className="na-muted">{e.skill?.source ?? e.plugin?.source ?? e.mcp?.url} · 示例来源，未审计外部包。</p>
        <details><summary>查看资源、工具与权限</summary><pre>{e.skill ? e.skill.document + '\n\n' + e.skill.resources.map(r => `${r.path}\n${r.text}`).join('\n')
          : e.plugin?.manifest ?? 'MCP 只安装地址配置，连接后发现目录。'}</pre></details>
        <div className="na-actions"><Button actionId={`discover.install.${e.id}`} label={installed ? '已在个人目录' : '安装到个人目录'}
          availability={installed ? { kind: 'disabled', reason: '已经安装；到对应目录管理版本、启停或卸载。' } : undefined} onActivate={() => w.installDiscovery(e.id)}/>
          <Button actionId={`discover.manage.${e.id}`} label={`打开 ${e.kind} 目录`} emphasis="quiet" onActivate={() => onNavigate(section)}/></div>
      </section>;
    })}
    {!items.length && <p>没有匹配项。可清空搜索，或到对应目录导入自己的能力。</p>}
    {d.problem && <p role="status">{d.problem}</p>}
    <details><summary>安装回执</summary>{d.receipts.map((text, i) => <p key={i}>{text}</p>)}</details>
  </div>;
}
export function VoiceSettings({ w }: { w: Workspace }) {
  const v = w.state.voiceDraft ?? w.state.voice, saved = w.state.voice;
  const patch = (values: Partial<typeof v>) => w.setState(s => ({ ...s, voiceDraft: { ...v, ...values } }));
  return <div className="na-library-editor">
    <p>语音先转成可编辑文字，再由你发送。凭据由 Dashboard 接入，Desktop 选择已授权语音模型。当前为转写与权限演练，未采集真实音频。</p>
    <Checkbox label="启用语音输入" checked={v.enabled} onChange={event => patch({ enabled: event.target.checked })}/>
    <Select label="语音模型" value={v.model} options={[{ value: 'authorized', label: '已授权转写模型（模拟）' }, { value: 'unavailable', label: '未授权语音模型（模拟）' }]}
      onValueChange={model => patch({ model: model as typeof v.model })}/>
    <Select label="转写语言" value={v.language} options={[{ value: 'zh-CN', label: '中文' }, { value: 'en', label: 'English' }]}
      onValueChange={language => patch({ language: language as typeof v.language })}/>
    <Select label="麦克风权限演练" value={v.permission} options={[{ value: 'ask', label: '尚未允许' }, { value: 'granted', label: '允许麦克风（模拟）' }, { value: 'denied', label: '拒绝麦克风（模拟）' }]}
      onValueChange={permission => patch({ permission: permission as typeof v.permission })}/>
    <Select label="转写连接演练" value={v.fixture} options={[{ value: 'ready', label: '转写可用' }, { value: 'network', label: '转写失败' }]}
      onValueChange={fixture => patch({ fixture: fixture as typeof v.fixture })}/>
    <Button actionId="voice.save" label="保存语音设置" emphasis="primary" onActivate={() => w.setState(s => ({ ...s, voice: { ...v }, voiceDraft: undefined }))}/>
    <p role="status">{saved.enabled ? '已启用' : '未启用'} · 已保存设置用于下一次录音；当前录音保留采用版本。真实麦克风需要系统权限；通过 IP 使用时需要 HTTPS。</p>
  </div>;
}
export function ScheduleSettings({ w, onReturn }: { w: Workspace; onReturn: () => void }) {
  const d = w.state.scheduleDraft;
  const targets = w.state.tasks.filter(t => !t.archived);
  const patch = (values: Partial<NonNullable<typeof d>>) => d && w.setState(s => ({ ...s, scheduleDraft: { ...d, ...values } }));
  const problem = d && (scheduleProblem(d) ?? (targets.find(t => t.id === d.taskId)?.agentId !== d.agentId ? '目标任务与助手不匹配，请重新选择目标任务。' : undefined));
  return <div className="na-library-editor">
    <p>定时要求进入指定助手的原任务，采用同一模型、权限和队列准入。只在原型页面打开时演练；刷新后所有定时项暂停，不补跑错过的时段。</p>
    <Button actionId="cron.create" label="添加定时任务" onActivate={() => w.setState(s => ({ ...s, scheduleDraft: s.scheduleDraft ?? newSchedule(w.task.id, w.task.agentId) }))}/>
    {d && <section aria-label="定时任务草稿">
      <Field label="定时名称"><TextField aria-label="定时名称" value={d.name} onValueChange={name => patch({ name })}/></Field>
      <Field label="定时要求"><TextArea aria-label="定时要求" value={d.prompt} minimumRows={3} onValueChange={prompt => patch({ prompt })}/></Field>
      <Select label="定时目标任务" value={d.taskId} options={targets.map(t => ({ value: t.id, label: `${t.title} · ${w.state.agents.find(a => a.id === t.agentId)?.name}` }))}
        onValueChange={id => patch({ taskId: String(id), agentId: targets.find(t => t.id === id)?.agentId ?? '' })}/>
      <p>执行助手：{w.state.agents.find(a => a.id === d.agentId)?.name} · 工作根：{targets.find(t => t.id === d.taskId)?.execution.root}</p>
      <Select label="定时方式" value={d.mode} options={[{ value: 'once', label: '指定时间（单次）' }, { value: 'interval', label: '固定间隔' }, { value: 'cron', label: 'Cron 表达式' }]}
        onValueChange={mode => patch({ mode: mode as typeof d.mode })}/>
      {d.mode === 'once' ? <TextField aria-label="单次时间" type="datetime-local" value={d.at} onValueChange={at => patch({ at })}/>
        : d.mode === 'interval' ? <TextField aria-label="间隔分钟" type="number" value={String(d.minutes)} onValueChange={v => patch({ minutes: Number(v) })}/>
          : <TextField aria-label="Cron 表达式" value={d.cron} onValueChange={cron => patch({ cron })}/>}
      <Field label="定时时区"><TextField aria-label="定时时区" value={d.timezone} onValueChange={timezone => patch({ timezone })}/></Field>
      <Checkbox label="保存后启用" checked={d.enabled} onChange={event => patch({ enabled: event.target.checked })}/>
      <p className="na-muted">五段 Cron：分 时 日 月 周；支持数字、*、范围、列表、步长；日与周均指定时按任一匹配。错过时段跳到下一次。</p>
      {problem && <p role="status">{problem}</p>}
      <Button actionId="cron.save" label="保存定时任务" emphasis="primary" availability={problem ? { kind: 'disabled', reason: problem } : undefined} onActivate={w.saveSchedule}/>
      <Button actionId="cron.cancel" label="放弃定时草稿" emphasis="quiet" onActivate={() => w.setState(s => ({ ...s, scheduleDraft: undefined }))}/>
    </section>}
    {w.state.schedules.map(item => <section key={item.id}>
      <h3>{item.name} · v{item.revision} · {item.removed ? '已删除（保留运行历史）' : item.enabled ? '已启用' : '已暂停'}</h3><p>{item.prompt}</p><p>{dueLabel(item.nextDue, item.timezone)}</p>
      {!item.removed && <div className="na-actions">
        <Button actionId={`cron.edit.${item.id}`} label="修改" onActivate={() => w.setState(s => ({ ...s, scheduleDraft: { ...item } }))}/>
        <Button actionId={`cron.toggle.${item.id}`} label={item.enabled ? '暂停定时任务' : '启用定时任务'} onActivate={() => w.toggleSchedule(item.id)}/>
        <Button actionId={`cron.run.${item.id}`} label="立即运行（本分钟去重）" onActivate={() => w.fireSchedule(item.id, true)}/>
        <Button actionId={`cron.open.${item.id}`} label="打开目标任务" emphasis="quiet" onActivate={() => { w.setState(s => ({ ...s, selectedId: item.taskId })); onReturn(); }}/>
        <Button actionId={`cron.remove.${item.id}`} label="删除" emphasis="quiet" onActivate={() => w.removeSchedule(item.id)}/>
      </div>}
      <details><summary>运行历史 · {item.runs.length}</summary>{item.runs.map(run => <article key={run.id} data-schedule-run={run.id}>
        <p>{run.time} · {run.status} · {run.detail}{run.version ? ` · 成果 v${run.version}` : ''}</p>
        <Button actionId={`cron.result.${run.id}`} label="回到这次运行" emphasis="quiet" onActivate={() => { w.setState(s => ({ ...s, selectedId: run.taskId })); onReturn(); }}/>
        {!item.removed && (run.status === 'failed' || run.status === 'unknown') && <Button actionId={`cron.retry.${run.id}`}
          label={run.turnId ? '在原任务恢复本次' : '修复后重试本次'} onActivate={() => {
            if (run.turnId) { w.setState(s => ({ ...s, selectedId: run.taskId })); onReturn(); } else w.fireSchedule(item.id, true, run.id);
          }}/>}
      </article>)}</details>
    </section>)}
    {w.notice && <p role="status">{w.notice}</p>}
  </div>;
}
