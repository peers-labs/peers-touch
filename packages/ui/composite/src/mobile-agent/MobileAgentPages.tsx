import { Avatar, Button, geometry, Icon, Markdown, MobileNavBar, ScrollArea } from '@peers-touch/ui';
import { ConversationList } from '../conversation-list/ConversationList';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentModel, MobileAgentResource } from './mobile-agent.types';
import { mobileAgentVisible, mobileAgentTopicVisible } from './mobile-agent-access';
import { MobileAgentReminders } from './MobileAgentReminders';

export const resourceSource = (resource: MobileAgentResource, actorId: string, t: CompositeTranslate) =>
  resource.ownerId === actorId ? t('mobile.agent.ui.pages.resourceOwn') : t('mobile.agent.ui.pages.resourceShared');

export function MobileAgentPages({ model, dispatch, t }: {
  model: MobileAgentModel; dispatch: (action: MobileAgentAction) => void; t: CompositeTranslate;
}) {
  const agent = model.agents.find(item => item.id === model.agentId && mobileAgentVisible(item, model.actor.id));
  const topic = model.topics.find(item => item.id === model.topicId && item.agentId === agent?.id);
  const title = model.page === 'topics' ? t('mobile.agent.ui.common.topicsAndHistory')
    : model.page === 'files' ? t('mobile.agent.ui.common.topicFiles')
      : model.page === 'reminders' ? t('mobile.agent.ui.common.myReminders')
        : model.page === 'outcomes' ? t('mobile.agent.ui.common.myOutcomes') : t('mobile.agent.ui.pages.agentProfile');
  const readable = model.resources.filter(item => item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id));
  const previewResource = (id: string) => dispatch({ type: 'overlay', value: { kind: 'resource', resourceId: id } });
  let content;
  if (model.page === 'profile') {
    const profile = model.agents.find(item => item.id === model.profileAgentId && mobileAgentVisible(item, model.actor.id));
    content = profile ? <>
      <div className="ptc-mobile-agent-profile-identity"><Avatar name={profile.name} fallback={profile.initial} size={56} radius={16} />
        <div><strong>{profile.name}</strong><p>{profile.systemOwned ? t('mobile.agent.ui.pages.builtInCurrentAccount')
          : `${profile.ownerId === model.actor.id ? t('mobile.agent.ui.pages.myAgent') : t('mobile.agent.ui.pages.sharedAgent')} · v${profile.version}`}</p></div></div>
      <p>{profile.description}</p>
      <section className="ptc-mobile-agent-profile-defaults"><h2>{profile.systemOwned ? t('mobile.agent.ui.pages.preferences') : t('mobile.agent.ui.pages.instructions')}</h2>
        <Markdown content={profile.systemOwned ? model.personalPreferences : profile.instructions} /></section>
      <section className="ptc-mobile-agent-profile-defaults"><h2>{t('mobile.agent.ui.pages.boundResources')}</h2>
        {profile.bindings.length ? profile.bindings.map(id => {
          const resource = readable.find(item => item.id === id);
          return resource ? <Button key={id} actionId={`agent.binding.${id}`} emphasis="quiet" fullWidth contentAlign="start"
            trailing={<Icon iconId="chevron-right" />} onActivate={() => previewResource(id)}>
            <span className="ptc-mobile-agent-record-copy"><strong>{resource.label}</strong><span>{resourceSource(resource, model.actor.id, t)}</span></span>
          </Button> : <p key={id}>{t('mobile.agent.ui.pages.bindingMissing')}</p>;
        }) : <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.noBindings')}</p>}</section>
      <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.desktopManagedHint')}</p>
      {profile.systemOwned && <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.systemOwnedHint')}</p>}
      <Button actionId="agent.profile.ask" label={t('mobile.agent.ui.pages.askAdjust')} emphasis="primary"
        availability={profile.ownerId !== model.actor.id ? { kind: 'disabled', reason: t('mobile.agent.ui.pages.adjustOwnerOnly') } : undefined}
        onActivate={() => dispatch({ type: 'prepare-management', purpose: 'adjust', target: profile.id })} />
    </> : <p>{t('mobile.agent.ui.pages.agentUnavailable')}</p>;
  } else if (model.page === 'topics') {
    const topics = model.topics.filter(item => item.agentId === agent?.id && item.archived === model.showArchived);
    content = <>
      <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.topicsHint', { name: agent?.name ?? '' })}</p>
      <div className="ptc-mobile-agent-inline-actions">
        <Button actionId="agent.topic.new" label={t('mobile.agent.ui.common.newTopic')} onActivate={() => dispatch({ type: 'new-topic' })} />
        <Button actionId="agent.topic.archived" label={model.showArchived ? t('mobile.agent.ui.pages.viewActiveTopics') : t('mobile.agent.ui.pages.viewArchived')}
          onActivate={() => dispatch({ type: 'toggle-archived' })} />
      </div>
      <ConversationList items={topics} itemKey={item => item.id} label={t('mobile.agent.ui.common.topicsAndHistory')} row={item => ({
        actionId: `agent.topic.select.${item.id}`, title: item.title, preview: agent?.name, time: item.time,
        avatar: <Avatar name={agent?.name} fallback={agent?.initial} {...geometry.avatar.catalog} />,
        metadata: item.id === model.topicId ? <Icon iconId="check" size={14} /> : undefined,
        onOpen: () => dispatch({ type: 'open-topic', id: item.id }),
      })} empty={<p>{model.showArchived ? t('mobile.agent.ui.pages.noArchivedTopics') : t('mobile.agent.ui.pages.noTopics')}</p>} />
    </>;
  } else if (model.page === 'files') {
    const materials = topic?.turns.flatMap(turn => (turn.attachments ?? []).map(file => ({ turn, file }))) ?? [];
    const outcomes = topic?.turns.flatMap(turn => turn.artifacts.filter(file =>
      file.version === Math.max(...turn.artifacts.filter(item => item.id === file.id).map(item => item.version)))) ?? [];
    content = <>
      <p className="ptc-mobile-agent-secondary">{topic?.title}</p>
      <section className="ptc-mobile-agent-profile-defaults"><h2>{t('mobile.agent.ui.pages.submittedMaterials')}</h2>
        {materials.length ? materials.map(({ turn, file }) => <div key={`${turn.id}-${file.id}`} className="ptc-mobile-agent-material-row">
          <Icon iconId="file-text" /><span className="ptc-mobile-agent-record-copy"><strong>{file.name}</strong>
            <span>{t('mobile.agent.ui.pages.usedInRequest', { request: turn.request })}</span></span>
          <Button actionId={`agent.files.material.${file.id}`} label={t('mobile.agent.ui.common.view')} emphasis="quiet"
            onActivate={() => dispatch({ type: 'overlay', value: {
              kind: 'submitted-material', topicId: topic!.id, turnId: turn.id, fileId: file.id,
            } })} />
        </div>) : <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.noMaterials')}</p>}</section>
      <section className="ptc-mobile-agent-profile-defaults"><h2>{t('mobile.agent.ui.common.artifacts')}</h2>
        {outcomes.length ? outcomes.map(file => <Button key={file.id} actionId={`agent.files.artifact.${file.id}`} emphasis="quiet"
          fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
          onActivate={() => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: file.id, version: file.version } })}>
          <Icon iconId="file-text" /><span className="ptc-mobile-agent-record-copy"><strong>{file.name}</strong><span>{t('mobile.agent.ui.common.versionN', { version: file.version })}</span></span>
        </Button>) : <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.noOutcomes')}</p>}</section>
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
      <p className="ptc-mobile-agent-secondary">{t('mobile.agent.ui.pages.outcomesHint')}</p>
      {latest.length ? latest.map(({ artifact, topicTitle, topicId, turnId }) => <div key={artifact.id}>
        <Button actionId={`agent.outcome.${artifact.id}`}
        emphasis="quiet" fullWidth contentAlign="start" trailing={<Icon iconId="chevron-right" />}
        onActivate={() => dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version: artifact.version } })}>
        <span className="ptc-mobile-agent-record-copy"><strong>{artifact.name}</strong><span>{topicTitle} · {t('mobile.agent.ui.common.versionN', { version: artifact.version })}</span></span>
      </Button>
        {topicId && <Button actionId={`agent.outcome.origin.${artifact.id}`} label={t('mobile.agent.ui.pages.backToTask')} emphasis="quiet"
          onActivate={() => dispatch({ type: 'open-topic', id: topicId, turnId })} />}
      </div>) : <p>{t('mobile.agent.ui.pages.noOutcomesYet')}</p>}
    </>;
  } else {
    content = <MobileAgentReminders model={model} dispatch={dispatch} t={t} />;
  }
  return <>
    <MobileNavBar title={title} onBack={() => dispatch({ type: 'back' })} backLabel={t('mobile.agent.ui.pages.backToSource')} />
    <ScrollArea className="ptc-mobile-agent-profile" scrollbarVisibility="activity" aria-label={title}>{content}</ScrollArea>
  </>;
}
