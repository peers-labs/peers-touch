import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WindowDragRegion } from '../components/shell/WindowDragRegion';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Empty,
  Flex,
  Heading,
  Progress,
  Segmented,
  Select,
  Skeleton,
  Tag,
  Text,
  TextArea,
  type Tone,
} from '@peers-touch/ui';
import {
  ArrowUp,
  CheckCircle2,
  Clock,
  History,
  ListTodo,
  Pin,
  RefreshCw,
} from 'lucide-react';

import {
  HomeProjectionFreshness,
  HomeTaskStatus,
  HomeWorkKind,
} from '../gen/proto/domain/agent/home_pb';
import { usePageContext } from '../kernel/usePageContext';
import {
  openHomeConversation,
  openHomeTask,
  refreshHomeProjection,
  submitHomeChat,
  submitHomeTask,
} from '../runtimes/homeRuntime';
import { useHomeStore } from '../store/home';
import { PageColumn } from '../layout/PageColumn';
import { openAgentCreateFlow } from '../components/agent/create';

type HomeMode = 'chat' | 'task';

function nextHomeCommandKey(mode: HomeMode): string {
  const id = globalThis.crypto?.randomUUID?.()
    || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `home-${mode}-${id}`;
}

export function HomePage() {
  const { t } = useTranslation('agent');
  const { navigation } = usePageContext();
  const projection = useHomeStore((state) => state.projection);
  const loading = useHomeStore((state) => state.loading);
  const error = useHomeStore((state) => state.error);
  const [mode, setMode] = useState<HomeMode>('chat');
  const [draft, setDraft] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const commandKeyRef = useRef('');

  const pinnedAgents = useMemo(
    () => projection?.pinnedAgents ?? [],
    [projection?.pinnedAgents],
  );
  const recentWork = projection?.recentWork ?? [];
  const firstReadyAgent = useMemo(
    () => pinnedAgents.find((agent) => {
      const readiness = projection?.readiness.find(
        (item) => item.agentId === agent.agentId,
      );
      return Boolean(
        agent.readinessSnapshotId
        && readiness
        && !['blocked', 'unavailable', 'unknown'].includes(readiness.state),
      );
    }),
    [pinnedAgents, projection?.readiness],
  );
  const selectedAgent = useMemo(
    () => pinnedAgents.find((agent) => agent.agentId === selectedAgentId)
      ?? firstReadyAgent
      ?? pinnedAgents[0],
    [firstReadyAgent, pinnedAgents, selectedAgentId],
  );
  const selectedReadiness = projection?.readiness.find(
    (item) => item.agentId === selectedAgent?.agentId,
  );
  const degraded =
    projection?.freshness === HomeProjectionFreshness.PARTIAL
    || projection?.freshness === HomeProjectionFreshness.STALE;
  const readinessBlocksSubmit = !selectedReadiness
    || ['blocked', 'unavailable', 'unknown'].includes(selectedReadiness.state);
  const submissionBlocked =
    !projection
    || projection.freshness !== HomeProjectionFreshness.FRESH
    || !selectedAgent?.readinessSnapshotId
    || readinessBlocksSubmit;

  const resetCommandKey = (nextMode = mode) => {
    commandKeyRef.current = nextHomeCommandKey(nextMode);
  };

  const submit = async () => {
    const input = draft.trim();
    if (!selectedAgent || !input || submissionBlocked || submitting) return;
    if (!commandKeyRef.current) resetCommandKey();
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (mode === 'chat') {
        const work = await submitHomeChat(
          selectedAgent,
          input,
          commandKeyRef.current,
        );
        setDraft('');
        resetCommandKey();
        const open = openHomeConversation(work);
        navigation.navigateTo('agent');
        await open;
      } else {
        const taskId = await submitHomeTask(
          selectedAgent,
          input,
          commandKeyRef.current,
        );
        setDraft('');
        resetCommandKey();
        openHomeTask(taskId);
        navigation.navigateTo('tasks');
      }
    } catch {
      setSubmitError(t('agent.home.submitFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const retryAction = (
    <Button
      actionId="home.retry"
      aria-label={t('agent.home.retry')}
      leading={<RefreshCw size={14} />}
      execution={loading ? 'pending' : 'idle'}
      density="compact"
      emphasis="quiet"
      onActivate={() => void refreshHomeProjection()}
    />
  );

  const openRecentWork = (work: (typeof recentWork)[number]) => {
    if (work.kind === HomeWorkKind.TASK) {
      openHomeTask(work.workId);
      navigation.navigateTo('tasks');
      return;
    }
    const open = openHomeConversation(work);
    navigation.navigateTo('agent');
    void open.catch(() => refreshHomeProjection('conversation-open-failed'));
  };

  return (
    <Flex
      data-pt-home=""
      data-pt-home-freshness={
        projection ? HomeProjectionFreshness[projection.freshness] : 'MISSING'
      }
      data-pt-home-revision={projection?.revision.toString() ?? '0'}
      gap="var(--pt-space-xl)"
      style={{ height: '100%', overflow: 'auto', padding: '24px 0' }}
    >
      <PageColumn tier="standard" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--pt-space-xl)' }}>
      <WindowDragRegion><Flex direction="row" align="center" justify="space-between" gap={12}>
        <Flex gap={2}>
          <Heading level={3} style={{ margin: 0 }}>
            {t('agent.home.title')}
          </Heading>
          <Text tone="secondary">
            {t('agent.home.subtitle')}
          </Text>
        </Flex>
        <Button
          actionId="home.refresh"
          aria-label={t('agent.home.retry')}
          leading={<RefreshCw size={15} />}
          execution={loading ? 'pending' : 'idle'}
          onActivate={() => void refreshHomeProjection()}
        />
      </Flex></WindowDragRegion>

      {error ? (
        <Alert
          action={retryAction}
          description={projection ? t('agent.home.lastAcceptedPreserved') : undefined}
          title={t('agent.home.loadFailed')}
          tone="danger"
        />
      ) : null}
      {degraded ? (
        <Alert
          action={retryAction}
          description={t('agent.home.commitBlockedUntilFresh')}
          title={t('agent.home.partial')}
          tone="warning"
        />
      ) : null}
      {submitError ? (
        <Alert
          title={submitError}
          tone="danger"
          onDismiss={() => setSubmitError(null)}
        />
      ) : null}

      {!projection && loading ? (
        <HomeLoading />
      ) : pinnedAgents.length === 0 ? (
        <Card>
          <Empty
            icon={<Pin size={24} />}
            description={(
              <>
                <div>{t('agent.home.noPinnedAgents')}</div>
                <div style={{ fontSize: 13, color: 'var(--pt-secondary)' }}>
                  {t('agent.home.noPinnedAgentsHint')}
                </div>
              </>
            )}
            action={
              <Button
                actionId="home.create-agent"
                data-pt-agent-create
                emphasis="primary"
                onActivate={() =>
                  openAgentCreateFlow((agentName) =>
                    navigation.navigateToAgentSurface(agentName, 'profile'),
                  )
                }
              >
                {t('agent.home.createAgent')}
              </Button>
            }
          />
        </Card>
      ) : (
        <div
          style={{
            display: 'grid',
            gap: 'var(--pt-space-xl)',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
          }}
        >
          <Flex gap="var(--pt-space-md)" style={{ minWidth: 0 }}>
            <Card>
              <Flex direction="row" align="center" gap={10} wrap="wrap">
                <Avatar
                  size={40}
                  source={selectedAgent?.avatarRef || undefined}
                  background="var(--pt-primary)"
                  name={selectedAgent?.displayName}
                >
                  {selectedAgent?.displayName[0]}
                </Avatar>
                <Select
                  aria-label={t('agent.home.selectAgent')}
                  options={pinnedAgents.map((agent) => ({
                    label: `${agent.displayName} · ${agent.providerId || t('agent.home.unknownProvider')} / ${agent.modelId || t('agent.home.unknownModel')}`,
                    value: agent.agentId,
                  }))}
                  style={{ minWidth: 280, maxWidth: '100%' }}
                  value={selectedAgent?.agentId}
                  onValueChange={(value) => {
                    if (typeof value !== 'string') return;
                    setSelectedAgentId(value);
                    resetCommandKey();
                  }}
                />
                <Flex flex={1} />
                <ReadinessTag state={selectedReadiness?.state} />
              </Flex>
              {projection?.capabilitySummaries.length ? (
                <Flex direction="row" gap={6} wrap="wrap" style={{ marginTop: 12 }}>
                  {projection.capabilitySummaries.slice(0, 6).map((capability) => (
                    <Tag
                      tone={capability.readinessState === 'ready' ? 'success' : 'warning'}
                      key={`${capability.capabilityId}:${capability.capabilityVersion}`}
                    >
                      {capability.displayName}
                    </Tag>
                  ))}
                </Flex>
              ) : null}
            </Card>

            <Card>
              <Flex direction="row" align="center" justify="space-between" gap={12}>
                <Text strong>{t('agent.home.startWork')}</Text>
                <Segmented<HomeMode>
                  options={[
                    { label: t('agent.home.chatMode'), value: 'chat' },
                    { label: t('agent.home.taskMode'), value: 'task' },
                  ]}
                  density="compact"
                  value={mode}
                  onValueChange={(nextMode) => {
                    setMode(nextMode);
                    resetCommandKey(nextMode);
                    setSubmitError(null);
                  }}
                />
              </Flex>
              <TextArea
                aria-label={t('agent.home.workInput')}
                autoGrow
                minimumRows={3}
                maximumRows={7}
                data-testid="home-work-composer"
                disabled={submitting}
                placeholder={
                  mode === 'chat'
                    ? t('agent.home.chatPlaceholder', {
                      agent: selectedAgent?.displayName,
                    })
                    : t('agent.home.taskPlaceholder')
                }
                style={{ marginTop: 12, resize: 'none' }}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  commandKeyRef.current = '';
                  setSubmitError(null);
                }}
                onEnter={(event) => {
                  if (event.shiftKey) return;
                  event.preventDefault();
                  void submit();
                }}
              />
              <Flex direction="row" align="center" justify="space-between" gap={12} style={{ marginTop: 10 }}>
                <Text tone="secondary" style={{ fontSize: 12 }}>
                  {submissionBlocked
                    ? t('agent.home.waitForReadiness')
                    : mode === 'chat'
                      ? t('agent.home.chatCommitHint')
                      : t('agent.home.taskCommitHint')}
                </Text>
                <Button
                  actionId="home.submit"
                  aria-label={
                    mode === 'chat'
                      ? t('agent.home.sendChat')
                      : t('agent.home.createTask')
                  }
                  data-pt-home-submit={mode}
                  data-testid="home-work-submit"
                  leading={<ArrowUp size={15} />}
                  execution={submitting ? 'pending' : 'idle'}
                  emphasis="primary"
                  availability={!draft.trim() || submissionBlocked
                    ? { kind: 'disabled', reason: submissionBlocked
                      ? t('agent.home.waitForReadiness')
                      : t('agent.home.workInput') }
                    : undefined}
                  onActivate={() => void submit()}
                />
              </Flex>
            </Card>

            <Card heading={t('agent.home.recentWork')}>
              {recentWork.length === 0 ? (
                <Empty icon={<History size={24} />} description={t('agent.home.noRecentTopics')} />
              ) : (
                <Flex>
                  {recentWork.map((work) => (
                    <button
                      data-pt-home-work={work.workId}
                      key={`${work.kind}:${work.workId}`}
                      onClick={() => openRecentWork(work)}
                      style={{
                        alignItems: 'center',
                        background: 'transparent',
                        border: 0,
                        borderBottom: '1px solid var(--pt-border)',
                        color: 'var(--pt-text)',
                        cursor: 'pointer',
                        display: 'grid',
                        gap: 10,
                        gridTemplateColumns: '20px minmax(0, 1fr) auto',
                        padding: '10px 0',
                        textAlign: 'left',
                        width: '100%',
                      }}
                      type="button"
                    >
                      {work.kind === HomeWorkKind.TASK
                        ? <ListTodo size={15} />
                        : <Clock size={15} />}
                      <span style={{ minWidth: 0 }}>
                        <Text strong truncate style={{ display: 'block' }}>
                          {work.title || t('agent.home.untitledTopic')}
                        </Text>
                        <Text tone="secondary" style={{ fontSize: 12 }}>
                          {work.agentName}
                        </Text>
                      </span>
                      <Text tone="secondary" style={{ fontSize: 12 }}>
                        {formatRelativeTime(work.updatedAt)}
                      </Text>
                    </button>
                  ))}
                </Flex>
              )}
            </Card>
          </Flex>

          <Flex gap="var(--pt-space-md)" style={{ minWidth: 0 }}>
            <Card heading={t('agent.home.needsYou')}>
              {projection?.needsUserItems.length ? (
                <Flex gap={10}>
                  {projection.needsUserItems.map((item) => (
                    <Button
                      key={item.itemId}
                      actionId={`home.needs-you.${item.itemId}`}
                      onActivate={() => {
                        openHomeTask(item.actionRef);
                        navigation.navigateTo('tasks');
                      }}
                      style={{ height: 'auto', textAlign: 'left', whiteSpace: 'normal' }}
                    >
                      {item.title}
                    </Button>
                  ))}
                </Flex>
              ) : (
                <Text tone="secondary">
                  {t('agent.home.noNeedsYou')}
                </Text>
              )}
            </Card>

            <Card heading={t('agent.home.activeTasks')}>
              {projection?.activeTasks.length ? (
                <Flex gap={12}>
                  {projection.activeTasks.map((task) => (
                    <Flex key={task.taskId} gap={5}>
                      <Flex direction="row" align="center" justify="space-between" gap={8}>
                        <Button
                          actionId={`home.active-task.${task.taskId}`}
                          onActivate={() => {
                            openHomeTask(task.taskId);
                            navigation.navigateTo('tasks');
                          }}
                          style={{ height: 'auto', padding: 0, textAlign: 'left' }}
                          emphasis="quiet"
                        >
                          {task.title}
                        </Button>
                        <Tag>{homeTaskStatusLabel(task.status, t)}</Tag>
                      </Flex>
                      <Progress value={task.progressPercent} showValue={false} />
                    </Flex>
                  ))}
                </Flex>
              ) : (
                <Text tone="secondary">
                  {t('agent.home.noActiveTasks')}
                </Text>
              )}
            </Card>

            <Card heading={t('agent.home.brief')}>
              {projection?.briefItems.length ? (
                <Flex gap={10}>
                  {projection.briefItems.slice(0, 4).map((item) => (
                    <Flex direction="row" gap={8} key={item.briefId}>
                      <CheckCircle2 color="var(--pt-success)" size={15} />
                      <Flex style={{ minWidth: 0 }}>
                        <Text strong truncate>{item.title}</Text>
                        <Text tone="secondary" style={{ fontSize: 12 }}>
                          {item.summary}
                        </Text>
                      </Flex>
                    </Flex>
                  ))}
                </Flex>
              ) : (
                <Text tone="secondary">
                  {t('agent.home.noBrief')}
                </Text>
              )}
            </Card>
          </Flex>
        </div>
      )}
      </PageColumn>
    </Flex>
  );
}

