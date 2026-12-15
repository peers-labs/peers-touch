// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { RequestIndex } from './RequestIndex';

const items = [
  { id: 'turn-1', label: 'First request' },
  { id: 'turn-2', label: 'Second request' },
  { id: 'turn-3', label: 'Third request' },
];

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

describe('RequestIndex desktop adapter', () => {
  it('forwards variant="piano" so the piano rail (not the default dots) renders', () => {
    const html = renderToStaticMarkup(
      <UIProvider>
        <RequestIndex
          items={items}
          activeId="turn-2"
          onNavigate={() => undefined}
          label="Requests"
          listLabel="Request list"
          placement="right"
          appearance="glass"
          variant="piano"
          navigateLabel="Jump"
          turnLabel={(n) => `Turn ${n}`}
          onWheelScroll={() => undefined}
        />
      </UIProvider>,
    );

    expect(html).toContain('data-variant="piano"');
    expect(html).toContain('pt-piano-rail');
    expect(html.match(/pt-piano-key/g)?.length).toBeGreaterThanOrEqual(items.length);
    // The active turn is committed through the shared activeId.
    expect(html).toContain('data-current="true"');
  });

  it('keeps the default dots rendering when no variant is supplied', () => {
    const html = renderToStaticMarkup(
      <UIProvider>
        <RequestIndex
          items={items}
          activeId="turn-1"
          onNavigate={() => undefined}
          label="Requests"
          listLabel="Request list"
        />
      </UIProvider>,
    );

    expect(html).not.toContain('pt-piano-rail');
    expect(html).toContain('pt-conversation-index-rail');
  });
});
