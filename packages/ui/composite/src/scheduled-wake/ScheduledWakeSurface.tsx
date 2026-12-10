import { Alert, Button, Flex, Tag, Text } from '@peers-touch/ui';

export interface ScheduledWakeSurfaceProps {
  locale: string;
  name?: string;
  schedule?: string;
  timezone?: string;
  prompt?: string;
  source?: string;
  location?: string;
  conversation?: string;
  pendingReason?: string;
  waitingSince?: string;
  confirmation?: boolean;
  action?: 'create' | 'update' | 'cancel' | 'trigger';
  onOpenConversation?: () => void;
}

export function scheduledWakeCopy(locale: string) {
  return locale.startsWith('zh') ? {
    time: '执行时间', timezone: '时区', prompt: '到时执行', source: '来源', location: '执行位置',
    conversation: '目标会话', open: '打开会话', current: '当前会话', dedicated: '专属会话',
    agent: 'Agent 创建', manual: '手动创建', station: 'Station', device: '当前设备',
    sandbox: '工作区沙箱', pending: '等待执行', busy: '等待当前会话中的工作结束',
    offline: '等待原设备上线，重新打开客户端后继续',
    overdue: '已等待设备超过 24 小时；请在原设备打开客户端，或取消任务后重新创建。',
    approve: '确认后创建；到时仍按原有工具权限执行。设备任务需要原设备在线。',
    update: '确认后修改这项任务；已触发的工作和原会话历史保留。',
    cancel: '确认后取消未来触发；已开始的工作和原会话历史保留。',
    trigger: '确认后立即排队执行一次；保留原定时规则和工具权限。',
    once: '仅一次', interval: '间隔', cron: '定时规则', localTime: '所选时间按本机时区输入，保存为同一绝对时刻。',
  } : {
    time: 'Execution time', timezone: 'Timezone', prompt: 'Instruction', source: 'Source', location: 'Execution location',
    conversation: 'Conversation', open: 'Open conversation', current: 'Current conversation', dedicated: 'Dedicated conversation',
    agent: 'Created by Agent', manual: 'Created manually', station: 'Station', device: 'Current device',
    sandbox: 'Workspace sandbox', pending: 'Waiting', busy: 'Waiting for this conversation to finish its current work',
    offline: 'Waiting for the original device; reopen its client to continue',
    overdue: 'Waiting for the device for over 24 hours. Open its client, or cancel and create a new task.',
    approve: 'Confirm to create. Original tool permissions apply at execution. Device tasks need the original device online.',
    update: 'Confirm to update this task. Fired work and its original conversation history are retained.',
    cancel: 'Confirm to cancel future occurrences. Started work and its original conversation history are retained.',
    trigger: 'Confirm to queue one execution now. Its schedule and original tool permissions are retained.',
    once: 'Once', interval: 'Interval', cron: 'Cron rule', localTime: 'Enter the time in your device timezone. It is saved as the same absolute instant.',
  };
}

/** Shared proposal and execution facts. The host reads original owners and handles actions. */
export function ScheduledWakeSurface(props: ScheduledWakeSurfaceProps) {
  const copy = scheduledWakeCopy(props.locale);
  const rows = [
    [copy.time, props.schedule],
    [copy.timezone, props.timezone],
    [copy.source, props.source],
    [copy.location, props.location],
    [copy.conversation, props.conversation],
  ].filter((row): row is [string, string] => !!row[1]);
  const waitingAt = props.waitingSince ? Date.parse(props.waitingSince) : NaN;
  const overdue = props.pendingReason === 'device_offline'
    && Number.isFinite(waitingAt) && Date.now() - waitingAt >= 86_400_000;
  return <Flex direction="column" gap={8} className="ptc-scheduled-wake" data-pt-scheduled-wake>
    {props.name && <Text strong>{props.name}</Text>}
    {rows.map(([label, value]) => <Flex key={label} direction="row" gap={8} wrap="wrap">
      <Text tone="muted">{label}</Text><Text>{value}</Text>
    </Flex>)}
    {props.prompt && <Flex direction="column" gap={4}>
      <Text tone="muted">{copy.prompt}</Text><Text>{props.prompt}</Text>
    </Flex>}
    {props.pendingReason && <Tag tone="warning" data-pt-scheduled-pending={props.pendingReason}>
      {props.pendingReason === 'device_offline' ? copy.offline : copy.busy}
    </Tag>}
    {overdue && <Alert variant="inline" tone="warning" title={copy.overdue} />}
    {props.confirmation && <Text tone="secondary">
      {props.action === 'update' ? copy.update : props.action === 'cancel' ? copy.cancel
        : props.action === 'trigger' ? copy.trigger : copy.approve}
    </Text>}
    {props.onOpenConversation && <Button actionId="scheduled-wake-open-conversation"
      emphasis="quiet" density="compact" label={copy.open}
      data-pt-scheduled-open-conversation onActivate={props.onOpenConversation} />}
  </Flex>;
}
