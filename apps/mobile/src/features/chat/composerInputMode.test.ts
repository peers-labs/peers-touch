import { describe, expect, it } from 'vitest';

import {
  composerInputModeReducer,
  initialComposerInputMode,
} from './composerInputMode';

describe('composerInputModeReducer', () => {
  it('starts in text mode', () => {
    expect(initialComposerInputMode).toBe('text');
  });

  it('switches text -> recording on start', () => {
    expect(composerInputModeReducer('text', { type: 'start' })).toBe('recording');
  });

  it('returns to text on cancel, send and terminal reset', () => {
    expect(composerInputModeReducer('recording', { type: 'cancel' })).toBe('text');
    expect(composerInputModeReducer('recording', { type: 'send' })).toBe('text');
    expect(composerInputModeReducer('recording', { type: 'reset' })).toBe('text');
  });

  it('is idempotent for start while already recording', () => {
    expect(composerInputModeReducer('recording', { type: 'start' })).toBe('recording');
  });
});
