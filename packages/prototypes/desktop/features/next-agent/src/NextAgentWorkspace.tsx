import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Moon, Search, Sun, X } from 'lucide-react';
import { Button, Dialog, Drawer, Field, TextArea, TextField, UIProvider, northStarVariables } from '@peers-touch/ui';
import { AgentRoster } from '../../../../shared/ui-system/agent/AgentRoster';
import { TopicRail } from '../../../../shared/ui-system/agent/TopicRail';
import { deriveLayout, useContainerWidth } from '../../../../shared/ui-system/agent/hooks';
import type { AgentRecord, TopicRecord } from '../../../../shared/ui-system/agent/types';
import '../../../../shared/ui-system/agent/agent.css';
import { createAgent, type AgentConfig } from './capabilities';
import type { Workspace } from './useWorkspace';
import { Conversation } from './Conversation';
import { Composer } from './Composer';
import { ObjectView } from './ObjectView';
import { AgentProfileView } from './AgentProfileView';
import { SessionControls } from './SessionControls';
import { AgentPortability } from './AgentPortability';
import { parseSkill, skillConfig } from './skills';
import type { CapabilitySection } from './CapabilitySettings';
import './workspace.css';

export function NextAgentWorkspace({ w, onOpenSettings, profileRequest }: {
  w: Workspace; onOpenSettings: (section: CapabilitySection) => void; profileRequest: number;
}) {
  const [dark, setDark] = useState(false);
  const [agentRailOpen, setAgentRailOpen] = useState(true);
  const [topicRailOpen, setTopicRailOpen] = useState(true);
  const [drawer, setDrawer] = useState<'agents' | 'tasks' | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [parametersRequest, setParametersRequest] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [taskSettingsOpen, setTaskSettingsOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [tagsDraft, setTagsDraft] = useState('');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [matchIndex, setMatchIndex] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const { ref: root, width } = useContainerWidth<HTMLElement>();
  const layout = deriveLayout(width, agentRailOpen, topicRailOpen);
  const inspecting = w.task.objectOpen && width >= 560;
  const agents: AgentRecord[] = w.state.agents.map(a => ({
    id: a.id, name: a.name, description: a.purpose, avatarMode: 'initial', avatarValue: a.name[0] ?? '?',
    status: a.enabled ? 'active' : 'disabled', defaultModel: '', systemOwned: true,
    topicCount: w.state.tasks.filter(t => t.agentId === a.id && t.phase !== 'empty' && !t.archived).length,
  }));
  const selectedAgent = agents.find(a => a.id === w.task.agentId) ?? agents[0];
  const topics: TopicRecord[] = w.state.tasks.filter(t => t.agentId === selectedAgent.id && t.phase !== 'empty' && !t.archived).map(t => ({
    id: t.id, agentId: t.agentId, title: t.title, pinned: t.pinned, messageCount: t.messages.length, draft: t.draft,
    updatedAt: t.updatedAt ?? t.turns[t.turns.length - 1]?.startedAt ?? '2026-11-15T00:00:00Z',
  }));
  const openProfile = (agent: AgentConfig | undefined = w.agent) => {
    if (!agent) return;
    if (w.state.agentDraft && w.state.agentDraft.id !== agent.id) w.notify('已有未保存的配置草稿，先继续保存或放弃。');
    else w.setState(s => ({ ...s, agentDraft: s.agentDraft ?? structuredClone(agent) }));
    setProfileOpen(true); setDrawer(null);
  };
  useEffect(() => { if (profileRequest) openProfile(); }, [profileRequest]);
  const selectAgent = (id: string) => {
    w.selectAgent(id); setProfileOpen(false); setDrawer(null); setSearching(false); setQuery('');
  };
  const newTask = () => { w.startNew(w.task.kind, w.task.agentId); setDrawer(null); setSearching(false); setQuery(''); };
  const roster = (embedded = false) => <AgentRoster agents={agents} selectedAgentId={selectedAgent.id}
    collapsed={!embedded && (inspecting || layout.agentRail === 'collapsed')} embedded={embedded}
    onToggle={() => { setAgentRailOpen(!agentRailOpen); if (layout.narrow && !agentRailOpen) setTopicRailOpen(false); }}
    onSelectAgent={selectAgent} onOpenProfile={id => openProfile(w.state.agents.find(a => a.id === id))}
    onCreateAgent={() => {
      if (w.state.agentDraft && w.state.agents.some(a => a.id === w.state.agentDraft?.id)) {
        w.notify('先保存或放弃已有的 Agent 配置草稿。'); setProfileOpen(true); return;
      }
      w.setState(s => ({ ...s, agentDraft: s.agentDraft ?? createAgent() })); setCreateOpen(true);
    }} onDeleteAgent={() => undefined}/>;
  const history = (embedded = false) => <TopicRail agent={selectedAgent} topics={topics}
    selectedTopicId={w.task.phase === 'empty' ? null : w.task.id}
    collapsed={!embedded && (inspecting || layout.topicRail === 'collapsed')} fullWidth={embedded}
    onToggle={() => { setTopicRailOpen(!topicRailOpen); if (layout.narrow && !topicRailOpen) setAgentRailOpen(false); }}
    onSelect={id => { w.selectTask(id); setDrawer(null); setSearching(false); setQuery(''); }}
    onNewTopic={newTask} onOpenProfile={() => openProfile()}
    onRename={(id, title) => w.update(id, t => ({ ...t, title }))}
    onPin={(id, pinned) => w.update(id, t => ({ ...t, pinned }))}
    onDelete={ids => {
      w.setState(s => ({ ...s, tasks: s.tasks.map(t => ids.includes(t.id) ? { ...t, archived: true, queuePaused: true } : t) }));
      w.notify('任务已归档，内容保留，可在更多 → 会话中恢复。');
    }}/>;
  const matches = w.task.messages.filter(m => query.trim() && m.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const match = matches[matchIndex % Math.max(1, matches.length)];
  useEffect(() => {
    if (match) root.current?.querySelector(`[data-message-id="${match.id}"]`)?.scrollIntoView({ block: 'center' });
  }, [match?.id, query]);
  const closeSearch = () => { setSearching(false); setQuery(''); requestAnimationFrame(() => searchButton.current?.focus()); };
  const inspect = (kind: Parameters<Workspace['openObject']>[0]) => { w.openObject(kind); setToolsOpen(false); };
  const scenario = (name: string) => { w.scenario(name); setReviewOpen(false); };
  const draft = w.state.agentDraft;
  return <UIProvider theme={dark ? 'dark' : 'light'} style={northStarVariables(dark ? 'dark' : 'light', { material: 'flat' }) as CSSProperties} className="na-theme">
    <section ref={root} className="na-app" data-phase={w.task.phase} aria-label="下一版 Agent 交互原型">
      <div className="na-body pa-shell">
        {!layout.ultraNarrow && roster()}
        {!layout.ultraNarrow && !profileOpen && history()}
        <div className="na-surface">
          <div className="na-library-stage" hidden={!profileOpen}>
            <AgentProfileView w={w} onOpenSettings={onOpenSettings} onReturn={() => setProfileOpen(false)}/>
          </div>
          <div className="na-task-surface" data-object={w.task.objectOpen} hidden={profileOpen}>
            <main className="na-conversation">
              <header className="na-conv-head">
                {layout.ultraNarrow && <Button actionId="tasks.toggle" aria-label="查看任务列表" title="任务列表"
                  leading={<ArrowLeft size={16}/>} emphasis="quiet" density="compact" onActivate={() => setDrawer('tasks')}/>}
                {searching ? <div className="na-conversation-search">
                  <TextField aria-label="搜索当前任务" appearance="search" placeholder="搜索当前任务" autoFocus value={query}
                    onValueChange={value => { setQuery(value); setMatchIndex(0); }}
                    onKeyDown={event => { if (event.key === 'Escape') closeSearch(); }}/>
                  <span className="na-muted">{matches.length ? `${matchIndex % matches.length + 1}/${matches.length}` : '0'}</span>
                  <Button actionId="conversation.search-prev" aria-label="上一处匹配" leading={<ChevronUp size={15}/>} emphasis="quiet"
                    onActivate={() => setMatchIndex((matchIndex + matches.length - 1) % Math.max(1, matches.length))}/>
                  <Button actionId="conversation.search-next" aria-label="下一处匹配" leading={<ChevronDown size={15}/>} emphasis="quiet"
                    onActivate={() => setMatchIndex(matchIndex + 1)}/>
                  <Button actionId="conversation.search-close" aria-label="关闭内容搜索" leading={<X size={15}/>} emphasis="quiet" onActivate={closeSearch}/>
                </div> : <>
                  <div className="na-title"><strong>{w.task.phase === 'empty' ? '新任务' : w.task.title}</strong></div>
                  {layout.ultraNarrow && <Button actionId="agents.switch" label="切换 Agent" emphasis="quiet" density="compact" onActivate={() => setDrawer('agents')}/>}
                  <Button ref={searchButton} actionId="conversation.search" aria-label="搜索任务内容" title="搜索任务内容"
                    leading={<Search size={16}/>} emphasis="quiet" density="compact" onActivate={() => setSearching(true)}/>
                </>}
              </header>
              <Conversation w={w} onManage={() => openProfile()}/>
              <Composer w={w} inputRef={input} onOpenTaskTools={() => setToolsOpen(true)} parametersRequest={parametersRequest}/>
              <p className="na-prototype-note">交互原型 · 回复、工具和检查均为模拟</p>
            </main>
            {w.task.objectOpen && <ObjectView w={w} onQuote={() => {
              if (width < 850) w.patch({ objectOpen: false });
              requestAnimationFrame(() => input.current?.focus());
            }}/>}
          </div>
        </div>
      </div>
      {w.notice && <div className="na-toast" role="status">{w.notice}</div>}
      <Drawer open={drawer === 'agents'} title="Agent" side="left" width={300} closeLabel="返回任务" onDismiss={() => setDrawer(null)}>{roster(true)}</Drawer>
      <Drawer open={drawer === 'tasks'} title="任务列表" side="left" width={width || 320} closeLabel="返回任务" onDismiss={() => setDrawer(null)}>{history(true)}</Drawer>
      <Dialog open={createOpen} title="创建 Agent" closeLabel="返回，保留草稿" onDismiss={() => setCreateOpen(false)}
        footer={<Button actionId="agent.create.confirm" label="创建 Agent" emphasis="primary"
          availability={!draft?.name.trim() ? { kind: 'disabled', reason: '给 Agent 起一个名字。' } : undefined}
          onActivate={() => {
            if (draft && w.saveAgent(draft)) { w.startNew(draft.kind, draft.id); setCreateOpen(false); setProfileOpen(false); setDrawer(null); }
          }}/>}>
        <Field label="名称"><TextField aria-label="Agent 名称" autoFocus value={draft?.name ?? ''}
          onValueChange={name => w.setState(s => ({ ...s, agentDraft: s.agentDraft ? { ...s.agentDraft, name } : undefined }))}/></Field>
        <Field label="描述"><TextArea aria-label="Agent 描述" placeholder="它擅长什么，希望它怎样帮你？" minimumRows={3} value={draft?.purpose ?? ''}
          onValueChange={purpose => w.setState(s => ({ ...s, agentDraft: s.agentDraft ? { ...s.agentDraft, purpose } : undefined }))}/></Field>
        <p className="na-muted">创建后就可以开始任务。长期工作要求和能力绑定可在 Agent Profile 中补充。</p>
      </Dialog>
      <Dialog open={toolsOpen} title="任务工具" closeLabel="返回任务" onDismiss={() => setToolsOpen(false)}>
        <div className="na-task-tools">
          <Button actionId="context.open" label="资料与要求" emphasis="quiet" onActivate={() => inspect('context')}/>
          <Button actionId="todo.open" label="任务进展" emphasis="quiet" onActivate={() => inspect('collaboration')}/>
          <Button actionId="tools.open" label="工具调用" emphasis="quiet" onActivate={() => inspect('tools')}/>
          <Button actionId="execution.open" label="工作空间与权限" emphasis="quiet" onActivate={() => inspect('execution')}/>
          <Button actionId="goal.open" label="持续目标" emphasis="quiet" onActivate={() => inspect('goal')}/>
          <Button actionId="model.topic-parameters" label="模型参数" emphasis="quiet"
            onActivate={() => { setParametersRequest(parametersRequest + 1); setToolsOpen(false); }}/>
          <SessionControls w={w}/>
          <details className="na-profile-advanced"><summary>已归档任务</summary>
            {w.state.tasks.filter(t => t.agentId === w.task.agentId && t.archived).map(t =>
              <Button key={t.id} actionId={`task.archived.${t.id}`} label={t.title} emphasis="quiet"
                onActivate={() => { w.selectTask(t.id); setToolsOpen(false); }}/>)}
            {!w.state.tasks.some(t => t.agentId === w.task.agentId && t.archived) && <p className="na-muted">暂无归档任务。</p>}
          </details>
          <Button actionId="task.settings" label="名称与标签" emphasis="quiet" onActivate={() => {
            setTitleDraft(w.task.title); setTagsDraft(w.task.tags.join('，')); setTaskSettingsOpen(true); setToolsOpen(false);
          }}/>
          <Button actionId="profile.open" label="Agent Profile" emphasis="quiet" onActivate={() => { openProfile(); setToolsOpen(false); }}/>
          <details className="na-profile-advanced"><summary>使用技能</summary>
            {w.state.extensions.filter(e => e.kind === 'Skill' && e.enabled && w.agent?.extensionIds.includes(e.id)).map(e =>
              <Button key={e.id} actionId={`skill.insert.${e.id}`} label={e.name} emphasis="quiet" onActivate={() => {
                w.patch({ draft: `/skill ${parseSkill(skillConfig(e).document).name} ${w.task.draft}` }); setToolsOpen(false); input.current?.focus();
              }}/>)}
            <p className="na-muted">可在输入框中用 /skill 调用已绑定的技能。</p>
          </details>
          <details className="na-profile-advanced"><summary>导入与导出 Agent</summary>
            <AgentPortability w={w} onEdit={agent => {
              w.setState(s => ({ ...s, agentDraft: agent })); setProfileOpen(true); setToolsOpen(false);
            }}/>
          </details>
          <details className="na-profile-advanced"><summary>原型检查</summary>
            <Button actionId="review.open" label="模拟场景" emphasis="quiet" onActivate={() => { setToolsOpen(false); setReviewOpen(true); }}/>
          </details>
        </div>
      </Dialog>
      <Dialog open={taskSettingsOpen} title="任务名称与标签" closeLabel="保留原设置并返回" onDismiss={() => setTaskSettingsOpen(false)}
        footer={<Button actionId="task.settings-save" label="保存" emphasis="primary"
          availability={!titleDraft.trim() ? { kind: 'disabled', reason: '填写任务名称。' } : undefined}
          onActivate={() => { w.patch({ title: titleDraft.trim(), tags: [...new Set(tagsDraft.split(/[，,]/).map(t => t.trim()).filter(Boolean))] });
            setTaskSettingsOpen(false); }}/>}>
        <Field label="任务名称"><TextField aria-label="任务名称" value={titleDraft} onValueChange={setTitleDraft}/></Field>
        <Field label="自定义标签"><TextField aria-label="自定义标签" value={tagsDraft} onValueChange={setTagsDraft}/></Field>
      </Dialog>
      <Dialog open={reviewOpen} title="原型评审场景" description="这些场景只改变模拟状态，真实内核尚未接线。"
        closeLabel="返回原型" onDismiss={() => setReviewOpen(false)} width={560}>
        <div className="na-scenarios">
          <div className="na-actions">{[
            ['empty', '首次使用'], ['writing', '已有建议稿'], ['code', '代码修复问答'], ['long', '保持执行中'],
            ['finish', '继续模拟执行'], ['fail', '检查未通过'], ['rate-limit', '模型限流'], ['network', '模型断流'],
            ['authentication', '授权失效'], ['context', '上下文过大'], ['tool', '工具失败'],
            ['control', '切换中途调整'], ['applied', '调整已采用'], ['rejected', '调整被拒绝'], ['stale', '调整已过时'],
            ['offline', '订阅中断'], ['device', '电脑离线'], ['station', '服务重启'], ['executed', '核对：已执行'],
            ['not-executed', '核对：未执行'], ['availability', '切换助手连接'],
          ].map(([name, label]) => <Button key={name} actionId={`demo.${name}`} label={label} onActivate={() => scenario(name)}/>)}</div>
          <Button actionId="demo.theme" label={dark ? '浅色' : '深色'} emphasis="quiet" leading={dark ? <Sun size={16}/> : <Moon size={16}/>}
            onActivate={() => { setDark(!dark); setReviewOpen(false); }}/>
        </div>
      </Dialog>
    </section>
  </UIProvider>;
}
