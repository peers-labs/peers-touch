import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { DelegatedExecutionView } from './DelegatedExecutionView';

const fixture = vi.hoisted(() => {
  const message = (id: string, role: 'user' | 'assistant', content: string, seq: number) => ({
    message_id: id, conversation_id: 'original-child', turn_id: 'original-turn',
    role, content, seq, status: 'completed', created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
  });
  return {
    activeView: { type: 'delegatedExecution', messageId: 'parent-message' },
    delegatedExecution: {
      result: { childConversationId: 'original-child', childTurnId: 'original-turn', taskDescription: 'Read the batch' },
      messages: [
        message('original-input', 'user', 'Read the original batch', 1),
        message('first-assistant-leg', 'assistant', '', 2),
        message('original-final-leg', 'assistant', 'PO-ORIGINAL', 49),
        { ...message('foreign-final-leg', 'assistant', 'FOREIGN', 50), turn_id: 'foreign-turn' },
      ],
      loading: false, error: '', hasMore: false,
    },
  };
});
vi.mock('../../../store/portal', () => ({
  usePortalStore: (selector: (state: typeof fixture) => unknown) => selector(fixture),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./ToolDetailView', () => ({ ToolDetailView: () => null }));

describe('delegated execution original content identity', () => {
  it('keeps the stable folded row and exposes the actual input and final content owners', () => {
    const html = renderToStaticMarkup(<UIProvider><DelegatedExecutionView /></UIProvider>);
    expect(html).toContain('data-pt-agent-child-message="first-assistant-leg"');
    expect(html).toContain('data-pt-agent-child-content-message="original-input"');
    expect(html).toContain('data-pt-agent-child-content-message="original-final-leg"');
    expect(html).not.toContain('data-pt-agent-child-content-message="first-assistant-leg"');
    expect(html).toContain('Read the original batch');
    expect(html).toContain('PO-ORIGINAL');
    expect(html).not.toContain('foreign-final-leg');
    expect(html).not.toContain('FOREIGN');
  });
});
