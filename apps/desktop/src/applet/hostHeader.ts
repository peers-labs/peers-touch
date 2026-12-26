import type { HeaderAction, HeaderActionTone } from '@peers-touch/applet-contract';

/** Host-side header state rendered by {@link AppletContainerShell}. */
export interface HostHeaderState {
  title?: string;
  subtitle?: string;
  actions: HeaderAction[];
}

/** Partial patch produced from one `ui.setHeader` call. */
export interface SetHeaderPatch {
  title?: string | null;
  subtitle?: string | null;
  actions?: HeaderAction[];
}

const HEADER_TONES: readonly HeaderActionTone[] = ['default', 'primary', 'danger'];
const MAX_ACTIONS = 8;

function optionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAction(value: unknown): HeaderAction | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.trim().length === 0) return null;
  if (typeof record.label !== 'string' || record.label.trim().length === 0) return null;

  const tone = HEADER_TONES.includes(record.tone as HeaderActionTone)
    ? record.tone as HeaderActionTone
    : 'default';
  const action: HeaderAction = {
    id: record.id.trim(),
    label: record.label.trim(),
    tone,
    disabled: record.disabled === true,
  };
  if (typeof record.icon === 'string' && record.icon.trim().length > 0) {
    action.icon = record.icon.trim();
  }
  return action;
}

/**
 * Validate `ui.setHeader` params at the host boundary. Invalid individual
 * fields are dropped; an invalid actions list yields an explicit empty list so
 * a malformed payload cannot inject arbitrary nodes.
 */
export function parseSetHeaderParams(params: Record<string, unknown>): SetHeaderPatch {
  const patch: SetHeaderPatch = {};
  const title = optionalText(params.title);
  if (title !== undefined) patch.title = title;
  const subtitle = optionalText(params.subtitle);
  if (subtitle !== undefined) patch.subtitle = subtitle;

  if (params.actions !== undefined) {
    if (!Array.isArray(params.actions)) {
      patch.actions = [];
    } else {
      patch.actions = params.actions
        .map(normalizeAction)
        .filter((action): action is HeaderAction => action !== null)
        .slice(0, MAX_ACTIONS);
    }
  }
  return patch;
}

/** Merge a setHeader patch into the current header state. */
export function mergeHeaderPatch(previous: HostHeaderState, patch: SetHeaderPatch): HostHeaderState {
  return {
    title: patch.title === undefined ? previous.title : patch.title ?? undefined,
    subtitle: patch.subtitle === undefined ? previous.subtitle : patch.subtitle ?? undefined,
    actions: patch.actions ?? previous.actions,
  };
}
