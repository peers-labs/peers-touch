import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '../../store/chat';
import { projectConversationIndex } from './conversationIndexProjection';

const message = (id: string, role: ChatMessage['role'], content: string, turnId?: string): ChatMessage => (
  { id, role, content, turnId, timestamp: 1 }
);
describe('conversation task destinations', () => {
  it('preserves submitted prompt order and ignores tool/system events', () => {
    const entries = projectConversationIndex([
      message('system', 'system', 'policy'), message('first', 'user', 'first prompt', 'a'),
      message('tool', 'tool', 'tool log', 'a'), message('second', 'user', 'second prompt', 'b'),
      message('a-result', 'assistant', 'first result arrives later', 'a'),
      message('b-result', 'assistant', 'second result', 'b'),
    ], 'Attachment task');
    expect(entries).toEqual([
      { id: 'first', label: 'first prompt', description: 'first result arrives later' },
      { id: 'second', label: 'second prompt', description: 'second result' },
    ]);
  });
  it('uses original message identity for amended inputs sharing a Turn', () => {
    const entries = projectConversationIndex([
      message('first', 'user', 'first', 'shared'),
      { ...message('amendment', 'user', 'extra detail', 'shared'), deliveryStatus: 'amended' },
      message('result', 'assistant', 'combined answer', 'shared'),
    ], 'Attachment task');
    expect(entries.map(entry => entry.id)).toEqual(['first', 'amendment']);
    expect(entries[1].description).toBe('combined answer');
  });
  it('keeps blank prompts reachable and bounds huge preview text', () => {
    const entries = projectConversationIndex([
      message('blank', 'user', ''), message('answer', 'assistant', 'x'.repeat(100000)),
      message('long', 'user', 'y'.repeat(100000)),
    ], 'Attachment task');
    expect(entries[0].label).toBe('Attachment task');
    expect(entries[0].description).toHaveLength(300);
    expect(entries[1].label).toHaveLength(600);
  });
  it('does not attach an unmatched Turn result to a different prompt', () => {
    expect(projectConversationIndex([
      message('prompt', 'user', 'current', 'current'),
      message('old-result', 'assistant', 'old answer', 'old'),
    ], 'Attachment task')).toEqual([{ id: 'prompt', label: 'current' }]);
  });
});
