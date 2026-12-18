/**
 * {@link Authorizer} implementations for the D22 event wrapper.
 *
 * The production bridge slice injects a Tauri-backed authorizer that calls the
 * Rust `event_policy` command. This module only provides:
 * - {@link denyAllAuthorizer}: the explicit fail-closed default/test double;
 * - {@link LocalReferenceAuthorizer}: an adapter over the framework-free TS
 *   policy mirror, intended for unit tests and pure-logic composition. It is
 *   NOT the runtime authority — the Rust kernel is.
 */
import { authorizeEventDecision, eventResourceName } from './eventPolicy';
import type {
  Authorizer,
  EventDecision,
  EventPolicyInput,
  EventSubscribeRequest,
} from './types';

/** Fail-closed authorizer: every request is denied without a real PDP. */
export const denyAllAuthorizer: Authorizer = {
  authorize(request: EventSubscribeRequest): EventDecision {
    let resource: string;
    try {
      resource = eventResourceName(request.event);
    } catch {
      resource = '';
    }
    return {
      allowed: false,
      projection: 'signal',
      reason: 'no-grant',
      resource,
    };
  },
};

/**
 * Adapts the pure TS policy mirror to the {@link Authorizer} seam. The policy
 * input (principal/trust/grants/consents) is bound per wrapper session.
 */
export class LocalReferenceAuthorizer implements Authorizer {
  private readonly policy: Omit<EventPolicyInput, 'event' | 'requestedProjection'>;

  constructor(policy: Omit<EventPolicyInput, 'event' | 'requestedProjection'>) {
    this.policy = policy;
  }

  authorize(request: EventSubscribeRequest): EventDecision {
    return authorizeEventDecision({
      ...this.policy,
      event: request.event,
      requestedProjection: request.projection,
    });
  }
}

/** Convenience factory for the common per-session local authorizer. */
export function createLocalReferenceAuthorizer(
  policy: Omit<EventPolicyInput, 'event' | 'requestedProjection'>,
): LocalReferenceAuthorizer {
  return new LocalReferenceAuthorizer(policy);
}
