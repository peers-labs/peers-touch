/**
 * Explicit Desktop media permission preflight.
 *
 * The real getUserMedia call remains the OS/TCC owner; this module only
 * requests the exact capability needed for the selected call and maps the
 * browser error into a stable, localizable failure. Probe tracks are stopped
 * immediately so the preflight does not retain the camera or microphone.
 */

export type CallMediaKind = 'audio' | 'video';

export type CallMediaPermissionFailure =
  | 'microphone-denied'
  | 'camera-denied'
  | 'microphone-unavailable'
  | 'camera-unavailable'
  | 'unsupported';

export class CallMediaPermissionError extends Error {
  readonly failure: CallMediaPermissionFailure;
  readonly cause?: unknown;

  constructor(failure: CallMediaPermissionFailure, options?: { cause?: unknown }) {
    super(failure);
    this.failure = failure;
    this.name = 'CallMediaPermissionError';
    this.cause = options?.cause;
  }
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

function isPermissionDenied(error: unknown): boolean {
  const name = errorName(error);
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
}

function isDeviceUnavailable(error: unknown): boolean {
  const name = errorName(error);
  return name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError';
}

function classifyCaptureError(
  error: unknown,
  kind: 'microphone' | 'camera',
): CallMediaPermissionFailure {
  if (isPermissionDenied(error)) return kind === 'microphone' ? 'microphone-denied' : 'camera-denied';
  if (isDeviceUnavailable(error)) {
    return kind === 'microphone' ? 'microphone-unavailable' : 'camera-unavailable';
  }
  // Unknown media failures remain actionable at the call owner instead of
  // being mislabeled as an OS permission denial.
  throw error;
}

async function captureAndRelease(constraints: MediaStreamConstraints): Promise<void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CallMediaPermissionError('unsupported');
  }
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } finally {
    // The probe is only a permission/device check. LiveKit performs the real
    // capture for the call and owns the tracks it publishes.
    stream?.getTracks().forEach((track) => track.stop());
  }
}

export async function ensureCallMediaPermission(kind: CallMediaKind): Promise<void> {
  try {
    await captureAndRelease({ audio: true });
  } catch (error) {
    throw error instanceof CallMediaPermissionError
      ? error
      : new CallMediaPermissionError(classifyCaptureError(error, 'microphone'), { cause: error });
  }

  if (kind !== 'video') return;

  try {
    await captureAndRelease({ video: true });
  } catch (error) {
    throw error instanceof CallMediaPermissionError
      ? error
      : new CallMediaPermissionError(classifyCaptureError(error, 'camera'), { cause: error });
  }
}

export function callMediaPermissionMessageKey(error: unknown): string | null {
  if (!(error instanceof CallMediaPermissionError)) return null;
  switch (error.failure) {
    case 'microphone-denied':
      return 'chat.social.call.microphoneDenied';
    case 'camera-denied':
      return 'chat.social.call.cameraDenied';
    case 'microphone-unavailable':
      return 'chat.social.call.microphoneUnavailable';
    case 'camera-unavailable':
      return 'chat.social.call.cameraUnavailable';
    case 'unsupported':
      return 'chat.social.call.mediaUnsupported';
  }
}
