import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MobileAuthSession } from '../../features/auth/authSession';
import {
  previewNativeMomentMedia,
  releaseNativeMomentMediaPreview,
  type NativeMomentMediaInput,
  type NativeStagedImagePreview,
} from '../../services/mobileCommands';

type PreviewScope = Omit<NativeMomentMediaInput, 'handle'>;
type PreviewPhase = 'loading' | 'ready' | 'failed';

interface PreviewEntry {
  scope: PreviewScope;
  phase: PreviewPhase;
  grant?: NativeStagedImagePreview;
}

function release(grant: NativeStagedImagePreview | undefined) {
  if (!grant) return;
  void releaseNativeMomentMediaPreview(grant.accessHandle).catch(() => {
    globalThis.reportError(new Error('MOBILE_MOMENT_PREVIEW_RELEASE_FAILED'));
  });
}

/** Reconcile view-local grants against the current draft and authenticated scope. */
export function useMomentDraftPreviews(session: MobileAuthSession, handles: readonly string[]) {
  const { stationPeerId, actorRef: { ptid: actorPtid }, sessionId, deviceId, lifecycleGeneration } = session;
  const scope = useMemo(() => ({ stationPeerId, actorPtid, sessionId, deviceId, lifecycleGeneration }),
    [stationPeerId, actorPtid, sessionId, deviceId, lifecycleGeneration]);
  const active = useRef(new Map<string, PreviewEntry>());
  const [snapshot, setSnapshot] = useState<ReadonlyMap<string, PreviewEntry>>(() => new Map());
  const publish = useCallback(() => setSnapshot(new Map(active.current)), []);

  const acquire = useCallback((handle: string) => {
    const request: PreviewEntry = { scope, phase: 'loading' };
    active.current.set(handle, request);
    publish();
    void previewNativeMomentMedia({ ...scope, handle }).then(grant => {
      if (active.current.get(handle) !== request) {
        release(grant);
        return;
      }
      active.current.set(handle, { ...request, grant });
      publish();
    }, () => {
      if (active.current.get(handle) !== request) return;
      active.current.set(handle, { scope, phase: 'failed' });
      publish();
    });
  }, [scope, publish]);

  useEffect(() => {
    const entries = active.current;
    return () => {
      for (const [handle, preview] of entries) {
        if (preview.scope !== scope) continue;
        entries.delete(handle);
        release(preview.grant);
      }
    };
  }, [scope]);

  useEffect(() => {
    const desired = new Set(handles);
    let removed = false;
    for (const [handle, preview] of active.current) {
      if (desired.has(handle)) continue;
      active.current.delete(handle);
      release(preview.grant);
      removed = true;
    }
    if (removed) publish();
    for (const handle of desired) {
      if (!active.current.has(handle)) acquire(handle);
    }
  }, [handles, acquire, publish]);

  return (handle: string) => {
    const entry = snapshot.get(handle);
    if (entry?.scope !== scope) return undefined;
    const finish = (phase: 'ready' | 'failed') => {
      if (active.current.get(handle) !== entry || !entry.grant) return;
      if (phase === 'failed') release(entry.grant);
      active.current.set(handle, { scope, phase, grant: phase === 'ready' ? entry.grant : undefined });
      publish();
    };
    return {
      phase: entry.phase,
      url: entry.grant?.assetUrl,
      onLoad: () => { if (entry.phase === 'loading') finish('ready'); },
      onError: () => finish('failed'),
      retry: () => { if (entry.phase === 'failed' && active.current.get(handle) === entry) acquire(handle); },
    };
  };
}
