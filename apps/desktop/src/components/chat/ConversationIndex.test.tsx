import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationIndex, UIProvider } from '@peers-touch/ui';

const render = (count: number) => renderToStaticMarkup(
  <UIProvider><ConversationIndex
    items={Array.from({ length: count }, (_, index) => ({ id: String(index), label: `Prompt ${index}` }))}
    activeId={String(count - 1)} onNavigate={() => undefined}
    label="Locate task" listLabel="Task list" />
  </UIProvider>,
);
describe('bounded conversation index rendering', () => {
  it('never mounts the full task list or one tick per task at rest', () => {
    const html = render(2000);
    expect(html.match(/class="pt-conversation-index-tick"/g)).toHaveLength(24);
    expect(html).not.toContain('role="option"');
    expect(html).toContain('aria-valuemax="2000"');
    expect(html).toContain('data-current="true"');
  });
  it('keeps a single task keyboard reachable without invalid geometry', () => {
    const html = render(1);
    expect(html).toContain('aria-valuenow="1"');
    expect(html).toContain('--pt-index-height:36px');
    expect(html).not.toMatch(/NaN|Infinity/);
  });
  it('omits navigation for an empty conversation', () => {
    expect(render(0)).not.toContain('data-pt-conversation-index');
  });
});
