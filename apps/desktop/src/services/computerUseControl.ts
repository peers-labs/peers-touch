import { useLayoutEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { diagnosticInvoke } from '../kernel/runtimeDiagnostics';
import type { ComputerUseState, ComputerUseMacPermissions, ComputerUseFrame } from '@peers-touch/ui-composite/computer-use';

export interface ComputerUseSnapshot {
  sessionRef: string;
  conversationId: string;
  turnId: string;
  attemptId: string;
  state: ComputerUseState;
  appName: string;
  windowTitle: string;
  lastAdmittedToolCallId: string;
  error?: string;
  retirementReason?: string;
  actionOutcomeUnknown: boolean;
  wrapperAvailable?: boolean;
  toolName?: string;
}

interface ControlUpdate {
  local: ComputerUseSnapshot;
  station?: { confirmed: boolean };
  taskSettled?: boolean;
}

interface Status {
  available: boolean;
  reason?: string;
  sessions: ComputerUseSnapshot[];
  presentation?: Presentation | null;
  macPermissions?: ComputerUseMacPermissions | null;
}

interface Presentation { revision: number; expanded: boolean; intent?: number | null; menu_above?: boolean }

export function isDirectCaptureConsentRequired(reason?: string): boolean {
  return Boolean(reason && /(?:^|:\s*)direct_capture_consent_required(?:$|:)/.test(reason));
}

function sameNativeScope(first?: ComputerUseSnapshot, second?: ComputerUseSnapshot): boolean {
  return Boolean(first && second
    && first.sessionRef === second.sessionRef
    && first.conversationId === second.conversationId
    && first.turnId === second.turnId
    && first.attemptId === second.attemptId);
}

function mergeControlUpdate(previous: ControlUpdate | null, update: ControlUpdate): ControlUpdate {
  const sameSession = sameNativeScope(previous?.local, update.local);
  return sameSession ? {
    ...previous, ...update,
    ...(previous?.station?.confirmed ? { station: previous.station } : {}),
    ...(previous?.taskSettled ? { taskSettled: true } : {}),
  } : update;
}

async function command<T>(name: string, input?: Record<string, unknown>): Promise<T> {
  const response = await diagnosticInvoke<{
    ok: boolean; data?: { status: string }; error?: { message?: string };
  }>(name, input ? { input } : undefined);
  if (!response.ok || !response.data) throw new Error(response.error?.message || name);
  return JSON.parse(response.data.status) as T;
}

/** A view subscription to the native owner, never an Agent Task store. */
export function useComputerUseControl(sessionRef?: string, conversationId?: string, view = 'floating') {
  const [projection, setProjection] = useState<ControlUpdate | null>(null);
  const [reason, setReason] = useState<string>();
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [macPermissions, setMacPermissions] = useState<ComputerUseMacPermissions | null>(null);
  const [permissionsPending, setPermissionsPending] = useState(false);
  const [captureConsentPending, setCaptureConsentPending] = useState(false);
  const [captureConsentReason, setCaptureConsentReason] = useState<string>();
  const permissionsRequest = useRef(false);
  const [expanded, setExpanded] = useState(false);
  const [menuAbove, setMenuAbove] = useState(false);
  const resizeQueue = useRef(Promise.resolve());
  const presentation = useRef<Presentation | null>(null);
  const presentationIntent = useRef(0);
  const localPresentationIntents = useRef(new Set<number>());
  const generation = useRef(0);
  const publication = useRef(0);
  // OS permissions are device facts. Task events must not fence their reads,
  // and a delayed permission action must not replace a newer OS observation.
  const permissionPublication = useRef(0);
  const selected = useRef<ComputerUseSnapshot | undefined>(undefined);
  const activeCommand = useRef<{
    generation: number; publication: number; target?: ComputerUseSnapshot;
  } | null>(null);
  useLayoutEffect(() => {
    const previous = selected.current;
    selected.current = projection?.local;
    if (!sameNativeScope(previous, selected.current)) {
      setCaptureConsentReason(undefined);
      setCaptureConsentPending(false);
    }
    if (activeCommand.current && !sameNativeScope(activeCommand.current.target, selected.current)) {
      activeCommand.current = null;
      setPending(false);
    }
  }, [projection]);
  useLayoutEffect(() => {
    generation.current += 1;
    selected.current = undefined;
    activeCommand.current = null;
    let disposed = false;
    let reading = false;
    setProjection(null);
    setReason(undefined);
    setLoading(true);
    setPending(false);
    setPermissionsPending(false);
    setCaptureConsentPending(false);
    setCaptureConsentReason(undefined);
    setMacPermissions(null);
    setExpanded(false);
    setMenuAbove(false);
    presentation.current = null;
    localPresentationIntents.current.clear();
    presentationIntent.current += 1;
    const acceptPresentation = (value?: Presentation | null) => {
      if (disposed || !value || !Number.isSafeInteger(value.revision)
        || value.revision < (presentation.current?.revision ?? -1)) return;
      if (value.revision === presentation.current?.revision) return;
      presentation.current = value;
      // A native dismissal invalidates queued opens before they reach IPC.
      if (!value.expanded && (value.intent == null
        || !localPresentationIntents.current.has(value.intent))) presentationIntent.current += 1;
      setExpanded(value.expanded);
      setMenuAbove(Boolean(value.menu_above));
    };
    const matches = (snapshot: ComputerUseSnapshot) => sessionRef
      ? snapshot.sessionRef === sessionRef
      : snapshot.conversationId === conversationId;
    const reconcile = async () => {
      if (disposed || reading) return;
      reading = true;
      const observedPublication = publication.current;
      const observedPermissions = permissionPublication.current;
      try {
        const status = await command<Status>('agent_computer_use_status');
        if (disposed) return;
        if (observedPermissions === permissionPublication.current) {
          permissionPublication.current += 1;
          setMacPermissions(status.macPermissions ?? null);
          if (status.macPermissions?.directCaptureConsent === 'granted') setCaptureConsentReason(undefined);
        }
        if (observedPublication !== publication.current) return;
        const snapshot = status.sessions.find(matches);
        setReason(status.reason);
        acceptPresentation(status.presentation);
        setProjection(previous => snapshot ? mergeControlUpdate(previous, { local: snapshot })
          : previous?.local.state === 'stopped' || previous?.local.state === 'stop_unconfirmed'
          ? previous : null);
      } catch (error) {
        if (!disposed && observedPublication === publication.current) {
          setReason(error instanceof Error ? error.message : String(error));
        }
      } finally {
        reading = false;
        if (!disposed) setLoading(false);
      }
    };
    const events = listen<ControlUpdate>('computer-use:status', event => {
      if (!disposed && event.payload?.local && matches(event.payload.local)) {
        publication.current += 1;
        setProjection(previous => mergeControlUpdate(previous, event.payload));
      }
    });
    const collapse = sessionRef && view === 'floating' ? listen<Presentation>('computer-use:presentation', event => {
      acceptPresentation(event.payload);
    }, { target: { kind: 'WebviewWindow', label: `computer-use-${sessionRef}` } }) : undefined;
    void reconcile();
    const timer = window.setInterval(() => void reconcile(), 750);
    const returnToView = () => { if (!document.hidden) void reconcile(); };
    window.addEventListener('focus', returnToView);
    document.addEventListener('visibilitychange', returnToView);
    return () => {
      disposed = true;
      generation.current += 1;
      presentationIntent.current += 1;
      activeCommand.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', returnToView);
      document.removeEventListener('visibilitychange', returnToView);
      void events.then(unlisten => unlisten());
      void collapse?.then(unlisten => unlisten());
    };
  }, [sessionRef, conversationId, view]);

  const execute = async (name: string, input?: Record<string, unknown>) => {
    if (activeCommand.current) return;
    publication.current += 1;
    const execution = {
      generation: generation.current, publication: publication.current, target: selected.current,
    };
    activeCommand.current = execution;
    const current = () => activeCommand.current === execution
      && generation.current === execution.generation
      && sameNativeScope(execution.target, selected.current);
    setPending(true);
    if (name === 'agent_computer_use_stop') {
      setProjection(previous => previous ? {
        ...previous, local: { ...previous.local, state: 'stopping' },
      } : previous);
    }
    try {
      const result = await command<ControlUpdate | Status>(name, input);
      if (!current()) return;
      const fresh = publication.current === execution.publication;
      if ('local' in result && sameNativeScope(execution.target, result.local)) {
        publication.current += 1;
        setProjection(previous => sameNativeScope(execution.target, previous?.local)
          // Native events own newer local facts; a matching Station acknowledgement
          // can still arrive after the local resource was retired.
          ? mergeControlUpdate(previous, fresh ? result : { ...result, local: previous!.local })
          : previous);
      }
      else if (fresh && 'sessions' in result) {
        const snapshot = result.sessions.find(value => sameNativeScope(execution.target, value));
        if (snapshot) {
          publication.current += 1;
          setProjection(previous => sameNativeScope(execution.target, previous?.local)
            ? mergeControlUpdate(previous, { local: snapshot }) : previous);
        }
      }
      if (fresh) setReason(undefined);
    } catch (error) {
      if (current() && publication.current === execution.publication) {
        setReason(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (activeCommand.current === execution) {
        activeCommand.current = null;
        setPending(false);
      }
    }
  };
  const ref = projection?.local.sessionRef || sessionRef;
  const present = async (name: string, input?: Record<string, unknown>) => {
    const mountedGeneration = generation.current;
    try {
      await command(name, input);
    } catch (error) {
      if (generation.current === mountedGeneration) setReason(error instanceof Error ? error.message : String(error));
    }
  };
  const requestPermissions = async (directCapture = false) => {
    if (permissionsRequest.current) return;
    permissionsRequest.current = true;
    publication.current += 1;
    const permissionRequestPublication = ++permissionPublication.current;
    const mountedGeneration = generation.current;
    const target = selected.current;
    const current = () => generation.current === mountedGeneration
      && permissionPublication.current === permissionRequestPublication
      && (!directCapture || (target ? sameNativeScope(target, selected.current)
        && !['stopping', 'stopped', 'stop_unconfirmed'].includes(selected.current!.state) : !selected.current));
    if (directCapture) { setCaptureConsentPending(true); setCaptureConsentReason(undefined); }
    else setPermissionsPending(true);
    try {
      const status = await command<Status>('agent_computer_use_request_permissions', directCapture
        ? { direct_capture: true, ...(target ? { session_ref: target.sessionRef } : {}) } : undefined);
      if (!current()) return;
      publication.current += 1;
      setMacPermissions(status.macPermissions ?? null);
      setReason(status.reason);
    } catch (error) {
      if (current()) {
        const message = error instanceof Error ? error.message : String(error);
        if (directCapture) setCaptureConsentReason(message);
        else setReason(message);
      }
    } finally {
      permissionsRequest.current = false;
      if (generation.current === mountedGeneration) {
        setPermissionsPending(false);
        setCaptureConsentPending(false);
      }
    }
  };
  return {
    projection, reason, pending, loading, expanded, menuAbove, macPermissions, permissionsPending,
    captureConsentPending, captureConsentReason,
    requestPermissions: () => requestPermissions(),
    requestCaptureConsent: () => requestPermissions(true),
    setExpanded: (value: boolean) => {
      if (!value) setExpanded(false);
      const intent = ++presentationIntent.current;
      const mountedGeneration = generation.current;
      const current = () => generation.current === mountedGeneration
        && presentationIntent.current === intent;
      // UI geometry has its own ordered native projection; it never makes
      // pause/stop pending or replaces a newer task publication.
      resizeQueue.current = resizeQueue.current.catch(() => {}).then(async () => {
        if (!current() || !presentation.current) return;
        localPresentationIntents.current.add(intent);
        if (localPresentationIntents.current.size > 64) {
          localPresentationIntents.current.delete(localPresentationIntents.current.values().next().value!);
        }
        const result = await command<Presentation>('agent_computer_use_expand', {
          expanded: value, expected_revision: presentation.current.revision, intent,
        });
        // An older local close still supplies the revision needed by a newer
        // queued reopen. Native dismissals remain authoritative and fenced.
        if (generation.current !== mountedGeneration || !presentation.current
          || result.revision < presentation.current.revision) return;
        presentation.current = result;
        if (current()) {
          setMenuAbove(Boolean(result.menu_above));
          setExpanded(result.expanded);
        }
      }).catch(error => {
        if (current()) {
          setExpanded(false);
          setReason(error instanceof Error ? error.message : String(error));
        }
      });
    },
    pause: () => void execute('agent_computer_use_pause', { session_ref: ref, paused: true }),
    resume: () => void execute('agent_computer_use_pause', { session_ref: ref, paused: false }),
    stop: () => void execute('agent_computer_use_stop', { session_ref: ref }),
    open: () => void present('agent_computer_use_open', { session_ref: ref }),
    mirror: () => void present('agent_computer_use_mirror', { session_ref: ref }),
    hide: () => void present('agent_computer_use_hide'),
    returnToTask: () => void execute('agent_computer_use_return', {
      conversation_id: projection?.local.conversationId || conversationId,
    }),
  };
}

interface NativeFrame extends ComputerUseFrame {
  sessionRef: string;
  sequence: number;
  revision: number;
  targetRevision: number;
}

/** Subscribe only to this mirror's local cache. Sampling belongs to Rust. */
export function useComputerUseMirror(sessionRef: string | undefined, enabled: boolean): ComputerUseFrame {
  const [frame, setFrame] = useState<ComputerUseFrame>({ status: 'waiting' });
  useLayoutEffect(() => {
    setFrame({ status: 'waiting' });
    if (!enabled || !sessionRef) return;
    let disposed = false;
    let reading = false;
    let publication = 0;
    let sequence = -1;
    let arrived = Date.now();
    const accept = (value: NativeFrame) => {
      if (disposed || value.sessionRef !== sessionRef || !Number.isSafeInteger(value.sequence)
        || value.sequence <= sequence) return;
      sequence = value.sequence;
      arrived = Date.now();
      publication += 1;
      const valid = value.status === 'live' && typeof value.url === 'string'
        && value.url.startsWith('data:image/png;base64,');
      setFrame(valid ? { status: 'live', url: value.url }
        : { status: value.status === 'waiting' ? 'waiting' : 'unavailable', reason: value.reason });
    };
    const events = listen<NativeFrame>('computer-use:frame', event => accept(event.payload),
      { target: { kind: 'WebviewWindow', label: `computer-use-mirror-${sessionRef}` } });
    const reconcile = async () => {
      if (disposed || reading) return;
      reading = true;
      const observed = publication;
      try {
        const value = await command<NativeFrame>('agent_computer_use_frame');
        if (observed === publication) accept(value);
      } catch (error) {
        if (!disposed && observed === publication) setFrame({ status: 'unavailable',
          reason: error instanceof Error ? error.message : String(error) });
      } finally { reading = false; }
    };
    void reconcile();
    const timer = window.setInterval(() => {
      if (Date.now() - arrived > 2500) setFrame(previous => ({ status: 'unavailable', reason: previous.reason }));
      void reconcile();
    }, 750);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      void events.then(unlisten => unlisten());
    };
  }, [enabled, sessionRef]);
  return frame;
}
