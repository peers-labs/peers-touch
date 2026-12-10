// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { aiError } from './ai';

describe('aiError', () => {
  it('translates a typed Station locale key for expired credentials', () => {
    const error = { response: { status: 401, data: { error: 'error.providerCredentialExpired' } } };
    const message = aiError(error);
    expect(message).toMatch(/credential/i);
    expect(message).not.toBe('error.providerCredentialExpired');
  });

  it('translates plugin credential rejection keys', () => {
    const error = { response: { status: 401, data: { error: 'error.providerCredentialRejected' } } };
    expect(aiError(error)).toMatch(/credential/i);
  });

  it('leaves plain (non-key) backend messages unchanged', () => {
    expect(aiError(new Error('provider not found'))).toBe('provider not found');
  });

  it('keeps the 409 conflict localization', () => {
    expect(aiError({ response: { status: 409 } })).toBeTruthy();
  });
});
