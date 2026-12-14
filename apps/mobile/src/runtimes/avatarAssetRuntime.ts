import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';

import type { MobileAuthSession } from '../features/auth/authSession';
import { useAuthStore } from '../features/auth/authStore';
import { readableErrorMessage } from '../utils/errorMessage';

export type AvatarAssetStatus = 'empty' | 'cached' | 'loading' | 'ready' | 'failed';

export interface AvatarAssetViewModel {
  source: string;
  src: string | null;
  status: AvatarAssetStatus;
  stale: boolean;
  error: string | null;
}

interface EnsureAvatarInput {
  displayUrl: string;
  session: MobileAuthSession | null;
}

interface AvatarResolveResponse {
  path: string;
  cached: boolean;
}

const EMPTY_AVATAR: AvatarAssetViewModel = {
  source: '',
  src: null,
  status: 'empty',
  stale: false,
  error: null,
};

const projections = new Map<string, AvatarAssetViewModel>();
const loadingProjections = new Map<string, AvatarAssetViewModel>();
const listeners = new Set<() => void>();
const inflight = new Set<string>();

export function useAvatarAsset(source: string | null | undefined): AvatarAssetViewModel {
  const session = useAuthStore((state) => state.session);
  const stationUrl = session?.stationUrl ?? '';
  const displayUrl = useMemo(() => avatarDisplayUrl(source, stationUrl), [source, stationUrl]);

  const snapshot = useSyncExternalStore(
    subscribeAvatarProjection,
    () => selectAvatarProjection(displayUrl),
    () => selectAvatarProjection(displayUrl),
  );

  useEffect(() => {
    void ensureAvatarAsset({ displayUrl, session });
  }, [displayUrl, session]);

  return snapshot;
}

/** Keep an optimistic native preview until the committed station asset is ready. */
export async function prepareAvatarAsset(source: string, session: MobileAuthSession): Promise<void> {
  const displayUrl = avatarDisplayUrl(source, session.stationUrl);
  await ensureAvatarAsset({ displayUrl, session });
  if (!selectAvatarProjection(displayUrl).src) throw new Error('mobile.settings.profile.imageDisplayFailed');
}

export function avatarDisplayUrl(value: string | null | undefined, stationUrl: string | undefined): string {
  const raw = value?.trim() ?? '';
  if (!raw) return '';
  if (raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('http://') || raw.startsWith('https://')
    || raw.startsWith('profile-image://localhost/')) {
    return raw;
  }
  if (raw.startsWith('/')) {
    return stationUrl ? new URL(raw, `${stationUrl.replace(/\/+$/, '')}/`).toString() : '';
  }
  return '';
}

function subscribeAvatarProjection(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function selectAvatarProjection(displayUrl: string): AvatarAssetViewModel {
  if (!displayUrl) return EMPTY_AVATAR;
  return projections.get(displayUrl) ?? loadingAvatarProjection(displayUrl);
}

function loadingAvatarProjection(displayUrl: string): AvatarAssetViewModel {
  const existing = loadingProjections.get(displayUrl);
  if (existing) return existing;

  const next: AvatarAssetViewModel = {
    source: displayUrl,
    src: null,
    status: 'loading',
    stale: false,
    error: null,
  };
  loadingProjections.set(displayUrl, next);
  return next;
}

async function ensureAvatarAsset({ displayUrl, session }: EnsureAvatarInput): Promise<void> {
  if (!displayUrl) return;

  const isHttpUrl = /^https?:\/\//i.test(displayUrl);

  // Schemes already permitted by the mobile CSP img-src (data/blob and the
  // Tauri/profile asset protocols) can render directly. Plain remote http(s)
  // URLs are resolved by the native disk cache and rendered through the asset
  // protocol below (the strict CSP img-src has no generic http host allowance).
  if (!isHttpUrl) {
    setAvatarProjection(displayUrl, {
      source: displayUrl,
      src: displayUrl,
      status: 'ready',
      stale: false,
      error: null,
    });
    return;
  }

  const current = projections.get(displayUrl);
  if (current?.status === 'ready' && !current.stale) return;
  if (inflight.has(displayUrl)) return;

  setAvatarProjection(displayUrl, {
    source: displayUrl,
    src: null,
    status: 'loading',
    stale: false,
    error: null,
  });

  inflight.add(displayUrl);
  try {
    const resolved = await resolveAvatarLocal(displayUrl, session);
    const src = convertFileSrc(resolved.path);
    setAvatarProjection(displayUrl, {
      source: displayUrl,
      src,
      status: resolved.cached ? 'cached' : 'ready',
      stale: false,
      error: null,
    });
  } catch (error) {
    const previous = projections.get(displayUrl);
    setAvatarProjection(
      displayUrl,
      previous?.src
        ? { ...previous, status: 'cached', stale: true, error: errorMessage(error) }
        : failedProjection(displayUrl, errorMessage(error)),
    );
  } finally {
    inflight.delete(displayUrl);
  }
}

/**
 * Resolve a remote image to a native cache file. The Rust command owns the
 * stable identity, on-disk cache and authenticated Station download, so the
 * renderer never handles base64 or multi-MB strings.
 */
async function resolveAvatarLocal(
  identity: string,
  session: MobileAuthSession | null,
): Promise<AvatarResolveResponse> {
  return invoke<AvatarResolveResponse>('avatar_resolve_local', {
    input: {
      identity,
      stationPeerId: session?.stationPeerId ?? null,
      actorPtid: session?.actorRef.ptid ?? null,
      sessionId: session?.sessionId ?? null,
    },
  });
}

function setAvatarProjection(displayUrl: string, next: AvatarAssetViewModel): void {
  const previous = projections.get(displayUrl);
  if (sameAvatarProjection(previous, next)) return;
  loadingProjections.delete(displayUrl);
  projections.set(displayUrl, next);
  listeners.forEach((listener) => listener());
}

function sameAvatarProjection(left: AvatarAssetViewModel | undefined, right: AvatarAssetViewModel): boolean {
  return Boolean(
    left &&
      left.source === right.source &&
      left.src === right.src &&
      left.status === right.status &&
      left.stale === right.stale &&
      left.error === right.error,
  );
}

function failedProjection(displayUrl: string, error: string): AvatarAssetViewModel {
  return {
    source: displayUrl,
    src: null,
    status: 'failed',
    stale: false,
    error,
  };
}

function errorMessage(error: unknown): string {
  return readableErrorMessage(error);
}
