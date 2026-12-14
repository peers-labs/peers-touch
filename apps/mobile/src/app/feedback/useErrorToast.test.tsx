// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mobileFeedbackChannel } from './mobileFeedback';
import { useErrorToast } from './useErrorToast';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const seen: Array<{ message: unknown; tone?: string }> = [];
let unsubscribe: () => void;
let root: Root;
let container: HTMLDivElement;

function Harness({ error, tone }: { error: string | null; tone?: 'error' | 'warning' }) {
  useErrorToast(error, tone ? { tone } : undefined);
  return null;
}

function render(error: string | null, tone?: 'error' | 'warning') {
  act(() => {
    root.render(<Harness error={error} tone={tone} />);
  });
}

describe('useErrorToast', () => {
  beforeEach(() => {
    seen.length = 0;
    unsubscribe = mobileFeedbackChannel.notices.subscribe((event) => {
      seen.push(event as { message: unknown; tone?: string });
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    unsubscribe();
  });

  it('announces a new error through the global floating channel', () => {
    render(null);
    expect(seen).toHaveLength(0);
    render('send failed');
    expect(seen).toHaveLength(1);
    expect(seen[0].message).toBe('send failed');
    expect(seen[0].tone).toBe('danger');
  });

  it('does not re-announce the same persisted message but re-arms after clear', () => {
    render('boom');
    expect(seen).toHaveLength(1);
    render('boom');
    expect(seen).toHaveLength(1);
    render('');
    render('boom');
    expect(seen).toHaveLength(2);
  });

  it('routes warning tone through the warning channel', () => {
    render('careful', 'warning');
    expect(seen[0].tone).toBe('warning');
  });

  it('does not announce whitespace-only errors', () => {
    render('   ');
    expect(seen).toHaveLength(0);
  });
});
