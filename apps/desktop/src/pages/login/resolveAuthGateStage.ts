// Top-level authentication gate stage machine.
//
// The login card coordinates three concerns that must happen in order:
//   1. Station configuration (a reachable Station is required before any
//      identity call can succeed).
//   2. Existing-account login (account picker / welcome-back / PIN).
//   3. Credential login (email/password + OAuth2 third-party providers).
//
// Stages 2 and 3 are already modeled by the inner `LoginState` machine. This
// module owns the outer gate that decides whether the card should show the
// Station setup surface or the credential/account surface, so the first-run
// flow never asks a user to sign in before a Station exists.

export type AuthGateStage = 'station_setup' | 'auth';

export interface AuthGateInput {
  /** True once the first station_list round-trip has settled. */
  hydrated: boolean;
  /** The first registry load found no Station; adding one does not exit setup. */
  needsInitialSetup: boolean;
  /** True when at least one Station is registered locally. */
  hasStation: boolean;
  /** True when the install already holds at least one signed-in account. */
  hasAccounts: boolean;
  /**
   * Set when the user explicitly leaves first-run Station setup via the
   * "continue to sign in" action. Session-only; a fresh launch re-derives the
   * stage from hasAccounts/hasStation instead.
   */
  proceeded: boolean;
}

/**
 * Resolve which top-level surface the auth card must present.
 */
export function resolveAuthGateStage(input: AuthGateInput): AuthGateStage {
  if (!input.hydrated) return 'station_setup';
  if (input.hasAccounts) return 'auth';
  if (!input.hasStation || (input.needsInitialSetup && !input.proceeded)) return 'station_setup';
  return 'auth';
}
