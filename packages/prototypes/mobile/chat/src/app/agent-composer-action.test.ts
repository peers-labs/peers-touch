import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconButton } from '@peers-touch/ui';

describe('Composer action public appearance', () => {
  it('retains the compact writing role and accessible action at the actual button', () => {
    const html = renderToStaticMarkup(createElement(IconButton, {
      actionId: 'send', label: '发送', iconId: 'send', appearance: 'composer', density: 'compact', emphasis: 'primary',
    }));
    expect(html).toContain('data-appearance="composer"');
    expect(html).toContain('data-density="compact"');
    expect(html).toContain('aria-label="发送"');
    expect(html).not.toContain('data-appearance="control"');
  });

  it('retains the unavailable reason and writing appearance without hiding the action', () => {
    const html = renderToStaticMarkup(createElement(IconButton, {
      actionId: 'send', label: '发送', iconId: 'send', appearance: 'composer', density: 'compact',
      availability: { kind: 'disabled', reason: '先输入你的请求。' },
    }));
    expect(html).toContain('data-appearance="composer"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('aria-describedby=');
    expect(html).toContain('先输入你的请求。');
  });
});
