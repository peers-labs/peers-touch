import { describe, expect, it } from 'vitest';

import {
  resolveAuthGateStage,
  type AuthGateInput,
} from './resolveAuthGateStage';

function input(partial: Partial<AuthGateInput>): AuthGateInput {
  return {
    hydrated: false,
    needsInitialSetup: false,
    hasStation: false,
    hasAccounts: false,
    proceeded: false,
    ...partial,
  };
}

describe('resolveAuthGateStage', () => {
  it('stays on station_setup before hydration to avoid a login-form flash', () => {
    expect(resolveAuthGateStage(input({}))).toBe('station_setup');
    expect(
      resolveAuthGateStage(input({ hydrated: false, hasStation: true })),
    ).toBe('station_setup');
    expect(
      resolveAuthGateStage(input({ hydrated: false, hasAccounts: true })),
    ).toBe('station_setup');
  });

  it('forces first-run Station setup when there is no account and no Station', () => {
    expect(
      resolveAuthGateStage(input({ hydrated: true, hasStation: false, hasAccounts: false })),
    ).toBe('station_setup');
  });

  it('rule 1: an existing account outranks Station setup even without a Station', () => {
    expect(
      resolveAuthGateStage(
        input({ hydrated: true, hasStation: false, hasAccounts: true }),
      ),
    ).toBe('auth');
    expect(
      resolveAuthGateStage(
        input({ hydrated: true, hasStation: true, hasAccounts: true }),
      ),
    ).toBe('auth');
  });

  it('rule 2: no account but a configured Station goes straight to auth', () => {
    expect(
      resolveAuthGateStage(
        input({ hydrated: true, hasStation: true, hasAccounts: false }),
      ),
    ).toBe('auth');
  });

  it('keeps first-run setup mounted after adding a Station until the user proceeds', () => {
    const firstRun = input({ hydrated: true, needsInitialSetup: true });
    expect(resolveAuthGateStage(firstRun)).toBe('station_setup');
    expect(
      resolveAuthGateStage({ ...firstRun, hasStation: true }),
    ).toBe('station_setup');
    expect(
      resolveAuthGateStage({ ...firstRun, hasStation: true, proceeded: true }),
    ).toBe('auth');
  });

  it('does not let a prior proceed bypass a missing Station', () => {
    expect(
      resolveAuthGateStage(input({ hydrated: true, needsInitialSetup: true, proceeded: true })),
    ).toBe('station_setup');
  });
});
