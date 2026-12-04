import type { ComputerUseLabels } from '@peers-touch/ui-composite/computer-use';

export const computerUseLabels: Record<'zh-CN' | 'en', ComputerUseLabels> = {
  'zh-CN': {
    title: 'Computer Use', application: '当前应用', noApplication: '尚未选择应用',
    states: {
      ready: '已连接', running: '正在操作', pausing: '正在暂停', paused: '已暂停',
      stopping: '正在停止', stopped: '已停止', stop_unconfirmed: '停止尚未确认',
      unavailable: '暂时无法操作',
    },
    pause: '暂停', resume: '继续', stop: '停止', retry: '重试取消',
    hide: '隐藏控制入口', open: 'Computer Use', return: '返回任务',
    waitForAction: '等待当前动作结束，不会开始下一个动作。',
    localStopped: '本机已停下', stationConfirmed: '任务已确认取消',
    localUnconfirmed: '本机停止尚未确认',
    stationUnconfirmed: '任务取消尚未确认', actionUnknown: '最后一次操作结果未知',
    taskSettled: '原任务已结束',
    actionUnavailable: '请在原任务中查看权限或运行环境的具体原因。',
  },
  en: {
    title: 'Computer Use', application: 'Current application', noApplication: 'No application selected',
    states: {
      ready: 'Connected', running: 'Operating', pausing: 'Pausing', paused: 'Paused',
      stopping: 'Stopping', stopped: 'Stopped', stop_unconfirmed: 'Stop unconfirmed',
      unavailable: 'Unavailable',
    },
    pause: 'Pause', resume: 'Resume', stop: 'Stop', retry: 'Retry cancellation',
    hide: 'Hide controls', open: 'Computer Use', return: 'Return to task',
    waitForAction: 'Waiting for the current action. No new action will start.',
    localStopped: 'Local worker stopped', stationConfirmed: 'Task cancellation confirmed',
    localUnconfirmed: 'Local stop unconfirmed',
    stationUnconfirmed: 'Task cancellation unconfirmed', actionUnknown: 'Last action outcome unknown',
    taskSettled: 'Original task finished',
    actionUnavailable: 'Check the original task for the permission or runtime reason.',
  },
};
