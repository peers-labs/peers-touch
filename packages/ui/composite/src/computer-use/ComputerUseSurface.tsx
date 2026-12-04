import { useEffect, useRef } from 'react';
import { Button, Icon, IconButton, Text } from '@peers-touch/ui';
import './computer-use.css';

export type ComputerUseState =
  | 'ready' | 'running' | 'pausing' | 'paused' | 'stopping'
  | 'stopped' | 'stop_unconfirmed' | 'unavailable';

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
  presentation?: 'floating' | 'task';
  visible?: boolean;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onHide: () => void;
  onOpen: () => void;
  onReturn: () => void;
}

/** One presentation owner; hosts supply native projections or labelled samples. */
export function ComputerUseSurface({
  labels, state, hasSession, application, windowTitle, reason, stationConfirmed,
  actionOutcomeUnknown, taskSettled = false, pending = false, presentation = 'floating', visible = true,
  onPause, onResume, onStop, onHide, onOpen, onReturn,
}: ComputerUseSurfaceProps) {
  const returnRef = useRef<HTMLButtonElement>(null);
  const retryRequested = useRef(false);
  const terminal = state === 'stopped' || state === 'stop_unconfirmed';
  const unavailable = state === 'unavailable';
  const paused = state === 'paused';
  const settling = state === 'pausing' || state === 'stopping' || pending;
  const retry = terminal && !taskSettled && (state === 'stop_unconfirmed' || !stationConfirmed);
  const displayState = retry ? 'stop_unconfirmed' : state;
  const blocked = settling
    ? { kind: 'disabled' as const, reason: labels.waitForAction }
    : undefined;

  useEffect(() => {
    if (retryRequested.current && !pending && stationConfirmed && presentation === 'floating') {
      returnRef.current?.focus();
      retryRequested.current = false;
    }
  }, [pending, stationConfirmed, presentation, terminal]);

  if (!visible) return null;

  const actions = (
    <>
      {(!terminal && !unavailable) && <Button
        actionId={paused ? 'computer.resume' : 'computer.pause'}
        label={paused ? labels.resume : labels.pause}
        density="compact" emphasis="secondary" availability={blocked}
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
        executionLabel={labels.states.stopping} onActivate={() => {
          retryRequested.current = true;
          onStop();
        }}
      />}
      {(terminal || unavailable) && <Button
        ref={returnRef} actionId="computer.return" label={labels.return}
        density="compact" emphasis="secondary" onActivate={onReturn}
      />}
    </>
  );

  if (presentation === 'task') {
    return <div className="ptc-computer-task" data-entity="computer-use" data-state={state}>
      <Button actionId="computer.open" label={labels.open} density="compact"
        emphasis="quiet" onActivate={onOpen} />
      {actions}
      <Text className="ptc-computer-task__status" tone={unavailable || retry ? 'warning' : 'secondary'}
        role="status">{labels.states[displayState]}</Text>
    </div>;
  }

  const description = unavailable ? (reason || labels.actionUnavailable)
    : state === 'pausing' ? labels.waitForAction
    : terminal ? [
        state === 'stop_unconfirmed' ? labels.localUnconfirmed : labels.localStopped,
        taskSettled ? labels.taskSettled : stationConfirmed ? labels.stationConfirmed : labels.stationUnconfirmed,
        ...(actionOutcomeUnknown ? [labels.actionUnknown] : []),
      ].join(' · ')
    : (reason || '');

  return <section className="ptc-computer-control" data-entity="computer-use" data-state={state}
    aria-label={labels.title}>
    <div className="ptc-computer-control__head" data-tauri-drag-region>
      <Icon iconId="monitor" size={20} />
      <Text strong>{labels.title}</Text>
      <IconButton actionId="computer.hide" iconId="close" label={labels.hide}
        density="compact" emphasis="quiet" onActivate={onHide} />
    </div>
    <div className="ptc-computer-control__application">
      <Text strong truncate title={application || labels.noApplication}>
        {application || labels.noApplication}
      </Text>
      <Text tone="secondary" truncate title={windowTitle}>{windowTitle || labels.application}</Text>
    </div>
    <div className="ptc-computer-control__status" role="status" aria-live="polite" aria-atomic="true">
      <Text strong shimmer={state === 'running'} tone={unavailable || retry ? 'warning' : 'primary'}>
        {labels.states[displayState]}
      </Text>
      <Text className="ptc-computer-control__detail" tone="secondary">{description}</Text>
    </div>
    <div className="ptc-computer-control__actions">{actions}</div>
  </section>;
}
