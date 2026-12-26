import { describe, expect, it } from 'vitest';

import { createIdentityAPI, decodeDelegatedToken, normalizeIdentityClaims } from './identity.js';
import type { BridgeAdapter } from '../adapter.js';

function b64url(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function tokenWith(claims: Record<string, unknown>): string {
  return [b64url(JSON.stringify({ alg: 'HS256' })), b64url(JSON.stringify(claims)), 'sig'].join('.');
}

function fakeAdapter(result: unknown): BridgeAdapter {
  return {
    name: 'fake',
    async invoke(method: string) {
      expect(method).toBe('identity.get');
      return result;
    },
    onEvent() {
      return () => {};
    },
  };
}

describe('identity decode', () => {
  it('normalizes gateway short claim keys', () => {
    const token = tokenWith({
      pid: 'peers.dashboard',
      ptid: 'ptid:v1:actor:peers:p:alice:abc',
      rol: 'owner',
      scp: ['admin.dashboard.read', 'admin.dashboard.ai.manage'],
      exp: 1893456000,
    });
    const identity = decodeDelegatedToken(token);
    expect(identity.subject).toBe('ptid:v1:actor:peers:p:alice:abc');
    expect(identity.role).toBe('owner');
    expect(identity.scopes).toEqual(['admin.dashboard.read', 'admin.dashboard.ai.manage']);
    expect(identity.pluginId).toBe('peers.dashboard');
    expect(identity.expiresAt).toBe(1893456000);
  });

  it('accepts long canonical claim names', () => {
    const identity = normalizeIdentityClaims({
      sub: 'ptid:bob',
      role: 'admin',
      scopes: ['a'],
    });
    expect(identity.subject).toBe('ptid:bob');
    expect(identity.role).toBe('admin');
    expect(identity.scopes).toEqual(['a']);
  });

  it('rejects malformed tokens', () => {
    expect(() => decodeDelegatedToken('not-a-jwt')).toThrow(/malformed/);
    expect(() => decodeDelegatedToken(tokenWith({}))).toThrow(/subject/);
  });
});

describe('identity.get bridge', () => {
  it('unwraps { identity } from the host', async () => {
    const api = createIdentityAPI(
      fakeAdapter({ identity: { ptid: 'ptid:host', rol: 'owner', scp: ['x'] } }),
    );
    const identity = await api.get();
    expect(identity?.subject).toBe('ptid:host');
    expect(identity?.role).toBe('owner');
    expect(identity?.scopes).toEqual(['x']);
  });

  it('returns null when host has no identity', async () => {
    const api = createIdentityAPI(fakeAdapter(null));
    await expect(api.get()).resolves.toBeNull();
  });
});
