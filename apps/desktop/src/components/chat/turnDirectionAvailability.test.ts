import { describe, expect, it } from 'vitest';
import type { TurnDirectionProjection } from '../../store/chatTurnDirections';
import {
  getTurnDirectionAvailability,
  isTurnDirectionControlVisible,
} from './turnDirectionAvailability';

function record(overrides: Partial<TurnDirectionProjection> = {}): TurnDirectionProjection {
  return {
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    phase: 'ready',
    active: true,
    submitting: false,
    response: { boundaryState: 'running_tool' } as TurnDirectionProjection['response'],
    ...overrides,
  };
}

const baseInput = {
  hydrated: true,
  hasLocalAttachments: false,
  hasReferences: false,
  text: 'make the answer shorter',
};

describe('isTurnDirectionControlVisible', () => {
  it('is hidden without a record', () => {
    expect(isTurnDirectionControlVisible(undefined)).toBe(false);
  });

  it('is visible for an active record at an open boundary', () => {
    expect(isTurnDirectionControlVisible(record())).toBe(true);
  });

  it('is visible for retry text even when the boundary closed', () => {
    expect(isTurnDirectionControlVisible(record({
      active: false,
      retryText: 'original',
      response: { boundaryState: 'unavailable' } as TurnDirectionProjection['response'],
    }))).toBe(true);
  });

  it('is hidden for an inactive unavailable-boundary record without retry text', () => {
    expect(isTurnDirectionControlVisible(record({
      active: false,
      response: { boundaryState: 'unavailable' } as TurnDirectionProjection['response'],
    }))).toBe(false);
  });
});

describe('getTurnDirectionAvailability', () => {
  it('allows a hydrated text-only steer at a running_tool boundary', () => {
    expect(getTurnDirectionAvailability({ record: record(), ...baseInput })).toBeUndefined();
  });

  it('allows steer at the settled boundary', () => {
    expect(getTurnDirectionAvailability({
      record: record({ response: { boundaryState: 'settled' } as TurnDirectionProjection['response'] }),
      ...baseInput,
    })).toBeUndefined();
  });

  it('is undefined when the control is hidden (no actionable record)', () => {
    expect(getTurnDirectionAvailability({
      record: record({
        active: false,
        response: { boundaryState: 'unavailable' } as TurnDirectionProjection['response'],
      }),
      ...baseInput,
    })).toBeUndefined();
  });

  it('blocks before hydration', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, hydrated: false,
    })).toBe('chat.direction.restoring');
  });

  it('blocks local attachment drafts', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, hasLocalAttachments: true,
    })).toBe('chat.direction.textOnly');
  });

  it('blocks persisted composer references', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, hasReferences: true,
    })).toBe('chat.direction.textOnly');
  });

  it('blocks blank text', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, text: '   ',
    })).toBe('chat.direction.inputRequired');
  });

  it('blocks text above 16 KB', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, text: 'x'.repeat(16 * 1024 + 1),
    })).toBe('chat.direction.tooLong');
  });

  it('allows exactly 16 KB', () => {
    expect(getTurnDirectionAvailability({
      record: record(), ...baseInput, text: 'x'.repeat(16 * 1024),
    })).toBeUndefined();
  });

  it('blocks while a submission is in flight', () => {
    expect(getTurnDirectionAvailability({
      record: record({ submitting: true }), ...baseInput,
    })).toBe('chat.direction.submitting');
  });

  it('blocks while boundary state is still loading', () => {
    expect(getTurnDirectionAvailability({
      record: record({ phase: 'loading' }), ...baseInput,
    })).toBe('chat.direction.boundaryLoading');
  });

  it('blocks when the boundary is closed', () => {
    expect(getTurnDirectionAvailability({
      record: record({
        response: { boundaryState: 'unavailable' } as TurnDirectionProjection['response'],
      }),
      ...baseInput,
    })).toBe('chat.direction.boundaryClosed');
  });

  it('allows re-submitting the retained original adjustment text', () => {
    expect(getTurnDirectionAvailability({
      record: record({ phase: 'loading', retryText: baseInput.text }),
      ...baseInput,
    })).toBeUndefined();
  });
});
