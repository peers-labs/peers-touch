import { Button, DownloadButton, Field, Select, TextField } from '@peers-touch/ui';
import { TerminalSurface } from '@peers-touch/ui-composite';
import { locationLabels } from './authority';
import { PermissionCard } from './PermissionCard';
import { terminalSession, terminalSignal } from './runtimeObjects';
import { prototypeId } from './identity';
import type { Workspace } from './useWorkspace';

export function TerminalWorkbench({ w }: { w: Workspace }) {
  const t = w.task, session = terminalSession(t);
  const update = (values: Partial<NonNullable<typeof session>>) => session && w.patch({
    terminals: t.terminals.map(s => s.id === session.id ? { ...s, ...values } : s) });
  const unavailable = !session || session.status !== 'running' || session.attachment !== 'writer' || session.commands.some(c => c.status !== 'exited')
    ? { kind: 'disabled' as const, reason: !session ? '先打开工作根中的交互 shell。' : session.status === 'unknown' ? '会话结果未知，先重连核对。'
      : session.attachment !== 'writer' ? '当前是只读查看，先连接可写会话。' : session.status !== 'running' ? 'shell 已退出，打开新会话。' : '当前命令仍在运行，先停止或等待结果。' } : undefined;
  const submit = () => { if (!unavailable && session?.input.trim()) w.runtime({ kind: 'terminal-command', sessionId: session.id, text: session.input.trim() }); };
  return <div className="na-context">
    <h2>终端</h2><p className="na-muted">打开即在本任务工作根启动交互 shell，在终端里输入命令。此处演练会话与回执，未运行真实进程。</p>
    {t.pendingPermission?.continuation === 'terminal' && <PermissionCard w={w}/>}
    <div className="na-actions">{!!t.terminals.length && <Select label="终端会话" value={t.selectedTerminalId ?? ''} options={t.terminals.map((s, i) => ({
      value: s.id, label: `终端 ${i + 1} · ${locationLabels[s.location]} · ${s.status}` }))} onValueChange={id => w.patch({ selectedTerminalId: String(id) })}/>}
      <Button actionId="terminal.new" label="新终端" emphasis="quiet" onActivate={() => w.runtime({ kind: 'terminal-open' })}/>
    </div>
    {session && <>
      <p>Session {session.id} · {locationLabels[session.location]} · 连接代 {session.generation} · {session.attachment}</p>
      <TerminalSurface command="交互 shell（模拟）" cwd={session.cwd} status={session.status}
        exitCode={session.status === 'exited' ? 0 : undefined} lines={session.lines} maxHeight={320}
        runningLabel="shell 运行中" exitedLabel="shell 已退出" killedLabel="shell 已结束" unknownLabel="会话结果未知"/>
      <Field label="终端输入"><TextField aria-label="终端输入" placeholder="pwd / cd / pnpm test / pnpm dev / exit" value={session.input}
        onValueChange={input => update({ input })} onEnter={submit}/></Field>
      <div className="na-actions"><Button actionId="terminal.send" label="输入命令" emphasis="primary" availability={unavailable ?? (!session.input.trim() ? { kind: 'disabled', reason: '输入命令。' } : undefined)} onActivate={submit}/>
        <Button actionId="terminal.signal" label="Ctrl+C 停止当前命令" emphasis="quiet"
          availability={session.status !== 'running' || session.attachment !== 'writer' || !session.commands.some(c => c.status === 'running')
            ? { kind: 'disabled', reason: session.attachment !== 'writer' ? '只读查看不能发送控制信号，先连接可写会话。' : '没有已确认运行中的命令。未知结果先核对。' } : undefined}
          onActivate={() => w.update(t.id, current => terminalSignal(current, session.id))}/>
        <Button actionId="terminal.viewer" label={session.attachment === 'viewer' ? '连接可写会话' : '只读查看'} emphasis="quiet"
          onActivate={() => update({ attachment: session.attachment === 'viewer' ? 'writer' : 'viewer', generation: session.generation + 1 })}/>
        <Button actionId="terminal.detach" label="断开查看，保留会话" emphasis="quiet" onActivate={() => update({ attachment: 'detached', generation: session.generation + 1 })}/>
        <Button actionId="terminal.attach" label="重新连接查看" emphasis="quiet"
          onActivate={() => update({ attachment: 'viewer', generation: session.generation + 1 })}/>
      </div>
      {session.commands.map(c => <section key={c.id} className="na-library-editor" data-terminal-command={c.id}>
        <strong>{c.text} · {c.status}{c.exitCode !== undefined ? ` · 退出码 ${c.exitCode}` : ''}</strong><small>cwd {c.cwd} · {c.id}</small><pre>{c.output}</pre>
        {c.serviceUrl && c.status === 'running' && <Button actionId={`terminal.service.${c.id}`} label={`在浏览器打开 ${c.serviceUrl}`} emphasis="secondary"
          onActivate={() => { w.patch({ openObject: 'browser', objectOpen: true }); w.runtime({ kind: 'browser-open', url: c.serviceUrl! }); }}/>}
        <Button actionId={`terminal.adopt.${c.id}`} label="将这次输出加入下一轮资料" emphasis="quiet"
          availability={c.status !== 'exited' ? { kind: 'disabled', reason: '命令还未结束或结果未知，不能作为完成结果。' } : undefined}
          onActivate={() => w.patch({ sources: [...t.sources.filter(s => s.id !== `terminal:${c.id}`), {
            id: `terminal:${c.id}`, name: `终端输出 · ${c.text}`, text: `cwd ${c.cwd}\n退出码 ${c.exitCode}\n${c.output}`, origin: session.id, readStatus: 'ready' }] })}/>
      </section>)}
      <DownloadButton label="导出会话与命令记录" filename={`${session.id}.terminal.json`}
        source={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({ simulation: true, session }, null, 2))}`}/>
      <details><summary>连接故障演练</summary>
        <Button actionId="terminal.disconnect" label="模拟断连：结果未知" emphasis="quiet" onActivate={() => update({ status: 'unknown', attachment: 'detached',
          commands: session.commands.map(c => c.status === 'running' ? { ...c, status: 'unknown' } : c) })}/>
        {session.status === 'unknown' && <><p>草稿与历史输出保留。重新连接只读取原 session，不重跑命令；状态须由执行位置回读。</p>
          <Button actionId="terminal.reconnect-running" label="核对：原会话仍在运行（模拟）" onActivate={() => update({ status: 'running', attachment: 'viewer', generation: session.generation + 1,
            commands: session.commands.map(c => c.status === 'unknown' ? { ...c, status: 'running' } : c) })}/>
          <Button actionId="terminal.reconnect-missing" label="核对：会话已不存在（模拟）" emphasis="quiet" onActivate={() => update({ status: 'killed', attachment: 'viewer',
            lines: [...session.lines, { id: prototypeId(), stream: 'system', text: '原 session 不存在；历史命令结果仍未知，不重跑。' }] })}/>
        </>}
      </details>
    </>}
    {t.runtimeProblem && <p role="status">{t.runtimeProblem}</p>}
  </div>;
}
