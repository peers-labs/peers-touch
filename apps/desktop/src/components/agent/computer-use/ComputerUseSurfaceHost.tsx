import { useTranslation } from 'react-i18next';
import { ComputerUseSurface, type ComputerUseLabels, type ComputerUseState } from '@peers-touch/ui-composite/computer-use';
import { isDirectCaptureConsentRequired, useComputerUseControl, useComputerUseMirror } from '../../../services/computerUseControl';

export function ComputerUseSurfaceHost({
  presentation = 'floating', sessionRef, conversationId, onTaskReturn,
}: {
  presentation?: 'floating' | 'task' | 'mirror'; sessionRef?: string; conversationId?: string; onTaskReturn?: () => void;
}) {
  const { t } = useTranslation('agent');
  const control = useComputerUseControl(sessionRef, conversationId, presentation);
  const frame = useComputerUseMirror(sessionRef, presentation === 'mirror');
  const snapshot = control.projection?.local;
  const keys = [
    'title', 'application', 'noApplication', 'pause', 'resume', 'stop', 'retry', 'hide',
    'open', 'return', 'waitForAction', 'localStopped', 'localUnconfirmed', 'stationConfirmed', 'stationUnconfirmed',
    'actionUnknown', 'actionUnavailable', 'taskSettled',
    'authorize', 'permissionsPurpose', 'accessibility', 'screenRecording', 'granted', 'missing',
    'mirror', 'closeMirror', 'tool', 'noTool', 'frameWaiting', 'frameUnavailable', 'sample',
    'directCapture', 'notChecked', 'authorizeCapture', 'captureConsentPurpose',
    'captureConsentRequired', 'captureConsentUnavailable', 'captureConsentTimedOut',
  ] as const;
  const states: ComputerUseState[] = [
    'ready', 'running', 'pausing', 'paused', 'stopping', 'stopped', 'stop_unconfirmed', 'unavailable',
  ];
  const labels = {
    ...Object.fromEntries(keys.map(key => [key, t(`agent.computerUse.${key}`)])),
    states: Object.fromEntries(states.map(state => [state, t(`agent.computerUse.state.${state}`)])),
    tools: Object.fromEntries([
      'computer_observe', 'computer_click', 'computer_type_text', 'computer_press_key',
      'computer_hotkey', 'computer_scroll', 'computer_drag', 'computer_list_apps', 'computer_list_windows',
    ].map(tool => [tool, t(`agent.computerUse.tools.${tool}`)])),
  } as ComputerUseLabels;
  const reason = control.reason
    ? control.reason.includes('COMPUTER_OS_PERMISSION_REQUIRED') ? t('agent.computerUse.permissionRequired')
      : control.reason.startsWith('COMPUTER_DRIVER_') ? t('agent.computerUse.driverUnavailable')
      : control.reason
    : snapshot?.error;
  const needsCaptureConsent = [control.reason, snapshot?.error, frame.reason]
    .some(isDirectCaptureConsentRequired);
  const captureReason = control.captureConsentReason
    ? control.captureConsentReason.includes('COMPUTER_DIRECT_CAPTURE_PROBE_TIMED_OUT')
      ? labels.captureConsentTimedOut
      : control.captureConsentReason.includes('COMPUTER_DIRECT_CAPTURE_UNAVAILABLE')
        ? labels.captureConsentUnavailable
        : isDirectCaptureConsentRequired(control.captureConsentReason) ? labels.captureConsentRequired
        : control.captureConsentReason
    : undefined;

  return <ComputerUseSurface
    labels={labels} presentation={presentation}
    // The chat dock never hosts a static "Computer use" entry: the agent
    // launches computer use itself when a task needs it, and the task row
    // only appears for a live/unsettled session. Permission configuration
    // lives in Settings → Tools; missing grants during a task are still
    // actionable through the active task surface below.
    visible={presentation !== 'task' || (Boolean(snapshot) && !control.projection?.taskSettled)}
    state={snapshot?.state || 'unavailable'}
    hasSession={Boolean(snapshot)}
    application={snapshot?.appName} windowTitle={snapshot?.windowTitle}
    reason={isDirectCaptureConsentRequired(reason)
      || control.macPermissions && control.reason?.includes('COMPUTER_OS_PERMISSION_REQUIRED') ? undefined : reason}
    pending={control.pending || control.permissionsPending}
    macPermissions={control.macPermissions} onRequestPermissions={control.requestPermissions}
    captureConsentRequired={needsCaptureConsent} captureConsentReason={captureReason}
    captureConsentPending={control.captureConsentPending}
    onRequestCaptureConsent={control.requestCaptureConsent}
    stationConfirmed={control.projection?.station?.confirmed}
    actionOutcomeUnknown={snapshot?.actionOutcomeUnknown}
    taskSettled={control.projection?.taskSettled}
    canOpen={Boolean(snapshot?.wrapperAvailable)}
    nativeViewport={presentation !== 'task'} menuAbove={control.menuAbove}
    toolName={snapshot?.toolName} onMirror={control.mirror}
    frame={{ ...frame, reason: frame.reason && !isDirectCaptureConsentRequired(frame.reason) ? t(`agent.computerUse.${
      frame.reason.includes('PERMISSION') ? 'permissionRequired' : 'frameUnavailable'
    }`) : undefined }}
    onPause={control.pause} onResume={control.resume} onStop={control.stop}
    onOpen={control.open} onHide={control.hide}
    expanded={presentation === 'floating' ? control.expanded : undefined}
    onExpandedChange={presentation === 'floating' ? control.setExpanded : undefined}
    onReturn={presentation === 'task' ? onTaskReturn || control.returnToTask : control.returnToTask}
  />;
}
