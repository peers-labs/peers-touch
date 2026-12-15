import { describe, expect, it } from 'vitest';
import {
  ADMIN_CAPABILITIES,
  authorizeAdminCapability,
  isAdminCapability,
} from './admin-scope';

const granted = {
  role: 'owner',
  trust: 'L0-official',
  declaredCapabilities: [...ADMIN_CAPABILITIES],
  scopes: [...ADMIN_CAPABILITIES],
};

describe('authorizeAdminCapability (R4)', () => {
  it('allows an official owner with declared+scoped admin capability', () => {
    expect(authorizeAdminCapability('admin.overview.read', granted)).toEqual({ allowed: true });
  });

  it('rejects non-admin roles', () => {
    expect(authorizeAdminCapability('admin.overview.read', { ...granted, role: 'member' })).toEqual({
      allowed: false, reason: 'role',
    });
    expect(authorizeAdminCapability('admin.overview.read', { ...granted, role: 'anonymous' })).toMatchObject({ reason: 'role' });
  });

  it('accepts admin role but rejects community trust', () => {
    expect(authorizeAdminCapability('admin.overview.read', { ...granted, role: 'admin', trust: 'L2-community' }))
      .toEqual({ allowed: false, reason: 'trust' });
  });

  it('requires the capability to be declared by the manifest', () => {
    const { declaredCapabilities, ...rest } = granted;
    expect(authorizeAdminCapability('admin.gateway.revoke', { ...rest, declaredCapabilities: [] }))
      .toEqual({ allowed: false, reason: 'capability' });
  });

  it('requires a matching narrow token scope (no implicit wildcard)', () => {
    expect(authorizeAdminCapability('admin.plugins.uninstall', { ...granted, scopes: ['admin.overview.read'] }))
      .toEqual({ allowed: false, reason: 'scope' });
  });

  it('recognises the admin family', () => {
    expect(isAdminCapability('admin.plugins.read')).toBe(true);
    expect(isAdminCapability('storage.get')).toBe(false);
  });
});
