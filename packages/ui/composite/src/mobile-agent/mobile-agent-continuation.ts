import type { MobileAgentPhase, MobileAgentTopic } from './mobile-agent.types';

export const mobileAgentPhaseLabel: Record<MobileAgentPhase, string> = {
  running: '工作中', 'waiting-device': '等待电脑连接', clarification: '等你回答', approval: '等你允许',
  stopping: '正在停止', stopped: '已停止', complete: '已完成', failed: '未完成',
};
export const mobileAgentNeedsAttention = (topic: MobileAgentTopic) =>
  topic.turns.some(turn => turn.phase === 'approval' || turn.phase === 'clarification');
export const mobileAgentExecutionBlocked = (topic: MobileAgentTopic) =>
  !!topic.continuation && !topic.continuation.placement.ready;
export const mobileAgentReadOnlyReason = (topic?: MobileAgentTopic) =>
  topic?.continuation?.access === 'read' ? '当前只可查看这个任务，不能提交或审批。' : '';
export const mobileAgentPlacementLabel = (topic?: MobileAgentTopic) =>
  topic?.continuation?.placement.label || '执行位置尚未读取';
