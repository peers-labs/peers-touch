import { useRef, useState } from 'react';
import { Button, Icon, Popover, Text } from '@peers-touch/ui';
import './computer-use.css';

export type ComputerUseState =
  | 'ready' | 'running' | 'pausing' | 'paused' | 'stopping'
  | 'stopped' | 'stop_unconfirmed' | 'unavailable';

export interface ComputerUseMacPermissions {
  accessibility: boolean;
  screenRecording: boolean;
  directCaptureConsent?: 'granted' | 'required' | 'not_checked';
}

export interface ComputerUseFrame {
  status: 'waiting' | 'live' | 'unavailable';
  url?: string;
  reason?: string;
}

/** Currently used native objects, not a history of earlier targets. */
export interface ComputerUseActiveObject {
  id: string;
  application: string;
  windowTitle?: string;
  state: ComputerUseState;
}

export interface ComputerUseLabels {
  title: string;
  application: string;
  noApplication: string;
  states: Record<ComputerUseState, string>;
  pause: string;
  resume: string;
  stop: string;
  retry: string;
  hide: string;
  open: string;
  return: string;
  waitForAction: string;
  localStopped: string;
  localUnconfirmed: string;
  stationConfirmed: string;
  stationUnconfirmed: string;
  taskSettled: string;
  actionUnknown: string;
  actionUnavailable: string;
  authorize: string;
  permissionsPurpose: string;
  accessibility: string;
  screenRecording: string;
  granted: string;
  missing: string;
  directCapture: string;
  notChecked: string;
  authorizeCapture: string;
  captureConsentPurpose: string;
  captureConsentRequired: string;
  captureConsentUnavailable: string;
  captureConsentTimedOut: string;
  mirror: string;
  closeMirror: string;
  tool: string;
  noTool: string;
  frameWaiting: string;
  frameUnavailable: string;
  sample: string;
  tools?: Record<string, string>;
}

export interface ComputerUseSurfaceProps {
  labels: ComputerUseLabels;
  state: ComputerUseState;
  hasSession: boolean;
  application?: string;
  windowTitle?: string;
  reason?: string;
  stationConfirmed?: boolean;
  actionOutcomeUnknown?: boolean;
  taskSettled?: boolean;
  pending?: boolean;
  presentation?: 'floating' | 'task' | 'mirror' | 'monitor';
  visible?: boolean;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onHide: () => void;
  onOpen: () => void;
  onReturn: () => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  menuAbove?: boolean;
  nativeViewport?: boolean;
  canOpen?: boolean;
  macPermissions?: ComputerUseMacPermissions | null;
  onRequestPermissions?: () => void;
  onRequestCaptureConsent?: () => void;
  captureConsentRequired?: boolean;
  captureConsentReason?: string;
  captureConsentPending?: boolean;
  toolName?: string;
  onMirror?: () => void;
  frame?: ComputerUseFrame;
  /** A visibly labelled prototype document, never substituted for native pixels. */
  sampleDocument?: string;
  activeObjects?: ComputerUseActiveObject[];
  selectedObjectId?: string;
  /** Changes the viewed object only; execution stays with its original owner. */
  onViewObject?: (id: string) => void;
}

