import { Button, Flex, Icon, Tag, Text } from '@peers-touch/ui';
import type { TaskApproval as ApprovalModel } from './task-types';

/** Plan + authorization card (supervised delegation before an irreversible run). */
export function TaskApproval({ approval, onDecision }: {
  approval: ApprovalModel;
  onDecision: (approve: boolean) => void;
}) {
  if (approval.decision) {
    return (
      <div className="pa-task-approval pa-task-approval--done" data-pt-task-approval-decision>
        <Flex align="center" gap={6}>
          <Icon iconId="shield-check" size={15} />
          <Text className="pa-task-approval__label">
            {approval.decision === 'approved' ? '已批准 · 小派开始执行' : '未授权 · 仅静态验证'}
          </Text>
          <Tag tone={approval.decision === 'approved' ? 'success' : 'neutral'}>
            {approval.decision === 'approved' ? 'approved' : 'denied'}
          </Tag>
        </Flex>
      </div>
    );
  }
  return (
    <div className="pa-task-approval" data-pt-task-approval>
      <Flex align="center" gap={8} className="pa-task-approval__head">
        <Icon iconId="shield-check" size={16} />
        <Text strong>{approval.title}</Text>
      </Flex>
      <ol className="pa-task-approval__plan">
        {approval.plan.map((step, index) => (
          <li key={step}><span className="pa-task-approval__n">{index + 1}</span><span>{step}</span></li>
        ))}
      </ol>
      <Flex gap={8} className="pa-task-approval__acts">
        <Button actionId={`task.approval.${approval.id}.approve`} emphasis="primary" density="compact"
          onActivate={() => onDecision(true)}>批准执行</Button>
        <Button actionId={`task.approval.${approval.id}.deny`} emphasis="quiet" density="compact"
          onActivate={() => onDecision(false)}>仅静态验证</Button>
      </Flex>
      <Text type="muted" className="pa-task-approval__hint">自主权档位：建议 → 批准后执行（设置中可调）</Text>
    </div>
  );
}
