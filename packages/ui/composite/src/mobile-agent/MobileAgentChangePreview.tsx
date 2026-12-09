import { Button, Icon } from '@peers-touch/ui';
import type { MobileAgentAction, MobileAgentModel, MobileAgentTurn } from './mobile-agent.types';
import { mobileAgentReadOnlyReason } from './mobile-agent-continuation';

const titles = {
  'create-agent': '创建助手', 'update-agent': '调整助手', 'delete-agent': '删除助手',
  'bind-resource': '绑定资料', 'update-preferences': '调整我的小派偏好',
  'create-task': '创建提醒', 'update-task': '调整提醒时间', 'pause-task': '暂停提醒',
  'resume-task': '恢复提醒', 'cancel-task': '取消提醒',
};
export function MobileAgentChangePreview({ model, turn, dispatch }: {
  model: MobileAgentModel; turn: MobileAgentTurn; dispatch: (action: MobileAgentAction) => void;
}) {
  const change = turn.change;
  if (!change) return null;
  const op = change.operation;
  const agent = 'agentId' in op ? model.agents.find(item => item.id === op.agentId && item.ownerId === model.actor.id) : undefined;
  const task = 'taskId' in op ? model.tasks.find(item => item.id === op.taskId && item.ownerId === model.actor.id) : undefined;
  const resource = 'resourceId' in op ? model.resources.find(item => item.id === op.resourceId
    && (item.ownerId === model.actor.id || item.grantedActorIds.includes(model.actor.id))) : undefined;
  const target = op.kind === 'create-agent' ? op.name : op.kind === 'create-task' ? op.title
    : op.kind === 'update-preferences' ? '我的小派' : agent?.name || task?.title || '请求中的对象';
  const detail = op.kind === 'create-agent' || op.kind === 'update-agent' ? op.instructions
    : op.kind === 'update-preferences' ? op.value
      : op.kind === 'create-task' || op.kind === 'update-task' ? op.schedule
        : op.kind === 'bind-resource' ? resource?.label || '请求中的资料'
          : op.kind === 'delete-agent' ? '删除该助手及其话题；成果保留在「我的成果」。'
            : op.kind === 'pause-task' ? '停止后续触发，保留提醒安排。'
              : op.kind === 'resume-task' ? '按原安排继续触发。' : '取消后续触发，保留记录。';
  const reason = mobileAgentReadOnlyReason(model.topics.find(topic => topic.id === model.topicId))
    || (model.offline ? '恢复连接后再决定。' : model.confirming ? '先查询原请求结果，避免重复提交。'
    : change.actorId !== model.actor.id || change.scopeGeneration !== model.actor.generation ? '账号或授权已变化，请重新提出请求。' : '');
  const disabled = reason ? { kind: 'disabled' as const, reason } : undefined;
  return <section className="ptc-mobile-agent-change" aria-label="本次改动预览" data-change-status={change.status}>
    <h3><Icon iconId="shield-check" size={16} />{titles[op.kind]}</h3>
    <dl><dt>对象</dt><dd>{target}</dd>
      {'expectedVersion' in op && <><dt>依据版本</dt><dd>v{op.expectedVersion}</dd></>}
      {change.before && <><dt>原内容</dt><dd>{change.before}</dd></>}
      <dt>改动</dt><dd>{detail}</dd>
      {op.kind === 'create-agent' && resource && <><dt>绑定资料</dt><dd>{resource.label}</dd></>}
      <dt>作用范围</dt><dd>{model.actor.label} · 按原业务权限执行</dd>
    </dl>
    {change.status === 'conflict' && agent && <dl><dt>最新版本</dt><dd>v{agent.version}</dd><dt>最新内容</dt><dd>{agent.instructions}</dd></dl>}
    {change.status === 'conflict' && task && <dl><dt>最新版本</dt><dd>v{task.version}</dd><dt>最新安排</dt><dd>{task.schedule}</dd></dl>}
    {reason && <p role="status">{reason}</p>}
    {change.status === 'pending' && turn.phase === 'approval' && <div className="ptc-mobile-agent-inline-actions">
      <Button actionId={`agent.change.reject.${turn.id}`} label="取消这次改动" availability={disabled}
        onActivate={() => dispatch({ type: 'reject-change', turnId: turn.id })} />
      <Button actionId={`agent.change.apply.${turn.id}`} label={op.kind === 'delete-agent' || op.kind === 'cancel-task' ? '确认删除或取消' : '确认应用'}
        emphasis="primary" tone={op.kind === 'delete-agent' || op.kind === 'cancel-task' ? 'danger' : 'neutral'}
        availability={disabled} onActivate={() => dispatch({ type: 'apply-change', turnId: turn.id })} />
    </div>}
    {change.status === 'conflict' && <Button actionId={`agent.change.refresh.${turn.id}`} label="读取最新版本并重新预览"
      availability={disabled} onActivate={() => dispatch({ type: 'refresh-change', turnId: turn.id })} />}
    {change.status !== 'pending' && <p className="ptc-mobile-agent-secondary" role="status">
      {change.status === 'applied' ? '已应用' : change.status === 'rejected' ? '已取消'
        : change.status === 'conflict' ? '等待重新确认' : '未应用 · 超出可操作范围'}
    </p>}
  </section>;
}
