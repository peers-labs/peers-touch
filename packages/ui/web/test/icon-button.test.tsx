// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconButton } from '../src/actions';

describe('IconButton semantic appearance', () => {
  it.each(['control', 'identity', 'composer'] as const)('retains %s through the Button boundary', appearance => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(createElement(IconButton, {
      actionId: 'fixture.send', iconId: 'send', label: 'Send', appearance,
    }));
    const button = host.querySelector('button')!;
    expect(button.dataset.appearance).toBe(appearance);
    expect(button.classList.contains('pt-icon-button')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Send');
  });

  it('defaults to control without a data-attribute override', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(createElement(IconButton, {
      actionId: 'fixture.default', iconId: 'send', label: 'Send',
    }));
    expect(host.querySelector('button')!.dataset.appearance).toBe('control');
  });
});
