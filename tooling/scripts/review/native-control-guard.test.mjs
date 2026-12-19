import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from './native-control-guard.mjs';

test('native control inventory matches the ratcheted approved set', () => {
  const result = evaluate();
  assert.deepEqual(result.unknown, [], `unapproved native controls: ${JSON.stringify(result.unknown)}`);
  assert.deepEqual(result.countMismatch, [], `count drift: ${JSON.stringify(result.countMismatch)}`);
  assert.deepEqual(result.unused, [], `stale approved entries: ${JSON.stringify(result.unused)}`);
  assert.ok(result.totalControls > 0, 'inventory should detect the known controls');
});
