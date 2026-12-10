import { ComputerUseSurface, type ComputerUseSurfaceProps } from '@peers-touch/ui-composite/computer-use';

export function ComputerUsePrototypeSurface({
  labels, state, hasSession, application, windowTitle, reason, stationConfirmed, actionOutcomeUnknown,
  taskSettled, pending, presentation, visible, onPause, onResume, onStop, onHide, onOpen, onReturn, expanded, onExpandedChange,
  menuAbove, nativeViewport, canOpen, macPermissions, onRequestPermissions,
  onRequestCaptureConsent, captureConsentRequired, captureConsentReason, captureConsentPending,
  toolName, onMirror, frame, sampleDocument,
  activeObjects, selectedObjectId, onViewObject,
}: ComputerUseSurfaceProps) {
  return <ComputerUseSurface
    labels={labels} state={state} hasSession={hasSession} application={application} windowTitle={windowTitle}
    reason={reason} stationConfirmed={stationConfirmed} actionOutcomeUnknown={actionOutcomeUnknown}
    taskSettled={taskSettled} pending={pending} presentation={presentation} visible={visible}
    onPause={onPause} onResume={onResume} onStop={onStop}
    onHide={onHide} onOpen={onOpen} onReturn={onReturn} expanded={expanded} onExpandedChange={onExpandedChange}
    menuAbove={menuAbove} nativeViewport={nativeViewport} canOpen={canOpen}
    macPermissions={macPermissions} onRequestPermissions={onRequestPermissions}
    onRequestCaptureConsent={onRequestCaptureConsent} captureConsentRequired={captureConsentRequired}
    captureConsentReason={captureConsentReason} captureConsentPending={captureConsentPending}
    toolName={toolName} onMirror={onMirror} frame={frame} sampleDocument={sampleDocument}
    activeObjects={activeObjects} selectedObjectId={selectedObjectId} onViewObject={onViewObject}
  />;
}
