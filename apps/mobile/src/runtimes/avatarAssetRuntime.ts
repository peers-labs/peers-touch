import { useEffect, useMemo, useSyncExternalStore } from 'react';

import type { DomainCacheRepository } from '@peers-touch/client-storage';

import type { MobileAuthSession } from '../features/auth/authSession';
import {
  executeStationOperation,
  responseArrayBuffer,
} from '../services/stationTransport';
import { useAuthStore } from '../features/auth/authStore';
import { createMobileClientStorageRuntime } from '../storage/mobileClientStorage';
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

interface AvatarDownloadContext {
  displayUrl: string;
  session: MobileAuthSession | null;
}

interface DownloadedImageAsset {
  readonly blob: Blob;
  readonly dataUrl: string;
}

interface AvatarAssetPlatformAdapter {
  download: (context: AvatarDownloadContext, signal: AbortSignal) => Promise<DownloadedImageAsset>;
}

const EMPTY_AVATAR: AvatarAssetViewModel = {
  source: '',
  src: null,
  status: 'empty',
  stale: false,
  error: null,
};

const MAX_PERSISTENT_AVATAR_BYTES = 256 * 1024;
/**
 * Profile covers are displayed at banner size but may be uploaded as multi-MB
 * originals (the picker does not transcode). Oversized assets are downscaled
 * before entering the localStorage cache so they stay persistable and cheap to
 * decode; small avatars pass through untouched.
 */
const MAX_CACHED_IMAGE_EDGE = 1280;
const DOWNSCALED_JPEG_QUALITY = 0.8;
const projections = new Map<string, AvatarAssetViewModel>();
const loadingProjections = new Map<string, AvatarAssetViewModel>();
const listeners = new Set<() => void>();
const inflight = new Map<string, AbortController>();

const mobileAvatarAdapter: AvatarAssetPlatformAdapter = {
  download: async ({ displayUrl, session }, signal) => {
    const url = new URL(displayUrl);
    const key = url.pathname === '/sub-oss/file'
      ? url.searchParams.get('key')?.trim()
      : '';
    const blob = key && session
      ? await loadStationAvatar(session, key, signal)
      : await loadPublicAvatar(displayUrl, signal);
    return { blob, dataUrl: await blobToDataUrl(blob) };
  },
};

/** Target dimensions for a long edge capped at maxEdge; null when already small. */
export function downscaleImageDimensions(
  width: number,
  height: number,
  maxEdge: number = MAX_CACHED_IMAGE_EDGE,
): { width: number; height: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return null;
  const scale = maxEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Re-encode an oversized image to a bounded data URL using the platform canvas.
 * Returns null (caller keeps the original) when canvas/bitmap is unavailable or
 * the image cannot be decoded; never throws into the asset pipeline.
 */
async function downscaleImageBlob(blob: Blob): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(blob);
    const target = downscaleImageDimensions(bitmap.width, bitmap.height);
    if (!target) {
      bitmap.close?.();
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d');
    if (!context) {
      bitmap.close?.();
      return null;
    }
    context.drawImage(bitmap, 0, 0, target.width, target.height);
    bitmap.close?.();
    const type = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return canvas.toDataURL(type, type === 'image/jpeg' ? DOWNSCALED_JPEG_QUALITY : undefined);
  } catch {
    return null;
  }
}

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

  const stationAsset = session ? isStationUrl(displayUrl, session.stationUrl) : false;
  const isHttpUrl = /^https?:\/\//i.test(displayUrl);

  // Schemes already permitted by the mobile CSP img-src (data/blob and the
  // Tauri/profile asset protocols) can render directly. Plain remote http(s)
  // URLs must NOT be assigned to <img src>: the strict mobile CSP img-src has
  // no http/https host allowance, so they are downloaded below through
  // connect-src and rendered as data URLs.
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

  if (stationAsset && !session) {
    setAvatarProjection(displayUrl, failedProjection(displayUrl, 'mobile.avatar.missingSession'));
    return;
  }

  const current = projections.get(displayUrl);
  if (current?.status === 'ready' && !current.stale) return;
  if (inflight.has(displayUrl)) return;

  const avatarRepository = session
    ? createMobileClientStorageRuntime(session).repositories.avatars
    : null;
  const cached = avatarRepository ? await readCachedAvatar(avatarRepository, displayUrl) : null;
  if (cached?.src) {
    setAvatarProjection(displayUrl, {
      source: displayUrl,
      src: cached.src,
      status: cached.stale ? 'cached' : 'ready',
      stale: cached.stale,
      error: null,
    });
    if (!cached.stale) return;
  } else {
    setAvatarProjection(displayUrl, {
      source: displayUrl,
      src: null,
      status: 'loading',
      stale: false,
      error: null,
    });
  }

  const controller = new AbortController();
  inflight.set(displayUrl, controller);
  try {
    const downloaded = await mobileAvatarAdapter.download({ displayUrl, session }, controller.signal);
    let assetSrc = downloaded.dataUrl;
    // Multi-MB cover originals cannot enter the localStorage cache; normalize
    // once so the bounded representation is what is persisted and rendered.
    if (downloaded.dataUrl.length > MAX_PERSISTENT_AVATAR_BYTES * 2) {
      const normalized = await downscaleImageBlob(downloaded.blob);
      if (normalized) assetSrc = normalized;
    }
    if (avatarRepository) await writeCachedAvatar(avatarRepository, displayUrl, assetSrc);
    setAvatarProjection(displayUrl, {
      source: displayUrl,
      src: assetSrc,
      status: 'ready',
      stale: false,
      error: null,
    });
  } catch (error) {
    if ((error as { name?: string }).name === 'AbortError') return;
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

async function loadStationAvatar(
  session: MobileAuthSession,
  key: string,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await executeStationOperation(
    session,
    { operationId: 'oss_download', key },
    signal,
  );
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`mobile.avatar.fetchFailed.${response.status}`);
  }
  return new Blob([responseArrayBuffer(response)], {
    type: response.contentType || 'application/octet-stream',
  });
}

async function loadPublicAvatar(
  displayUrl: string,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(displayUrl, {
    cache: 'force-cache',
    signal,
  });
  if (!response.ok) throw new Error(`mobile.avatar.fetchFailed.${response.status}`);
  return response.blob();
}

async function readCachedAvatar(
  repository: DomainCacheRepository<string>,
  displayUrl: string,
): Promise<{ src: string; stale: boolean } | null> {
  try {
    const cached = await repository.read(displayUrl);
    if (!cached.envelope?.value) return null;
    return { src: cached.envelope.value, stale: cached.stale };
  } catch {
    return null;
  }
}

async function writeCachedAvatar(repository: DomainCacheRepository<string>, displayUrl: string, dataUrl: string): Promise<void> {
  if (dataUrl.length > MAX_PERSISTENT_AVATAR_BYTES * 2) return;
  await repository.write(displayUrl, dataUrl).catch(() => undefined);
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

function isStationUrl(value: string, stationUrl: string): boolean {
  if (!stationUrl) return false;
  try {
    return new URL(value).origin === new URL(stationUrl).origin;
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('mobile.avatar.blobReadFailed'));
    reader.readAsDataURL(blob);
  });
}

function errorMessage(error: unknown): string {
  return readableErrorMessage(error);
}
