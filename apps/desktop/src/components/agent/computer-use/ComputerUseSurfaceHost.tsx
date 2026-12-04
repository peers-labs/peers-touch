import { useTranslation } from 'react-i18next';
import { ComputerUseSurface, type ComputerUseLabels, type ComputerUseState } from '@peers-touch/ui-composite/computer-use';
import { useComputerUseControl } from '../../../services/computerUseControl';

export function ComputerUseSurfaceHost({
  presentation = 'floating', sessionRef, conversationId, onTaskReturn,
}: {
  presentation?: 'floating' | 'task'; sessionRef?: string; conversationId?: string; onTaskReturn?: () => void;
}) {
  const { t } = useTranslation('agent');
  const control = useComputerUseControl(sessionRef, conversationId);
  const snapshot = control.projection?.local;
  const keys = [
    'title', 'application', 'noApplication', 'pause', 'resume', 'stop', 'retry', 'hide',
    'open', 'return', 'waitForAction', 'localStopped', 'localUnconfirmed', 'stationConfirmed', 'stationUnconfirmed',
    'actionUnknown', 'actionUnavailable', 'taskSettled',
  ] as const;
  const states: ComputerUseState[] = [
    'ready', 'running', 'pausing', 'paused', 'stopping', 'stopped', 'stop_unconfirmed', 'unavailable',
  ];
  const labels = {
    ...Object.fromEntries(keys.map(key => [key, t(`agent.computerUse.${key}`)])),
    states: Object.fromEntries(states.map(state => [state, t(`agent.computerUse.state.${state}`)])),
  } as ComputerUseLabels;
  const reason = control.reason
    ? control.reason.includes('COMPUTER_OS_PERMISSION_REQUIRED') ? t('agent.computerUse.permissionRequired')
      : control.reason.startsWith('COMPUTER_DRIVER_') ? t('agent.computerUse.driverUnavailable')
      : control.reason
    : snapshot?.error;

  return <ComputerUseSurface
    labels={labels} presentation={presentation}
    visible={presentation === 'floating' || Boolean(snapshot) && !control.projection?.taskSettled}
    state={snapshot?.state || 'unavailable'}
    hasSession={Boolean(snapshot)}
    application={snapshot?.appName} windowTitle={snapshot?.windowTitle}
    reason={reason} pending={control.pending}
    stationConfirmed={control.projection?.station?.confirmed}
    actionOutcomeUnknown={snapshot?.actionOutcomeUnknown}
    taskSettled={control.projection?.taskSettled}
    canOpen={Boolean(snapshot?.wrapperAvailable)}
    nativeViewport={presentation === 'floating'} menuAbove={control.menuAbove}
    onPause={control.pause} onResume={control.resume} onStop={control.stop}
    onOpen={control.open} onHide={control.hide}
    expanded={presentation === 'floating' ? control.expanded : undefined}
    onExpandedChange={presentation === 'floating' ? control.setExpanded : undefined}
    onReturn={presentation === 'task' ? onTaskReturn || control.returnToTask : control.returnToTask}
  />;
}
