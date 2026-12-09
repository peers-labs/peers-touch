import { Avatar, Button, geometry, Icon, Markdown, MobileNavBar, ScrollArea } from '@peers-touch/ui';
import { ConversationList } from '../conversation-list/ConversationList';
import type { MobileAgentAction, MobileAgentModel, MobileAgentResource } from './mobile-agent.types';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';
import { MobileAgentReminders } from './MobileAgentReminders';

export const resourceSource = (resource: MobileAgentResource, actorId: string) =>
  resource.ownerId === actorId ? '我的资料' : '已获授权的共享资料';

export function MobileAgentPages({ model, dispatch }: {
  model: MobileAgentModel; dispatch: (action: MobileAgentAction) => void;
}) {
  const agent = model.agents.find(item => item.id === model.agentId && mobileAgentVisible(item, model.actor.id));
  const topic = model.topics.find(item => item.id === model.topicId && item.agentId === agent?.id);
  const title = model.page === 'topics' ? '话题与历史' : model.page === 'files' ? '本话题文件'
    : model.page === 'reminders' ? '我的提醒' : model.page === 'outcomes' ? '我的成果' : '助手资料';
  const readable = model.resources.filter(item => item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id));
  const previewResource = (id: string) => dispatch({ type: 'overlay', value: { kind: 'resource', resourceId: id } });
  let content;
  if (model.page === 'profile') {
    const profile = model.agents.find(item => item.id === model.profileAgentId && mobileAgentVisible(item, model.actor.id));
    content = profile ? <>
      <div className="ptc-mobile-agent-profile-identity"><Avatar name={profile.name} fallback={profile.initial} size={56} radius={16} />
        <div><strong>{profile.name}</strong><p>{profile.systemOwned ? '产品内置 · 当前账号'
          : `${profile.ownerId === model.actor.id ? '我的助手' : '共享助手'} · v${profile.version}`}</p></div></div>
      <p>{profile.description}</p>
      <section className="ptc-mobile-agent-profile-defaults"><h2>{profile.systemOwned ? '我的表达偏好' : '工作指令'}</h2>
        <Markdown content={profile.systemOwned ? model.personalPreferences : profile.instructions} /></section>
      <section className="ptc-mobile-agent-profile-defaults"><h2>长期绑定资料</h2>
        {profile.bindings.length ? profile.bindings.map(id => {
          const resource = readable.find(item => item.id === id);
          return resource ? <Button key={id} actionId={`agent.binding.${id}`} emphasis="quiet" fullWidth contentAlign="start"
            trailing={<Icon iconId="chevron-right" />} onActivate={() => previewResource(id)}>
            <span className="ptc-mobile-agent-record-copy"><strong>{resource.label}</strong><span>{resourceSource(resource, model.actor.id)}</span></span>
          </Button> : <p key={id}>有一份绑定资料已不可访问。</p>;
        }) : <p className="ptc-mobile-agent-secondary">尚未绑定资料。对话中的附件只用于相应请求。</p>}</section>
      <p className="ptc-mobile-agent-secondary">完整指令、能力配置和工具工作区可在 Desktop 管理。执行位置在对应任务中查看。</p>
      {profile.systemOwned && <p className="ptc-mobile-agent-secondary">核心身份由产品维护；个人偏好不扩大当前账号权限。</p>}
      <Button actionId="agent.profile.ask" label="让小派调整" emphasis="primary"
        availability={profile.ownerId !== model.actor.id ? { kind: 'disabled', reason: '只有助手所有者能调整配置。你可以用它开始自己的 Task。' } : undefined}
        onActivate={() => dispatch({ type: 'prepare-management', purpose: 'adjust', target: profile.id })} />
    </> : <p>这个助手已不可访问。</p>;
  } else if (model.page === 'topics') {
    const topics = model.topics.filter(item => item.agentId === agent?.id && item.archived === model.showArchived);
    content = <>
      <p className="ptc-mobile-agent-secondary">{agent?.name} 的话题。选择话题后继续该项工作。</p>
      <div className="ptc-mobile-agent-inline-actions">
        <Button actionId="agent.topic.new" label="新话题" onActivate={() => dispatch({ type: 'new-topic' })} />
        <Button actionId="agent.topic.archived" label={model.showArchived ? '查看进行中的话题' : '查看已归档'}
          onActivate={() => dispatch({ type: 'toggle-archived' })} />
      </div>
      <ConversationList items={topics} itemKey={item => item.id} label="话题与历史" row={item => ({
        actionId: `agent.topic.select.${item.id}`, title: item.title, preview: agent?.name, time: item.time,
        avatar: <Avatar name={agent?.name} fallback={agent?.initial} {...geometry.avatar.catalog} />,
        metadata: item.id === model.topicId ? <Icon iconId="check" size={14} /> : undefined,
        onOpen: () => dispatch({ type: 'open-topic', id: item.id }),
      })} empty={<p>{model.showArchived ? '没有已归档话题。' : '还没有话题。'}</p>} />
    </>;
  } else if (model.page === 'files') {
    const materials = topic?.turns.flatMap(turn => (turn.attachments ?? []).map(file => ({ turn, file }))) ?? [];
    const outcomes = topic?.turns.flatMap(turn => turn.artifacts.filter(file =>
      file.version === Math.max(...turn.artifacts.filter(item => item.id === file.id).map(item => item.version)))) ?? [];
    content = <>
      <p className="ptc-mobile-agent-secondary">{topic?.title}</p>
      <section className="ptc-mobile-agent-profile-defaults"><h2>已提交材料</h2>
        {materials.length ? materials.map(({ turn, file }) => <div key={`${turn.id}-${file.id}`} className="ptc-mobile-agent-material-row">
          <Icon iconId="file-text" /><span className="ptc-mobile-agent-record-copy"><strong>{file.name}</strong>
            <span>用于「{turn.request}」</span></span>
          <Button actionId={`agent.files.material.${file.id}`} label="查看" emphasis="quiet"
            onActivate={() => dispatch({ type: 'overlay', value: {
              kind: 'submitted-material', topicId: topic!.id, turnId: turn.id, fileId: file.id,
            } })} />
        </div>) : <p className="ptc-mobile-agent-secondary">发送请求后，所用材料会留在这里。</p>}</section>
      <section className="ptc-mobile-agent-profile-defaults"><h2>成果</h2>
        {outcomes.length ? outcomes.map(file => <Button key={file.id} actionId={`agent.files.artifact.${file.id}`} emphasis="quiet"
          fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
          onActivate={() => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: file.id, version: file.version } })}>
          <Icon iconId="file-text" /><span className="ptc-mobile-agent-record-copy"><strong>{file.name}</strong><span>第 {file.version} 版</span></span>
        </Button>) : <p className="ptc-mobile-agent-secondary">成果生成后显示在这里，也保留在对应回答中。</p>}</section>
    </>;
  } else if (model.page === 'outcomes') {
    const entries = [
      ...model.topics.filter(item => mobileAgentTopicVisible(item, model))
        .flatMap(item => item.turns.flatMap(turn => turn.artifacts.map(artifact =>
          ({ topicTitle: item.title, artifact, topicId: item.id, turnId: turn.id })))),
      ...model.retainedArtifacts.filter(item => item.ownerId === model.actor.id).map(item =>
        ({ ...item, topicId: undefined, turnId: undefined })),
    ];
    // Branch history references the same artifacts; it must not manufacture extra files.
    const byArtifact = new Map<string, (typeof entries)[number]>();
    for (const entry of entries) {
      const previous = byArtifact.get(entry.artifact.id);
      if (!previous || entry.artifact.version > previous.artifact.version) byArtifact.set(entry.artifact.id, entry);
    }
    const latest = [...byArtifact.values()];
    content = <>
      <p className="ptc-mobile-agent-secondary">当前账号的成果。删除话题或助手后仍可在这里打开。</p>
      {latest.length ? latest.map(({ artifact, topicTitle, topicId, turnId }) => <div key={artifact.id}>
        <Button actionId={`agent.outcome.${artifact.id}`}
        emphasis="quiet" fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
        onActivate={() => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version: artifact.version } })}>
        <span className="ptc-mobile-agent-record-copy"><strong>{artifact.name}</strong><span>{topicTitle} · 第 {artifact.version} 版</span></span>
      </Button>
        {topicId && <Button actionId={`agent.outcome.origin.${artifact.id}`} label="回到原任务" emphasis="quiet"
          onActivate={() => dispatch({ type: 'open-topic', id: topicId, turnId })} />}
      </div>) : <p>还没有成果。</p>}
    </>;
  } else {
    content = <MobileAgentReminders model={model} dispatch={dispatch} />;
  }
  return <>
    <MobileNavBar title={title} onBack={() => dispatch({ type: 'back' })} backLabel="返回来源页" />
    <ScrollArea className="ptc-mobile-agent-profile" scrollbarVisibility="activity" aria-label={title}>{content}</ScrollArea>
  </>;
}
