import { describe, expect, it } from 'vitest';
import { readToolExecutionFailure } from './toolExecutionFailure';

const result = JSON.stringify({
  ok: false, toolName: 'local_file_write', callId: 'call-1',
  failure: {
    code: 'CLIENT_CAPABILITY_EXECUTION_FAILED',
    message: "parent 'docs' is a file; choose another directory",
    recovery_hint: 'Choose a writable regular file in the workspace.',
  },
});

describe('original tool failure', () => {
  it('reads proto-defined failure reason and recovery from the original envelope', () => {
    expect(readToolExecutionFailure(result, 'local_file_write', 'call-1')).toMatchObject({
      code: 'CLIENT_CAPABILITY_EXECUTION_FAILED',
      message: "parent 'docs' is a file; choose another directory",
      recoveryHint: 'Choose a writable regular file in the workspace.',
    });
  });
  it('refuses another tool or call and arbitrary unstructured errors', () => {
    expect(readToolExecutionFailure(result, 'local_file_edit', 'call-1')).toBeUndefined();
    expect(readToolExecutionFailure(result, 'local_file_write', 'other')).toBeUndefined();
    expect(readToolExecutionFailure('{"error":"bad"}', 'local_file_write', 'call-1')).toBeUndefined();
    expect(readToolExecutionFailure('{', 'local_file_write', 'call-1')).toBeUndefined();
  });
  it('keeps rendering bounded and rejects unsupported contract members', () => {
    const envelope = JSON.parse(result);
    envelope.failure.message = 'x'.repeat(2001);
    expect(readToolExecutionFailure(JSON.stringify(envelope), 'local_file_write', 'call-1')).toBeUndefined();
    envelope.failure.message = 'reason';
    envelope.failure.automaticCommand = 'overwrite';
    expect(readToolExecutionFailure(JSON.stringify(envelope), 'local_file_write', 'call-1')).toBeUndefined();
  });
});
