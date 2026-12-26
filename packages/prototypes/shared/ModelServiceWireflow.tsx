import { useEffect, useState } from 'react';
import {
  Accordion, Alert, Button, Checkbox, Dialog, Divider, FeedbackHost, Field, Flex, Heading,
  PasswordField, Segmented, Select, Switch, Tag, Text, TextArea, TextField, UIProvider,
  createFeedbackChannel,
  type FeedbackChannel,
} from '@peers-touch/ui';
import {
  addPersonalWireService, advanceWireInstallations, beginWireLogin, changeWireGraph, disconnectWireService,
  finishWireLogin, installWireRuntime, invokeWireModel, loadWireGraph,
  publishWireModels, resetWireGraph, revokeWireActor, saveWireAPI, serviceStep,
  subscribeWireGraph, verifyWireModel, visibleModels, resolveWireService,
  type WireActor, type WireGraph, type WireService,
} from './modelServiceWireflowState';
import CLIProfileWireEditor from './CLIProfileWireEditor';

const wireflowFeedback = createFeedbackChannel();

const actors = [{ value: 'alice', label: 'Alice' }, { value: 'bob', label: 'Bob' }];
const steps = ['安装', '连接账号', '验证模型', '分配用户', '可使用'];
function useGraph() {
  const [graph, setGraph] = useState(loadWireGraph);
  useEffect(() => subscribeWireGraph(() => setGraph(loadWireGraph())), []);
  return graph;
}
export function wireflowURL(site: 'desktop' | 'dashboard', actor: WireActor = 'alice', surface = 'settings') {
  const url = new URL(window.location.href);
  url.searchParams.set('site', site);
  url.searchParams.set('wireflow', 'model-service');
  url.searchParams.set('actor', actor);
  url.searchParams.set('surface', surface);
  url.searchParams.delete('state');
  return `${url.pathname}${url.search}`;
}
function ReviewBar({ actor, consumer = false }: { actor: WireActor; consumer?: boolean }) {
  return <Flex direction="row" gap={8} wrap="wrap" align="center" style={{ marginBottom: 16 }}>
    <Tag tone="neutral">Draft · 交互线框</Tag>
    <Text tone="secondary">账号授权、目录与调用均为模拟，不输入真实密钥。</Text>
    {consumer && <Select aria-label="模拟消费账号" value={actor} options={actors}
      onValueChange={(value) => window.location.assign(wireflowURL('desktop', value as WireActor))} />}
    <Button actionId="wireflow.reset" emphasis="quiet" onActivate={resetWireGraph}>重置演示</Button>
  </Flex>;
}
function ConnectionEditor({ item, graph, onManageSource, channel }: {
  item: WireService;
  graph: WireGraph;
  onManageSource?: (id: string) => void;
  channel: FeedbackChannel;
}) {
  const [authPage, setAuthPage] = useState(false);
  const [credential, setCredential] = useState('');
  const [endpoint, setEndpoint] = useState('https://api.example.com/v1');
  const [modelId, setModelId] = useState(item.models[0]?.id ?? 'default');
  const [recipients, setRecipients] = useState<WireActor[]>(['alice']);
  const [probeFailure, setProbeFailure] = useState(false);
  const step = serviceStep(graph, item);
  useEffect(() => {
    if (item.attempt !== 'waiting' || item.deadline === null) return;
    const timer = window.setTimeout(() => finishWireLogin(item.id, 'expired'), Math.max(0, item.deadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [item.id, item.attempt, item.deadline]);
  const models = item.models.map((entry) => ({ value: entry.id, label: entry.label }));
  const selected = item.models.find((entry) => entry.id === modelId) ?? item.models[0];
  const connected = item.connection === 'connected';
  const verified = Boolean(selected?.verifiedAt);
  const next = step === 0 ? '等待安装' : step === 1 ? '连接账号'
    : step === 2 ? '验证调用' : step === 3 ? '分配模型' : '已完成接入';
  return <section aria-label={`${item.label} 服务详情`} data-journey-step={step}>
    <Heading level={4}>{item.label}</Heading>
    <Text tone="secondary">
      {item.owner === 'station' ? `Station 共享账号 · ${item.kind === 'cli' ? 'CLI 在 Station 执行' : 'API 服务'}` : '仅本人使用'}
    </Text>
    <Flex direction="row" wrap="wrap" gap={8} role="list" aria-label="接入进度">
      {steps.map((title, index) => <span role="listitem" key={title} aria-current={index === step ? 'step' : undefined}>
        <Tag tone={index === step ? 'info' : 'neutral'} style={{ whiteSpace: 'nowrap' }}>
          {index < step ? '✓' : index + 1} · {item.owner !== 'station' && index === 0 ? '服务准备'
            : item.kind === 'api' && index === 0 ? '无需安装'
            : item.owner !== 'station' && index === 3 ? '仅本人可用' : title}
        </Tag>
      </span>)}
    </Flex>
    <div style={{ paddingTop: 16, paddingBottom: 16 }} data-wireflow-stage>
      <Text strong>下一步：{next}</Text>
      {step === 0 && <>
        <Text>在上方下拉框选择此 CLI 即自动安装；进度显示在选项中，完成后继续连接账号。
          {item.owner === 'station' ? '' : '服务尚未准备好，请管理员先准备此服务，再连接你的账号。'}</Text>
      </>}
      {item.backendId && <Text>
        已引用模型连接；账号配置由来源统一管理。
        <Button actionId={`wireflow.manage-source.${item.id}`} emphasis="inline"
          onActivate={() => onManageSource?.(item.backendId!)}>管理连接</Button>
      </Text>}
      {step === 1 && !item.backendId && <>
        <Text>
          {item.kind === 'cli' ? item.owner === 'station' ? '已安装。还需要连接供应商账号，才能验证和分配模型。'
            : '连接你的供应商账号，完成验证后即可使用。'
            : item.connection === 'stored' ? '配置已保存。检查连接后才能使用模型。' : '保存 API 地址与凭据，然后检查连接。'}
        </Text>
        {item.kind === 'api' && item.connection !== 'stored' ? <Flex direction="column" gap={8}>
          <Field label="API 地址"><TextField value={endpoint} onChange={(event) => setEndpoint(event.target.value)} /></Field>
          <Field label="演示密钥"><PasswordField autoComplete="off" value={credential} onChange={(event) => setCredential(event.target.value)}
            placeholder="任意演示值；不会保存此输入" /></Field>
          <div><Button actionId={`wireflow.save-api.${item.id}`} emphasis="primary"
            availability={!credential.trim() || !endpoint.trim() || graph.offline ? { kind: 'disabled', reason: '请填写地址与密钥' } : undefined}
            onActivate={() => { saveWireAPI(item.id); setCredential(''); }}>保存配置</Button></div>
        </Flex> : item.connection === 'stored' ? <Button actionId={`wireflow.check.${item.id}`} emphasis="primary"
          availability={graph.offline ? { kind: 'disabled', reason: 'Station 离线' } : undefined}
          onActivate={() => finishWireLogin(item.id, 'success')}>检查连接</Button>
          : item.attempt === 'waiting' ? <Flex direction="column" gap={8}>
            <Text role="status">等待供应商授权，任务有效期 90 秒。离开再返回可继续。</Text>
            <Text>设备码：DEMO-ONLY · 此码不用于真实登录。</Text>
            <Flex direction="row" wrap="wrap" gap={8}>
              <Button actionId={`wireflow.open-auth.${item.id}`} emphasis="primary" onActivate={() => setAuthPage(true)}>打开授权页面（模拟）</Button>
              <Button actionId={`wireflow.cancel-auth.${item.id}`} onActivate={() => finishWireLogin(item.id, 'cancelled')}>取消本次登录</Button>
            </Flex>
          </Flex> : <Button actionId={`wireflow.login.${item.id}`} emphasis="primary"
            availability={graph.offline ? { kind: 'disabled', reason: 'Station 离线' } : undefined}
            onActivate={() => { beginWireLogin(item.id); setAuthPage(true); }}>登录 {item.label}</Button>}
      </>}
      {step >= 2 && <>
        <Text>账号已连接。{item.backendId ? '模型来自所选连接。' : item.kind === 'cli' ? '使用账号默认模型，实际型号由服务商决定。' : '以下为模拟厂商目录。'}</Text>
        <Field label="验证的模型">
          <Select aria-label="验证的模型" value={selected?.id} options={models} onValueChange={(value) => setModelId(value as string)}
            style={{ width: '100%', marginTop: 8, marginBottom: 16 }} />
        </Field>
        <Flex direction="row" wrap="wrap" gap={8}>
          <Button actionId={`wireflow.verify.${item.id}`} emphasis={step === 2 ? 'primary' : 'secondary'}
            availability={!selected || graph.offline ? { kind: 'disabled', reason: '请选择模型' } : undefined}
            onActivate={() => selected && verifyWireModel(item.id, selected.id, !probeFailure)}>
            {verified ? '重新验证调用' : '验证调用'}
          </Button>
          <Text tone="secondary">生产验证可能产生厂商用量。</Text>
        </Flex>
        <div style={{ minHeight: 48, paddingTop: 12 }} role="status">
          {verified ? <Text>该模型本次验证成功 · {new Date(selected!.verifiedAt!).toLocaleTimeString()}</Text>
            : <Text tone="secondary">未验证的模型不会发布为可用。</Text>}
        </div>
        {item.owner === 'station' && verified && <>
          <Field label="分配给">
            <Select multiple aria-label="分配给" value={recipients} options={actors}
              onValueChange={(values) => setRecipients((Array.isArray(values) ? values : []) as WireActor[])}
              style={{ width: '100%', marginTop: 8, marginBottom: 16 }} />
          </Field>
          <Button actionId={`wireflow.publish.${item.id}`} emphasis={step === 3 ? 'primary' : 'secondary'}
            availability={!recipients.length || graph.offline ? { kind: 'disabled', reason: '请选择分配用户' } : undefined}
            onActivate={() => publishWireModels(item.id, recipients, [selected!.id])}>分配模型</Button>
        </>}
        {step === 4 && <div style={{ paddingTop: 16 }}>
          <Text strong>接入已完成。现在到 Desktop 使用已授权模型。</Text>
          <div><Button actionId={`wireflow.view-desktop.${item.id}`}
            onActivate={() => { window.location.assign(wireflowURL('desktop', item.owner === 'bob' ? 'bob' : 'alice')); }}>查看我的模型</Button></div>
        </div>}
      </>}
    </div>
    <div role={item.issue ? 'alert' : 'status'} style={{ minHeight: 64 }}>
      {item.issue && <Alert tone="warning" title={item.issue} />}
    </div>
    {connected && !item.backendId && <Flex direction="row" wrap="wrap" gap={8}>
      <Button actionId={`wireflow.reconnect.${item.id}`} onActivate={() => { beginWireLogin(item.id); setAuthPage(true); }}>重新连接</Button>
      <Button actionId={`wireflow.disconnect.${item.id}`} tone="danger"
        onActivate={() => {
          void channel.requestConfirmation({
            title: `断开 ${item.label}？`,
            description: '后续依赖此连接的调用将不可用；已有对话保留。',
            confirmLabel: '断开连接',
            cancelLabel: '取消',
            tone: 'danger',
            onConfirm: () => disconnectWireService(item.id),
          });
        }}>断开连接</Button>
    </Flex>}
    {item.attempt === 'waiting' && connected && <Flex direction="row" wrap="wrap" gap={8}>
      <Text role="status">新登录进行中；完成前保留有效旧连接。</Text>
      <Button actionId={`wireflow.reopen-auth.${item.id}`} onActivate={() => setAuthPage(true)}>打开授权页面（模拟）</Button>
      <Button actionId={`wireflow.cancel-auth-2.${item.id}`} onActivate={() => finishWireLogin(item.id, 'cancelled')}>取消本次登录</Button>
    </Flex>}
    <Accordion items={[{ id: 'wireflow-scenario', title: '线框场景控制（不属于生产界面）', content: (
      <Flex direction="row" wrap="wrap" gap={8} style={{ paddingTop: 8 }}>
        <Checkbox checked={probeFailure} onCheckedChange={(checked) => setProbeFailure(checked)}>模拟调用失败</Checkbox>
        <Button actionId={`wireflow.sim-failed.${item.id}`}
          availability={item.attempt !== 'waiting' ? { kind: 'disabled', reason: '仅在等待授权时可用' } : undefined}
          onActivate={() => finishWireLogin(item.id, 'failed')}>模拟授权失败</Button>
        <Button actionId={`wireflow.sim-expired.${item.id}`}
          availability={item.attempt !== 'waiting' ? { kind: 'disabled', reason: '仅在等待授权时可用' } : undefined}
          onActivate={() => finishWireLogin(item.id, 'expired')}>模拟授权过期</Button>
        <Button actionId={`wireflow.sim-account-expired.${item.id}`}
          availability={!connected ? { kind: 'disabled', reason: '连接后可用' } : undefined}
          onActivate={() => disconnectWireService(item.id, true)}>模拟账号过期</Button>
      </Flex>
    ) }]} />
    <Dialog title="供应商授权页 · 模拟回传" open={authPage} onDismiss={() => setAuthPage(false)}
      footer={<>
        <Button actionId={`wireflow.auth-back.${item.id}`} onActivate={() => setAuthPage(false)}>返回，保留等待</Button>
        <Button actionId={`wireflow.auth-approve.${item.id}`} emphasis="primary"
          onActivate={() => { finishWireLogin(item.id, 'success'); setAuthPage(false); }}>批准模拟授权</Button>
      </>}>
      <Text>仅演示浏览器授权回到原服务的关系。未请求厂商，也未完成任何真实登录。</Text>
      <Text>生产授权使用 adapter 返回的真实链接、设备码或回传要求；不要求用户寻找 CLI。</Text>
    </Dialog>
  </section>;
}
function SharedServiceSelect({ graph, onSelect, selectedId, method }: { graph: WireGraph; onSelect: (id: string) => void; selectedId: string; method: 'api' | 'cli' }) {
  const choices = graph.services.filter((item) => item.owner === 'station' && item.kind === method && (method !== 'cli' || item.id === item.vendor));
  const selected = graph.services.find((item) => item.id === selectedId);
  return <Select aria-label="选择模型服务" value={method === 'cli' ? selected?.vendor : selectedId}
    searchable
    style={{ width: 320, maxWidth: '100%' }}
    onValueChange={(id) => {
      const value = id as string;
      const chosen = choices.find((item) => item.id === value);
      if (!chosen) return;
      onSelect(method === 'cli' ? graph.profileDefaults[value] || value : value);
      if (chosen.kind === 'cli' && !graph.installed.includes(chosen.vendor) && !graph.offline) {
        installWireRuntime(chosen.vendor);
      }
    }}
    options={choices.map((item) => {
      const started = graph.installations[item.vendor];
      const percent = started ? Math.min(99, Math.floor((Date.now() - started) / 60)) : 0;
      const installed = graph.installed.includes(item.vendor);
      return {
        value: item.id,
        label: <div data-provider-id={item.id} style={{ position: 'relative', padding: 'var(--pt-space-xs)' }}>
          <Flex direction="row" justify="space-between" gap={8} style={{ position: 'relative' }}>
            <Text>{item.label}</Text>
            {item.kind === 'cli' && <Text tone="secondary">{started ? `安装中 ${percent}%` : installed ? '已安装' : '选择即安装'}</Text>}
          </Flex>
        </div>,
      };
    })} />;
}
export function ModelServiceAdminWireflow() {
  const graph = useGraph();
  const [selectedId, setSelectedId] = useState('codex');
  const [method, setMethod] = useState<'api' | 'cli'>('cli');
  const record = graph.services.find((entry) => entry.id === selectedId);
  const item = record && resolveWireService(graph, record);
  useEffect(() => {
    const timer = window.setInterval(advanceWireInstallations, 250);
    return () => window.clearInterval(timer);
  }, []);
  return <div style={{ padding: 'var(--pt-space-xl)' }}>
    <ReviewBar actor="alice" />
    <Heading level={3}>模型服务</Heading>
    <Text tone="secondary">接入一个服务，完成连接、验证与分配，让用户直接使用模型。</Text>
    <Flex direction="row" wrap="wrap" gap={8} align="center">
      <Button actionId="wireflow.view-alice" onActivate={() => { window.location.assign(wireflowURL('desktop')); }}>查看 Alice 的 Desktop</Button>
      <Button actionId="wireflow.view-bob" onActivate={() => { window.location.assign(wireflowURL('desktop', 'bob')); }}>查看 Bob 的 Desktop</Button>
      <Switch checked={graph.personalAllowed} onCheckedChange={(value) => changeWireGraph((current) => ({ ...current, personalAllowed: value }))} label="允许个人账号连接" />
      <Field label="允许使用 AI 的用户">
        <Select multiple aria-label="允许使用 AI 的用户" value={graph.aiActors} options={actors}
          style={{ minWidth: 220 }} onValueChange={(values) => changeWireGraph((current) => ({
            ...current, aiActors: (Array.isArray(values) ? values : []) as WireActor[],
          }))} />
      </Field>
    </Flex>
    <Divider />
    {graph.offline && <Alert tone="warning" title="Station 离线。已保存状态保留，恢复连接后继续。" />}
    <Flex direction="row" wrap="wrap" gap={8} style={{ marginBottom: 'var(--pt-space-md)' }}>
        <Segmented<'api' | 'cli'> aria-label="Provider 接入方式" value={method}
          options={[{ value: 'api', label: 'DM · 直接模型' }, { value: 'cli', label: 'CLI' }]}
          onValueChange={(value) => {
            setMethod(value);
            const first = graph.services.find((entry) => entry.owner === 'station' && entry.kind === value);
            if (first) setSelectedId(first.id);
          }} />
        <SharedServiceSelect key={method} graph={graph} onSelect={setSelectedId} selectedId={selectedId} method={method} />
    </Flex>
      {item && <div style={{ minWidth: 0 }}>
        {item.kind === 'cli' && <CLIProfileWireEditor key={`profile:${item.id}`} item={item} graph={graph} onSelect={setSelectedId} channel={wireflowFeedback} />}
        <ConnectionEditor key={item.id} item={item} graph={graph} channel={wireflowFeedback}
          onManageSource={(id) => { setMethod('api'); setSelectedId(id); }} />
        <Divider />
        <Heading level={5}>已分配用户</Heading>
        {actors.map(({ value, label }) => <Flex key={value} direction="row" gap={8} align="center" wrap="wrap" style={{ minHeight: 40 }}>
          <Text>{label} · {item.grants[value as WireActor].length} 个模型</Text>
          {item.grants[value as WireActor].length > 0 && <>
            <Button actionId={`wireflow.try-${value}`}
              onActivate={() => { window.location.assign(wireflowURL('desktop', value as WireActor, 'agent')); }}>按 {label} 权限试用</Button>
            <Button actionId={`wireflow.revoke-${value}`} tone="danger"
              onActivate={() => revokeWireActor(item.id, value as WireActor)}>撤销 {label} 权限</Button>
          </>}
        </Flex>)}
        <Accordion items={[{ id: 'wireflow-node-scenarios', title: '节点场景控制（不属于生产界面）', content: (
          <Checkbox checked={graph.offline} onCheckedChange={(checked) => changeWireGraph((current) => ({ ...current, offline: checked }))}>模拟 Station 离线</Checkbox>
        ) }]} />
      </div>}
  </div>;
}
export function ModelServiceConsumerWireflow({ onStartChat, chat = false }: { onStartChat?: () => void; chat?: boolean }) {
  const graph = useGraph();
  const actor = new URLSearchParams(window.location.search).get('actor') === 'bob' ? 'bob' : 'alice';
  const available = visibleModels(graph, actor);
  const defaultKey = graph.defaults[actor];
  const defaultValid = available.some((entry) => entry.key === defaultKey);
  const [selectedKey, setSelectedKey] = useState(defaultKey ?? '');
  const [personalOpen, setPersonalOpen] = useState(false);
  const [vendor, setVendor] = useState('codex');
  const [personalId, setPersonalId] = useState('');
  const [refreshState, setRefreshState] = useState('');
  const selectedPersonal = graph.services.find((entry) => entry.id === personalId);
  const personalServices = graph.services.filter((entry) => entry.owner === actor);
  const stale = graph.services.filter((entry) => entry.owner === 'station'
    && entry.grants[actor].length > 0 && entry.connection !== 'connected');
  const sendKey = selectedKey || (defaultValid ? defaultKey! : '');
  return <div style={{ padding: 'var(--pt-space-xl)', minHeight: '100%' }}>
    <ReviewBar actor={actor} consumer />
    <Heading level={3}>{chat ? 'Agent 对话' : '我的模型'}</Heading>
    <Text tone="secondary">{chat ? '在当前账号权限下发送消息。输入在失败或切换页面后保留。' : '选择可使用的模型。个人默认只影响新对话。'}</Text>
    <div style={{ minHeight: 112 }} role="status" data-consumer-status>
      {graph.offline ? <Alert tone="warning" title="Station 暂时离线。模型与输入保留，恢复后可继续。" />
        : available.length === 0 ? <Alert tone="info" title={stale.length ? '共享模型暂不可用，管理员需要重新连接。'
          : '尚无可用模型，请管理员验证并分配模型。'} />
        : <Text>{actor === 'alice' ? 'Alice' : 'Bob'} 当前可使用 {available.length} 个模型。</Text>}
      {defaultKey && !defaultValid && <Alert tone="warning" title="原默认模型已不可用。偏好保留，请主动选择；不会自动换模型。" />}
      {refreshState && <Text>{refreshState}</Text>}
    </div>
    <Field label={chat ? '本次对话模型' : '个人默认模型'}>
      <Select aria-label={chat ? '本次对话模型' : '个人默认模型'} value={chat ? sendKey || undefined : defaultValid ? (defaultKey ?? undefined) : undefined}
        placeholder="选择可用模型" style={{ width: '100%', marginTop: 8 }} disabled={!available.length}
        options={available.map((entry) => ({ value: entry.key,
          label: `${entry.serviceLabel} · ${entry.label} · ${entry.personal ? '个人' : '管理员分配'}` }))}
        onValueChange={(value) => {
          setSelectedKey(value as string);
          if (!chat) changeWireGraph((current) => ({ ...current, defaults: { ...current.defaults, [actor]: value as string } }));
        }} />
    </Field>
    <Flex direction="row" wrap="wrap" gap={8} style={{ marginTop: 'var(--pt-space-xl)' }}>
      {!chat && <Button actionId="wireflow.start-chat" emphasis="primary"
        availability={!defaultValid || graph.offline ? { kind: 'disabled', reason: '默认模型不可用或离线' } : undefined}
        onActivate={onStartChat}>开始对话</Button>}
      <Button actionId="wireflow.refresh" onActivate={() => setRefreshState(graph.offline ? '刷新失败，当前内容和偏好已保留。' : '当前模型列表已更新。')}>刷新模型</Button>
      {graph.personalAllowed && !chat && <Button actionId="wireflow.connect-personal" onActivate={() => setPersonalOpen(true)}>连接我的账号</Button>}
    </Flex>
    {chat && <div style={{ marginTop: 'var(--pt-space-xl)' }}>
      <Field label="消息">
        <TextArea aria-label="消息" minimumRows={4} value={graph.drafts[actor]}
          onChange={(event) => changeWireGraph((current) => ({ ...current, drafts: { ...current.drafts, [actor]: event.target.value } }))} />
      </Field>
      <Button actionId="wireflow.send" emphasis="primary" style={{ marginTop: 'var(--pt-space-sm)' }}
        availability={!available.some((entry) => entry.key === sendKey) || graph.offline ? { kind: 'disabled', reason: '模型不可用或离线' } : undefined}
        onActivate={() => invokeWireModel(actor, sendKey)}>发送（模拟调用）</Button>
      <div style={{ minHeight: 100, paddingTop: 'var(--pt-space-md)' }} role="status">{graph.replies[actor]}</div>
    </div>}
    {!chat && personalServices.map((entry) => <Flex key={entry.id} direction="row" gap={8} wrap="wrap" align="center" style={{ marginTop: 'var(--pt-space-xl)' }}>
      <Text>{entry.label} · {entry.connection === 'connected' ? '已连接' : '需要连接'}</Text>
      <Button actionId={`wireflow.manage-personal.${entry.id}`} onActivate={() => { setPersonalId(entry.id); setPersonalOpen(true); }}>管理我的连接</Button>
    </Flex>)}
    <Dialog title="连接我的账号" open={personalOpen} width={680} footer={null}
      onDismiss={() => { setPersonalOpen(false); setPersonalId(''); }}>
      {selectedPersonal ? <ConnectionEditor key={selectedPersonal.id} item={selectedPersonal} graph={graph} channel={wireflowFeedback} /> : <>
        <Text>仅供本人使用。无需填写协议、命令或运行目录。</Text>
        <Field label="账号服务商">
          <Select aria-label="账号服务商" value={vendor} onValueChange={(value) => setVendor(value as string)}
            options={graph.services.filter((entry) => entry.owner === 'station').map((entry) => ({ value: entry.vendor, label: entry.label }))}
            style={{ width: '100%', marginBottom: 16 }} />
        </Field>
        <Button actionId="wireflow.add-personal" emphasis="primary"
          onActivate={() => setPersonalId(addPersonalWireService(actor, vendor))}>继续连接</Button>
      </>}
    </Dialog>
  </div>;
}
export function ModelServiceWireflowTheme({ children }: { children: React.ReactNode }) {
  return <UIProvider theme="light">
    <FeedbackHost channel={wireflowFeedback} />
    {children}
  </UIProvider>;
}