function HomeLoading() {
  return (
    <Flex gap={16}>
      <Card><Skeleton lines={2} /></Card>
      <Card><Skeleton lines={4} /></Card>
    </Flex>
  );
}

function ReadinessTag({ state }: { state?: string }) {
  const { t } = useTranslation('agent');
  const tone: Tone = state === 'ready'
    ? 'success'
    : state === 'degraded'
      ? 'warning'
      : state === 'blocked'
        ? 'danger'
        : 'neutral';
  const label = state === 'ready'
    ? t('agent.home.ready')
    : state === 'degraded'
      ? t('agent.home.degraded')
      : state === 'blocked'
        ? t('agent.home.blocked')
        : t('agent.home.checking');
  return <Tag tone={tone}>{label}</Tag>;
}

function homeTaskStatusLabel(
  status: HomeTaskStatus,
  t: (key: string) => string,
): string {
  switch (status) {
    case HomeTaskStatus.RUNNING:
      return t('agent.home.taskRunning');
    case HomeTaskStatus.NEEDS_USER:
      return t('agent.home.taskNeedsUser');
    default:
      return t('agent.home.taskPending');
  }
}

function formatRelativeTime(isoString: string): string {
  const timestamp = new Date(isoString).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const diffMin = Math.floor((Date.now() - timestamp) / 60_000);
  if (diffMin < 1) return '<1m';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;
  return new Date(timestamp).toLocaleDateString();
}
