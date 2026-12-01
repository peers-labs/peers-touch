import { useRef, useState } from 'react';
import { Button, DownloadButton, Field, TextArea } from '@peers-touch/ui';
import { createAgent, type AgentConfig } from './capabilities';
import type { Workspace } from './useWorkspace';
import { prototypeId } from './identity';

// A personal role package carries instructions. Installation and model
// credentials remain with their owners; imported bindings are deliberately empty.
export function agentPackage(agent: AgentConfig): string {
  return JSON.stringify({ format: 'peers-personal-agent', version: 1, profile: {
    name: agent.name, purpose: agent.purpose, soul: agent.soul, instructions: agent.instructions,
    kind: agent.kind, mode: agent.mode, maxSteps: agent.maxSteps, memoryEnabled: agent.memoryEnabled,
  } }, null, 2);
}
export function parseAgentPackage(text: string): { agent?: AgentConfig; problem?: string } {
  try {
    const data: unknown = JSON.parse(text);
    if (!data || typeof data !== 'object' || !('format' in data) || data.format !== 'peers-personal-agent'
      || !('version' in data) || data.version !== 1 || !('profile' in data) || !data.profile || typeof data.profile !== 'object')
      return { problem: '需要 peers-personal-agent 格式、version 1 和 profile 对象。' };
    const profile = data.profile as Record<string, unknown>;
    if (!('name' in profile) || typeof profile.name !== 'string' || !profile.name.trim()) return { problem: '导入的助手需要有效名称。' };
    const agent = createAgent('general', prototypeId());
    agent.name = profile.name.trim();
    for (const key of ['purpose', 'soul', 'instructions'] as const) {
      if (key in profile) {
        const value = profile[key];
        if (typeof value !== 'string') return { problem: `${key} 需要文本内容。` };
        agent[key] = value;
      }
    }
    if ('kind' in profile) {
      if (!['general', 'writing', 'code'].includes(String(profile.kind))) return { problem: '工作方式需为 general、writing 或 code。' };
      agent.kind = profile.kind as AgentConfig['kind'];
    }
    if ('mode' in profile) {
      if (profile.mode !== 'plan' && profile.mode !== 'execute') return { problem: '工作模式需为 plan 或 execute。' };
      agent.mode = profile.mode;
    }
    if ('maxSteps' in profile) {
      if (typeof profile.maxSteps !== 'number' || !Number.isInteger(profile.maxSteps) || profile.maxSteps < 1 || profile.maxSteps > 100)
        return { problem: '步骤预算需为 1–100 的整数。' };
      agent.maxSteps = profile.maxSteps;
    }
    if ('memoryEnabled' in profile && typeof profile.memoryEnabled === 'boolean') agent.memoryEnabled = profile.memoryEnabled;
    return { agent };
  } catch { return { problem: 'JSON 无法解析，原文仍保留。请检查逗号、引号和括号。' }; }
}

export function AgentPortability({ w, onEdit }: { w: Workspace; onEdit: (agent: AgentConfig) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return <section>
    <div className="na-actions"><Button actionId="agent.import" label="导入个人助手" emphasis="quiet" onActivate={() => setOpen(!open)}/>
      {w.agent && <DownloadButton label="导出当前助手" filename={`${w.agent.name}.agent.json`}
        source={`data:application/json;charset=utf-8,${encodeURIComponent(agentPackage(w.agent))}`}/>}</div>
    {open && <div className="na-library-editor"><p className="na-muted">导入身份与工作规则。先核对草稿，再保存；知识、能力和设备权限在本账户重新绑定。</p>
      <Button actionId="agent.import-file" label="选择 JSON 文件" emphasis="quiet" onActivate={() => input.current?.click()}/>
      <input type="file" ref={input} hidden accept=".json,application/json" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 200000) { setProblem('文件超过 200 KB。请选择个人助手配置文件。'); return; }
        setText(await file.text()); setProblem('');
      }}/>
      <Field label="助手包 JSON"><TextArea aria-label="助手包 JSON" value={text} minimumRows={6}
        onValueChange={text => { setText(text); setProblem(''); }}/></Field>
      {problem && <p role="status">{problem}</p>}
      <Button actionId="agent.import-review" label="读取为配置草稿" emphasis="primary" onActivate={() => {
        if (w.state.agentDraft) { setProblem('已有 Profile 草稿，请先保存或放弃。导入文字保留。'); return; }
        const parsed = parseAgentPackage(text);
        if (!parsed.agent) { setProblem(parsed.problem ?? '无法读取助手配置。'); return; }
        onEdit(parsed.agent); setOpen(false); w.notify('已创建个人配置草稿，请核对规则并重新选择自己的绑定。');
      }}/></div>}
  </section>;
}
