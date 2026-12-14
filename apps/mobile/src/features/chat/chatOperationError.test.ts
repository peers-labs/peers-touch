import { describe, expect, it } from 'vitest';

import { MobileMutationAdmissionError } from '../../runtimes/mutationAdmission';
import { chatOperationFailureText, CHAT_SEND_WRITE_BLOCKED_KEY } from './chatOperationError';

const t = (key: string) => ({
  [CHAT_SEND_WRITE_BLOCKED_KEY]: 'Write blocked copy',
  'mobile.auth.errorGeneric': 'Generic error',
  'mobile.recovery.writeRevocation.body': 'Recovery body',
} as Record<string, string>)[key] ?? key;

describe('chatOperationFailureText', () => {
  it('translates mutation admission errors to the send-blocked copy', () => {
    const text = chatOperationFailureText(new MobileMutationAdmissionError('recovery_projection_blocked'), t);
    expect(text).toBe('Write blocked copy');
    expect(text).not.toContain('mobile.recovery.writeRevocation');
  });

  it('translates raw locale-key errors from native boundaries', () => {
    expect(chatOperationFailureText(new Error('mobile.recovery.writeRevocation.body'), t))
      .toBe('Recovery body');
  });

  it('preserves ordinary transport text and falls back for empty errors', () => {
    expect(chatOperationFailureText(new Error('network timeout'), t)).toBe('network timeout');
    expect(chatOperationFailureText(new Error(''), t)).toBe('Generic error');
    expect(chatOperationFailureText(null, t)).toBe('Generic error');
  });
});