/** One presentation owner; hosts supply native projections or labelled samples. */
export function ComputerUseSurface({
  labels, state, hasSession, application, windowTitle, reason, stationConfirmed,
  actionOutcomeUnknown, taskSettled = false, pending = false, presentation = 'floating', visible = true,
  onPause, onResume, onStop, onHide, onOpen, onReturn, expanded: controlledExpanded, onExpandedChange,
  menuAbove = false, nativeViewport = false, canOpen = false,
  macPermissions, onRequestPermissions, onRequestCaptureConsent,
  captureConsentRequired = false, captureConsentReason, captureConsentPending = false,
  toolName, onMirror, frame, sampleDocument,
  activeObjects = [], selectedObjectId, onViewObject,
}: ComputerUseSurfaceProps) {
  const returnRef = useRef<HTMLButtonElement>(null);
  const [localExpanded, setExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  const terminal = state === 'stopped' || state === 'stop_unconfirmed';
  const unavailable = state === 'unavailable';
  const paused = state === 'paused';
  const settling = state === 'pausing' || state === 'stopping' || pending;
  const retry = terminal && !taskSettled && (state === 'stop_unconfirmed' || !stationConfirmed);
  const displayState = retry ? 'stop_unconfirmed' : state;
  const blocked = settling
    ? { kind: 'disabled' as const, reason: labels.waitForAction }
    : undefined;

  if (!visible) return null;

  const objectLayers = activeObjects.length > 0 && onViewObject
    && (activeObjects.length > 1 || !activeObjects.some(object => object.id === selectedObjectId))
    ? <nav className="ptc-computer-stack" aria-label={labels.application}>
      {activeObjects.map(object => <Button key={object.id}
        actionId="computer.view-object" data-object-id={object.id}
        aria-label={`${object.application} · ${object.windowTitle || labels.noApplication}`}
        aria-pressed={object.id === selectedObjectId}
        label={`${object.application} · ${object.windowTitle || labels.noApplication}`}
        density="compact" emphasis="quiet" contentAlign="start" fullWidth
        leading={<Icon iconId="monitor" size={16} />}
        trailing={<Text tone="secondary">{labels.states[object.state]}</Text>}
        onActivate={() => onViewObject(object.id)} />)}
    </nav> : null;

  const needsCaptureConsent = captureConsentRequired || macPermissions?.directCaptureConsent === 'required';
  const captureRecovery = needsCaptureConsent || captureConsentReason
    ? <div className="ptc-computer-permissions__content" role="status">
      <Text tone="warning">{captureConsentReason || labels.captureConsentRequired}</Text>
      <Text tone="secondary">{labels.captureConsentPurpose}</Text>
      {onRequestCaptureConsent && !terminal && !taskSettled && state !== 'stopping'
        && <Button actionId="computer.authorize-capture" label={labels.authorizeCapture}
          density="compact" emphasis="secondary"
          execution={captureConsentPending ? 'pending' : 'idle'}
          availability={captureConsentPending ? { kind: 'disabled', reason: labels.waitForAction } : undefined}
          onActivate={onRequestCaptureConsent} />}
    </div> : null;
  const captureBlocked = unavailable || terminal || state === 'stopping'
    ? { kind: 'disabled' as const, reason: reason || labels.actionUnavailable } : undefined;
  const actions = (
    <>
      {(!terminal && (presentation === 'monitor' || !unavailable)) && <Button
        actionId={paused ? 'computer.resume' : 'computer.pause'}
        label={paused ? labels.resume : labels.pause}
        density="compact" emphasis="secondary" availability={captureBlocked || blocked}
        onActivate={paused ? onResume : onPause}
      />}
      {(hasSession && !taskSettled && !terminal) && <Button
        actionId="computer.stop" label={labels.stop}
        density="compact" emphasis="quiet" tone="danger"
        availability={state === 'stopping' || pending ? blocked : undefined}
        onActivate={onStop}
      />}
      {retry && <Button
        actionId="computer.retry" label={labels.retry} density="compact"
        emphasis="secondary" execution={pending ? 'recovering' : 'idle'}
        executionLabel={labels.states.stopping} onActivate={onStop}
      />}
      {(presentation !== 'task' || terminal || unavailable) && <Button
        ref={returnRef} actionId="computer.return" label={labels.return}
        density="compact" emphasis="secondary" onActivate={onReturn}
      />}
    </>
  );

  if (presentation === 'task') {
    if (!hasSession && macPermissions) {
      const needsPermission = !macPermissions.accessibility || !macPermissions.screenRecording;
      return <div className="ptc-computer-task" data-entity="computer-use" data-state={state}>
        <Popover label={labels.title} density="compact" placement="top"
          className="ptc-computer-permissions" content={<div className="ptc-computer-permissions__content">
            <Text tone="secondary">{labels.permissionsPurpose}</Text>
            <div role="status" aria-live="polite" className="ptc-computer-permissions__rows">
              <Text>{labels.accessibility} · {macPermissions.accessibility ? labels.granted : labels.missing}</Text>
              <Text>{labels.screenRecording} · {macPermissions.screenRecording ? labels.granted : labels.missing}</Text>
              <Text>{labels.directCapture} · {macPermissions.directCaptureConsent === 'granted'
                ? labels.granted : macPermissions.directCaptureConsent === 'required' ? labels.missing : labels.notChecked}</Text>
            </div>
            {reason && !reason.includes('COMPUTER_OS_PERMISSION_REQUIRED')
              && <Text tone="warning">{reason}</Text>}
            {needsPermission && <Button actionId="computer.authorize" label={labels.authorize}
              density="compact" emphasis="primary" execution={pending ? 'pending' : 'idle'}
              availability={pending ? blocked : undefined} onActivate={onRequestPermissions} />}
            {captureRecovery}
          </div>}>
          <Button actionId="computer.permissions" label={labels.title} density="compact"
            emphasis="quiet" leading={<Icon iconId="monitor" size={16} />} />
        </Popover>
      </div>;
    }
    return <div className="ptc-computer-task" data-entity="computer-use" data-state={state}>
      {objectLayers}
      {macPermissions && (!macPermissions.accessibility || !macPermissions.screenRecording)
        && <Button actionId="computer.authorize" label={labels.authorize} density="compact"
          emphasis="secondary" availability={pending ? blocked : undefined}
          onActivate={onRequestPermissions} />}
      {canOpen && <Button actionId="computer.open" label={labels.open} density="compact"
        emphasis="quiet" onActivate={onOpen} />}
      {canOpen && onMirror && <Button actionId="computer.mirror" label={labels.mirror}
        density="compact" emphasis="quiet" availability={captureBlocked} onActivate={onMirror} />}
      {actions}
      <Text className="ptc-computer-task__status" tone={unavailable || retry ? 'warning' : 'secondary'}
        role="status">{labels.states[displayState]}</Text>
      {reason && <Text tone="warning">{reason}</Text>}
      {captureRecovery}
    </div>;
  }

  const currentTool = (state === 'running' || state === 'pausing') && toolName
    ? labels.tools?.[toolName] || toolName : undefined;
  const description = unavailable ? (reason || labels.actionUnavailable)
    : state === 'pausing' ? labels.waitForAction
    : terminal ? [
        state === 'stop_unconfirmed' ? labels.localUnconfirmed : labels.localStopped,
        taskSettled ? labels.taskSettled : stationConfirmed ? labels.stationConfirmed : labels.stationUnconfirmed,
        ...(actionOutcomeUnknown ? [labels.actionUnknown] : []),
      ].join(' · ')
    : (reason || '');
  const context = <div className="ptc-computer-menu__context">
    <Text strong truncate title={application}>{application || labels.noApplication}</Text>
    {windowTitle && <Text tone="secondary" truncate title={windowTitle}>{windowTitle}</Text>}
    <Text className="ptc-computer-menu__detail" tone="secondary">
      {currentTool ? `${labels.tool} · ${currentTool}` : labels.noTool}
    </Text>
  </div>;

  if (presentation === 'mirror') {
    const canShowFrame = hasSession && !taskSettled && !terminal && state !== 'stopping'
      && !unavailable && frame?.status === 'live';
    const realFrame = canShowFrame && frame?.url;
    const sampleFrame = canShowFrame && sampleDocument !== undefined && !realFrame;
    const viewport = <div className="ptc-computer-mirror__viewport" data-frame-state={
      realFrame || sampleFrame ? 'live' : frame?.status === 'waiting' && !terminal
        && state !== 'stopping' && !taskSettled ? 'waiting' : 'unavailable'
    }>
      {realFrame ? <img className="ptc-computer-mirror__image" src={realFrame}
        alt={`${application} · ${windowTitle || labels.mirror}`} />
        : sampleFrame ? <div className="ptc-computer-mirror__sample">
          <Text tone="secondary">{labels.sample}</Text>
          <pre>{sampleDocument}</pre>
        </div>
        : <div className="ptc-computer-mirror__empty" role="status">
          <Icon iconId="monitor" size={24} />
          <Text>{frame?.status === 'waiting' && !terminal && state !== 'stopping'
            && !taskSettled ? labels.frameWaiting : labels.frameUnavailable}</Text>
          {(frame?.reason || reason) && <Text tone="secondary">{frame?.reason || reason}</Text>}
          {captureRecovery}
          {terminal && description && <Text tone="secondary">{description}</Text>}
        </div>}
    </div>;
    const footer = <footer className="ptc-computer-mirror__actions">{actions}
      <Button actionId="computer.hide" label={labels.closeMirror} density="compact"
        emphasis="quiet" onActivate={onHide} />
    </footer>;
    const header = <header className="ptc-computer-mirror__header">{context}
        <Text role="status" tone={unavailable || retry ? 'warning' : 'secondary'}>
          {labels.states[displayState]}
        </Text>
      </header>;
    const layers = onViewObject && selectedObjectId
      ? [...activeObjects.filter(object => object.id !== selectedObjectId),
        ...activeObjects.filter(object => object.id === selectedObjectId)] : [];
    return <section className="ptc-computer-mirror" data-entity="computer-use"
      data-state={state} data-native-viewport={nativeViewport}
      data-layered={layers.length > 0} aria-label={labels.mirror}>
      {layers.length > 0 ? <div className="ptc-computer-mirror__layers">
        {layers.map(object => <section key={object.id}
          className="ptc-computer-mirror__layer" data-layer-id={object.id}
          data-selected={object.id === selectedObjectId}
          aria-label={`${object.application} · ${object.windowTitle || labels.noApplication}`}>
          <header className="ptc-computer-mirror__layer-header">
            <Button actionId="computer.view-object" data-object-id={object.id}
              aria-label={`${object.application} · ${object.windowTitle || labels.noApplication}`}
              aria-pressed={object.id === selectedObjectId} density="compact"
              emphasis="quiet" contentAlign="start" fullWidth
              children={<span className="ptc-computer-mirror__identity">
                <Text strong>{object.application}</Text>
                <Text tone="secondary">{object.windowTitle || labels.noApplication}</Text>
              </span>}
              leading={<Icon iconId="monitor" size={16} />}
              trailing={<Text tone="secondary">{labels.states[object.state]}</Text>}
              onActivate={() => onViewObject!(object.id)} />
          </header>
          {object.id === selectedObjectId && <>
            <Text className="ptc-computer-mirror__tool" tone="secondary">
              {currentTool ? `${labels.tool} · ${currentTool}` : labels.noTool}
            </Text>
            {viewport}{footer}
          </>}
        </section>)}
      </div> : <>{header}{viewport}{footer}</>}
    </section>;
  }

  // Discovery and completed tasks belong to the task surface. The native
  // wrapper only exists while there is an exact application to attach to.
  if (!hasSession || !application || taskSettled) return null;

  return <section className="ptc-computer-control" data-entity="computer-use" data-state={state}
    data-native-viewport={nativeViewport} data-menu-above={menuAbove}
    data-presentation={presentation} aria-label={labels.title}>
    <Popover label={labels.title} density="compact" placement={menuAbove ? 'top' : 'bottom'}
      className="ptc-computer-menu" open={expanded} onOpenChange={open => {
        setExpanded(open);
        onExpandedChange?.(open);
      }} content={<div className="ptc-computer-menu__content">
        {objectLayers}
        {context}
        <div className="ptc-computer-menu__status" role="status" aria-live="polite" aria-atomic="true">
          <Text shimmer={state === 'running'} tone={unavailable || retry ? 'warning' : 'secondary'}>
            {labels.states[displayState]}
          </Text>
          {description && <Text className="ptc-computer-menu__detail" tone="secondary">{description}</Text>}
          {captureRecovery}
        </div>
        <div className="ptc-computer-menu__actions">
          {!terminal && state !== 'stopping' && onMirror && <Button
            actionId="computer.mirror" label={labels.mirror} density="compact"
            emphasis="secondary" availability={captureBlocked} onActivate={onMirror} />}
          {actions}
          <Button actionId="computer.hide" label={labels.hide} density="compact"
            emphasis="quiet" onActivate={onHide} />
        </div>
      </div>}>
      <Button actionId="computer.expand" aria-label={labels.title} density="compact"
        emphasis={presentation === 'monitor' ? 'quiet' : 'primary'}
        leading={<Icon iconId="monitor" size={16} />}
        trailing={<span className="ptc-computer-control__indicator" aria-label={labels.states[displayState]} />}
        title={`${application} · ${labels.states[displayState]}`} />
    </Popover>
  </section>;
}
