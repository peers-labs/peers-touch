// IdentityCapability — reads the peers-touch identity bound to this applet.
//
// Trust boundary: peers-touch (Station/host) verifies the delegated token and
// is the only authorization authority. The SDK never verifies signatures and
// must not use decoded claims for access decisions. `get()` returns the
// host-resolved identity over the same bridge as every other capability;
// `decode()` is a decode-only convenience for display in runtimes that already
// hold a token.

import type { BridgeAdapter } from '../adapter.js';

export interface IdentityInfo {
  /** peers-touch subject PTID. */
  subject: string;
  /** Server-resolved role bound at mint time (owner/admin/member/...). */
  role?: string;
  /** Capability scopes granted to this applet. */
  scopes: string[];
  pluginId?: string;
  pluginVersion?: string;
  installationId?: string;
  deviceId?: string;
  /** Epoch seconds. */
  issuedAt?: number;
  /** Epoch seconds. */
  expiresAt?: number;
}

export interface IdentityAPI {
  /**
   * Returns the host-verified identity for the current applet. Resolves to
   * null when the host has no bound identity (e.g. standalone dev runtime).
   */
  get(): Promise<IdentityInfo | null>;
  /**
   * Decodes a delegated token's claims without verifying its signature.
   * Display-only: never use the result to authorize anything.
   */
  decode(token: string): IdentityInfo;
}

/** Decode a base64url segment to an ASCII string without relying on atob. */
function decodeBase64Url(segment: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i += 1) lookup.set(alphabet[i], i);
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const raw of segment) {
    const ch = raw === '-' ? '+' : raw === '_' ? '/' : raw;
    if (ch === '=') break;
    const value = lookup.get(ch);
    if (value === undefined) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= bits === 0 ? 0 : (1 << bits) - 1;
    }
  }
  return String.fromCharCode(...bytes);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string' && value !== '') return [value];
  return [];
}

/** Normalizes both the gateway's short claim keys and long canonical names. */
export function normalizeIdentityClaims(claims: Record<string, unknown>): IdentityInfo {
  const subject = asString(claims.ptid) ?? asString(claims.sub) ?? '';
  return {
    subject,
    role: asString(claims.rol) ?? asString(claims.role),
    scopes: asStringArray(claims.scp ?? claims.scopes),
    pluginId: asString(claims.pid) ?? asString(claims.pluginId),
    pluginVersion: asString(claims.ver) ?? asString(claims.pluginVersion),
    installationId: asString(claims.iid) ?? asString(claims.installationId),
    deviceId: asString(claims.did) ?? asString(claims.deviceId),
    issuedAt: typeof claims.iat === 'number' ? claims.iat : undefined,
    expiresAt: typeof claims.exp === 'number' ? claims.exp : undefined,
  };
}

export function decodeDelegatedToken(token: string): IdentityInfo {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw new Error('identity: malformed delegated token');
  }
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(decodeBase64Url(parts[1])) as Record<string, unknown>;
  } catch {
    throw new Error('identity: unreadable token claims');
  }
  const identity = normalizeIdentityClaims(claims);
  if (!identity.subject) {
    throw new Error('identity: token has no subject');
  }
  return identity;
}

function unwrapIdentity(result: unknown): IdentityInfo | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  const candidate = (record.identity ?? record) as Record<string, unknown>;
  if (typeof candidate.subject !== 'string' && typeof candidate.ptid !== 'string') {
    return null;
  }
  return normalizeIdentityClaims(candidate);
}

export function createIdentityAPI(adapter: BridgeAdapter): IdentityAPI {
  return {
    async get(): Promise<IdentityInfo | null> {
      const result = await adapter.invoke('identity.get', {});
      return unwrapIdentity(result);
    },
    decode(token: string): IdentityInfo {
      return decodeDelegatedToken(token);
    },
  };
}
