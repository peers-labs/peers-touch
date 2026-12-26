import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACCESS_GATE_TYPE_AUTH_LOGIN,
  ACCESS_GATE_TYPE_DEVICE_APPROVAL,
  STATION_ACCESS_ATTEMPT_EXPIRED,
  STATION_ACCESS_IDENTITY_MISMATCH,
  STATION_ACCESS_UNKNOWN_GATE,
  advertisedCredentialChoices,
  cancelStationAccessAttempt,
  forgetRememberedLoginAccount,
  getStationAccessDecision,
  isCustomGate,
  isDeviceApprovalGate,
  isDeviceTrustGate,
  isSchemaDrivenGate,
  isTermsAcceptanceGate,
  normalizeDecision,
  parseGateFields,
  registerOAuthAccessGrantFinalizer,
  stationAccessError,
  stationAccessFailureOutcome,
  submitStationInviteCodeGate,
  submitStationLoginGate,
  type AccessGate,
  type AccessGateAction,
} from './authSession';
import {
  accessCancel,
  accessDecision,
  accessSubmit,
  getSecureStorageValue,
  removeSecureStorageValue,
  setSecureStorageValue,
} from '../../services/mobileCommands';

const TEST_PASSWORD = '1';

vi.mock('../../services/mobileCommands', () => ({
  accessCancel: vi.fn(),
  accessDecision: vi.fn(),
  accessStart: vi.fn(),
  accessSubmit: vi.fn(),
  getSecureStorageValue: vi.fn(),
  removeSecureStorageValue: vi.fn(),
  setSecureStorageValue: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('remembered account removal', () => {
  const historyKey = 'peers-touch.mobile.auth-accounts.v1.station-a';
  const station = { stationPeerId: 'station-a', stationUrl: 'https://station.example' };
  const alice = { ...station, email: 'Alice@example.test', ptid: 'alice', lastUsedAt: 2, displayName: 'Alice' };
  const bob = { ...station, email: 'bob@example.test', ptid: 'bob', lastUsedAt: 1, displayName: 'Bob' };

  it('updates only the selected Station and removes all case variants of the selected email', async () => {
    vi.mocked(getSecureStorageValue).mockResolvedValueOnce(JSON.stringify([
      alice, bob, { ...alice, email: 'alice@example.test' },
    ]));
    await forgetRememberedLoginAccount('station-a', ' alice@example.test ');

    expect(getSecureStorageValue).toHaveBeenCalledExactlyOnceWith(historyKey);
    expect(setSecureStorageValue).toHaveBeenCalledExactlyOnceWith(historyKey, expect.any(String));
    const stored = vi.mocked(setSecureStorageValue).mock.calls[0][1];
    expect(JSON.parse(stored)).toEqual([bob]);
  });

  it('removes the history key when its last account is forgotten', async () => {
    vi.mocked(getSecureStorageValue).mockResolvedValueOnce(JSON.stringify([alice]));
    await forgetRememberedLoginAccount('station-a', alice.email);

    expect(removeSecureStorageValue).toHaveBeenLastCalledWith(historyKey);
    expect(setSecureStorageValue).not.toHaveBeenCalled();
  });
});

describe('schema-driven Station access gates', () => {
  it('preserves a native rejection message and structured error fields', () => {
    const native = {
      code: 'MOBILE_STATION_TRANSPORT',
      message: 'mobile.auth.accessGateStationRejected:401',
      details: { status: 401 },
    };
    expect(stationAccessError(native)).toMatchObject({
      message: native.message,
      code: native.code,
      details: native.details,
      cause: native,
    });
  });

  it('normalizes only valid Station-authored field descriptors', () => {
    expect(parseGateFields({
      gateId: 'terms',
      type: 'ACCESS_GATE_TYPE_TERMS_ACCEPTANCE',
      state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
      alternativeActions: [],
      actionId: 'terms.accept',
      schemaRevision: 1,
      schemaDigest: 'a'.repeat(64),
      inputSchemaJson: JSON.stringify({
        fields: [
          {
            name: 'accepted',
            type: 'CHECKBOX',
            label: 'Accept policy',
            required: true,
          },
          {
            name: 'region',
            type: 'select',
            options: ['us', { value: 'eu', label: 'Europe' }, { label: 'invalid' }],
          },
          { name: '', type: 'text' },
          null,
        ],
      }),
    })).toEqual([
      {
        name: 'accepted',
        type: 'checkbox',
        label: 'Accept policy',
        required: true,
      },
      {
        name: 'region',
        type: 'select',
        options: [{ value: 'us' }, { value: 'eu', label: 'Europe' }],
      },
    ]);
  });

  it('recognizes numeric and string terms, device, and custom gate types', () => {
    expect(isTermsAcceptanceGate(gate(8))).toBe(true);
    expect(isTermsAcceptanceGate(gate('ACCESS_GATE_TYPE_TERMS_ACCEPTANCE'))).toBe(true);
    expect(isDeviceTrustGate(gate(6))).toBe(true);
    expect(isDeviceTrustGate(gate('ACCESS_GATE_TYPE_DEVICE_TRUST'))).toBe(true);
    expect(isCustomGate(gate(100))).toBe(true);
    expect(isCustomGate(gate('ACCESS_GATE_TYPE_CUSTOM'))).toBe(true);
    expect(isSchemaDrivenGate(gate('ACCESS_GATE_TYPE_AUTH_LOGIN'))).toBe(false);
  });
});

describe('device approval gate recognition', () => {
  it('matches the numeric enum and the protojson string name', () => {
    expect(isDeviceApprovalGate(gate(ACCESS_GATE_TYPE_DEVICE_APPROVAL))).toBe(true);
    expect(isDeviceApprovalGate(gate('ACCESS_GATE_TYPE_DEVICE_APPROVAL'))).toBe(true);
  });

  it('does not match unrelated gate types', () => {
    expect(isDeviceApprovalGate(gate(ACCESS_GATE_TYPE_AUTH_LOGIN))).toBe(false);
    expect(isDeviceApprovalGate(gate('ACCESS_GATE_TYPE_CUSTOM'))).toBe(false);
    expect(isDeviceApprovalGate(undefined)).toBe(false);
  });

  it('is a known gate, so an action-required decision is not an unknown-gate failure', () => {
    const decision = normalizeDecision({
      state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
      attempt_id: 'attempt-approval',
      current_gate_id: 'device.approval',
      gates: [{
        gate_id: 'device.approval',
        type: 'ACCESS_GATE_TYPE_DEVICE_APPROVAL',
        state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
      }],
    });
    expect(stationAccessFailureOutcome(decision, 100)).toBeNull();
  });
});

describe('Station-advertised credential actions', () => {
  it('normalizes snake_case Station actions and camelCase Rust projections', () => {
    const decision = normalizeDecision({
      state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
      attempt_id: 'attempt-1',
      current_gate_id: 'auth.login',
      gates: [
        {
          gate_id: 'auth.login',
          type: 'ACCESS_GATE_TYPE_AUTH_LOGIN',
          state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
          alternative_actions: [
            {
              action_id: 'auth.password',
              type: 2,
              submit_action: 'submit_login',
              schema_revision: 1,
              schema_digest: 'a'.repeat(64),
            },
            {
              action_id: 'future.credential',
              type: 100,
              submit_action: 'future_action',
              schema_revision: 1,
              schema_digest: 'b'.repeat(64),
            },
          ],
        },
        {
          gateId: 'auth.login.camel',
          gateType: 2,
          state: 2,
          alternativeActions: [{
            actionId: 'auth.oauth',
            actionType: 'ACCESS_GATE_TYPE_AUTH_OAUTH',
            submitAction: 'start_oauth',
            schemaRevision: 1,
            schemaDigest: 'c'.repeat(64),
          }],
        },
      ],
    });

    expect(decision.gates[0].alternativeActions).toEqual([
      {
        actionId: 'auth.password',
        type: 2,
        submitAction: 'submit_login',
        schemaRevision: 1,
        schemaDigest: 'a'.repeat(64),
      },
      {
        actionId: 'future.credential',
        type: 100,
        submitAction: 'future_action',
        schemaRevision: 1,
        schemaDigest: 'b'.repeat(64),
      },
    ]);
    expect(decision.gates[1].type).toBe(2);
    expect(decision.gates[1].alternativeActions).toEqual([{
      actionId: 'auth.oauth',
      type: 'ACCESS_GATE_TYPE_AUTH_OAUTH',
      submitAction: 'start_oauth',
      schemaRevision: 1,
      schemaDigest: 'c'.repeat(64),
    }]);
  });

  it('submits password credentials through the native schema-bound action', async () => {
    vi.mocked(accessSubmit).mockResolvedValue({
      decision: {
        state: 'ACCESS_DECISION_STATE_GRANTED',
        attemptId: 'attempt-1',
        currentGateId: '',
        accessGrantId: 'grant-1',
        gates: [],
        message: '',
      },
      session: {
        sessionId: 'session-1',
        actorPtid: 'ptid:alice',
        deviceId: 'device-1',
        lifecycleGeneration: 1,
        expiresAt: '2030-01-01T00:00:00Z',
      },
    });
    const loginGate = gate('ACCESS_GATE_TYPE_AUTH_LOGIN');
    loginGate.gateId = 'auth.login';
    loginGate.actionId = 'auth.password';

    await expect(submitStationLoginGate({
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example/',
      attemptId: 'attempt-1',
      gate: loginGate,
      email: 'alice@example.test',
      password: TEST_PASSWORD,
      submissionId: 'submission-1',
    })).resolves.toMatchObject({
      decision: { state: 'ACCESS_DECISION_STATE_GRANTED' },
      session: { actorPtid: 'ptid:alice' },
    });

    expect(accessSubmit).toHaveBeenCalledWith({
      stationOrigin: 'https://station.example',
      stationPeerId: 'station-peer',
      attemptId: 'attempt-1',
      gateId: 'auth.login',
      gateType: ACCESS_GATE_TYPE_AUTH_LOGIN,
      actionId: 'auth.password',
      schemaRevision: 1,
      schemaDigest: 'a'.repeat(64),
      submissionId: 'submission-1',
      input: {
        kind: 'login',
        email: 'alice@example.test',
        password: TEST_PASSWORD,
      },
    });
    expect(JSON.stringify((await vi.mocked(accessSubmit).mock.results[0].value))).not.toContain(
      'accessToken',
    );
  });

  it('reuses a generated submission identity after a lost response', async () => {
    vi.mocked(accessSubmit)
      .mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({
        decision: {
          state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
          attemptId: 'attempt-retry',
          currentGateId: 'terms.acceptance',
          accessGrantId: '',
          gates: [{
            gateId: 'terms.acceptance',
            gateType: 'ACCESS_GATE_TYPE_TERMS_ACCEPTANCE',
            state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
            title: '',
            description: '',
            blockingReason: '',
            submitAction: '',
            inputSchemaJson: '',
            alternativeActions: [],
            actionId: 'terms.accept',
            schemaRevision: 1,
            schemaDigest: 'b'.repeat(64),
          }],
          message: '',
        },
      });
    const loginGate = gate('ACCESS_GATE_TYPE_AUTH_LOGIN');
    loginGate.gateId = 'auth.login';
    loginGate.actionId = 'auth.password';
    const input = {
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example',
      attemptId: 'attempt-retry',
      gate: loginGate,
      email: 'alice@example.test',
      password: TEST_PASSWORD,
    };

    await expect(submitStationLoginGate(input)).rejects.toThrow('response lost');
    await expect(submitStationLoginGate(input)).resolves.toMatchObject({
      decision: {
        state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
        attemptId: 'attempt-retry',
      },
      session: null,
    });

    const firstSubmissionId = vi.mocked(accessSubmit).mock.calls[0][0].submissionId;
    const secondSubmissionId = vi.mocked(accessSubmit).mock.calls[1][0].submissionId;
    expect(firstSubmissionId).toBeTruthy();
    expect(secondSubmissionId).toBe(firstSubmissionId);
  });

  it('projects only exact supported advertisements into credential choices', () => {
    expect(advertisedCredentialChoices(gate(
      'ACCESS_GATE_TYPE_AUTH_LOGIN',
      [
        action('auth.password', 'ACCESS_GATE_TYPE_AUTH_LOGIN', 'submit_login'),
        action('auth.oauth', 9, 'start_oauth'),
        action('future.credential', 100, 'future_action'),
      ],
    ))).toEqual({ emailPassword: true, oauth: true });

    expect(advertisedCredentialChoices(gate(
      2,
      [
        action('auth.oauth', 9, 'wrong_transport'),
        action('future.credential', 100, 'future_action'),
      ],
    ))).toEqual({ emailPassword: false, oauth: false });
    expect(advertisedCredentialChoices(gate(2))).toEqual({
      emailPassword: false,
      oauth: false,
    });
  });
});

describe('canonical Station access failure outcomes', () => {
  it('classifies unknown gates, identity mismatch, and attempt expiry', () => {
    const unsupported = normalizeDecision({
      state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
      attempt_id: 'attempt-unsupported',
      current_gate_id: 'future.gate',
      gates: [{
        gate_id: 'future.gate',
        type: 'ACCESS_GATE_TYPE_FUTURE',
        state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
      }],
    });
    expect(stationAccessFailureOutcome(unsupported, 100)).toBe(
      STATION_ACCESS_UNKNOWN_GATE,
    );

    const expired = normalizeDecision({
      state: 'ACCESS_DECISION_STATE_PENDING',
      attempt_id: 'attempt-expired',
      expires_at_unix_ms: 100,
      gates: [],
    });
    expect(stationAccessFailureOutcome(expired, 100)).toBe(
      STATION_ACCESS_ATTEMPT_EXPIRED,
    );

    expect(stationAccessError(new Error('station_identity_mismatch'))).toMatchObject({
      code: STATION_ACCESS_IDENTITY_MISMATCH,
      message: 'mobile.auth.stationIdentityMismatch',
    });
  });

  it('rejects unsupported Station gates before projecting them to the UI', async () => {
    vi.mocked(accessDecision).mockResolvedValue({
      decision: {
        state: 'ACCESS_DECISION_STATE_ACTION_REQUIRED',
        attemptId: 'attempt-1',
        currentGateId: 'future.gate',
        accessGrantId: '',
        gates: [{
          gateId: 'future.gate',
          gateType: 'ACCESS_GATE_TYPE_FUTURE',
          state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
          title: '',
          description: '',
          blockingReason: '',
          submitAction: '',
          inputSchemaJson: '',
          alternativeActions: [],
          actionId: 'future.action',
          schemaRevision: 1,
          schemaDigest: 'a'.repeat(64),
        }],
        message: '',
      },
    });

    await expect(getStationAccessDecision({
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example',
      attemptId: 'attempt-1',
    })).rejects.toMatchObject({
      code: STATION_ACCESS_UNKNOWN_GATE,
      message: 'mobile.auth.unknownGate',
    });
  });
});

describe('Station access-attempt recovery transport', () => {
  it('refreshes the same attempt and preserves canonical snake_case decoding', async () => {
    vi.mocked(accessDecision).mockResolvedValue({
      decision: {
        state: 'ACCESS_DECISION_STATE_BLOCKED',
        attemptId: 'attempt-1',
        currentGateId: 'station.policy',
        accessGrantId: '',
        gates: [],
        message: '',
      },
    });

    await expect(getStationAccessDecision({
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example/',
      attemptId: 'attempt-1',
    })).resolves.toMatchObject({
      state: 'ACCESS_DECISION_STATE_BLOCKED',
      attemptId: 'attempt-1',
      currentGateId: 'station.policy',
    });
    expect(accessDecision).toHaveBeenCalledWith({
      stationOrigin: 'https://station.example',
      stationPeerId: 'station-peer',
      attemptId: 'attempt-1',
    });
  });

  it('rejects a refresh that returns a different Station attempt', async () => {
    vi.mocked(accessDecision).mockResolvedValue({
      decision: {
        state: 'ACCESS_DECISION_STATE_PENDING',
        attemptId: 'attempt-other',
        currentGateId: '',
        accessGrantId: '',
        gates: [],
        message: '',
      },
    });

    await expect(getStationAccessDecision({
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example',
      attemptId: 'attempt-1',
    })).rejects.toThrow('mobile.auth.gateAttemptMismatch');
  });

  it('finalizes native OAuth state when a refreshed decision becomes granted', async () => {
    const finalize = vi.fn().mockResolvedValue(undefined);
    const unregister = registerOAuthAccessGrantFinalizer(finalize);
    vi.mocked(accessDecision).mockResolvedValue({
      decision: {
        state: 'ACCESS_DECISION_STATE_GRANTED',
        attemptId: 'attempt-1',
        currentGateId: '',
        accessGrantId: 'grant-1',
        gates: [],
        message: '',
      },
    });

    try {
      await expect(getStationAccessDecision({
        stationPeerId: 'station-peer',
        stationUrl: 'https://station.example',
        attemptId: 'attempt-1',
      })).resolves.toMatchObject({
        state: 'ACCESS_DECISION_STATE_GRANTED',
        attemptId: 'attempt-1',
      });
      expect(finalize).toHaveBeenCalledOnce();
    } finally {
      unregister();
    }
  });

  it('cancels by exact attempt ID and accepts an idempotent false result', async () => {
    vi.mocked(accessCancel).mockResolvedValue(false);

    await expect(cancelStationAccessAttempt({
      stationPeerId: 'station-peer',
      stationUrl: 'https://station.example/',
      attemptId: 'attempt-1',
    })).resolves.toBe(false);
    expect(accessCancel).toHaveBeenCalledWith({
      stationOrigin: 'https://station.example',
      stationPeerId: 'station-peer',
      attemptId: 'attempt-1',
    });
  });
});

function gate(
  type: AccessGate['type'],
  alternativeActions: AccessGateAction[] = [],
): AccessGate {
  return {
    gateId: 'gate-id',
    type,
    state: 'ACCESS_GATE_STATE_ACTION_REQUIRED',
    alternativeActions,
    actionId: type === 2 || type === 'ACCESS_GATE_TYPE_AUTH_LOGIN'
      ? 'auth.password'
      : 'gate.action',
    schemaRevision: 1,
    schemaDigest: 'a'.repeat(64),
  };
}

function action(
  actionId: string,
  type: AccessGateAction['type'],
  submitAction: string,
): AccessGateAction {
  return {
    actionId,
    type,
    submitAction,
    schemaRevision: 1,
    schemaDigest: 'a'.repeat(64),
  };
}
