// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeToTokens } from 'shiki';
import { getUITokens } from '@peers-touch/ui-tokens';
import { CodeBlock } from '../src/content';
import { UIProvider } from '../src/provider';

vi.mock('shiki', async importOriginal => {
  const original = await importOriginal<typeof import('shiki')>();
  return { ...original, codeToTokens: vi.fn(original.codeToTokens) };
});

describe('CodeBlock original source after syntax highlighting', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.mocked(codeToTokens).mockClear();
    vi.stubGlobal('matchMedia', vi.fn((media: string) => ({
      media, matches: false,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function originalSource() {
    const code = container.querySelector('pre code')!;
    const copy = code.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.pt-line-number[aria-hidden="true"]').forEach(number => number.remove());
    return copy.textContent;
  }

  async function renderHighlighted(source: string, theme: 'light' | 'dark', language = 'text') {
    const highlighter = vi.mocked(codeToTokens);
    const callOffset = highlighter.mock.calls.length;
    await act(async () => root.render(
      <UIProvider theme={theme}>
        <CodeBlock code={source} language={language} label="Original source" lineNumbers />
      </UIProvider>,
    ));
    const matchingCall = () => highlighter.mock.calls.findIndex(([code, options], index) =>
      index >= callOffset && code === source && options.lang === language);
    await vi.waitFor(() => expect(
      matchingCall(),
    ).toBeGreaterThanOrEqual(0));
    await act(async () => {
      const index = matchingCall();
      const result = highlighter.mock.results[index];
      if (result.type !== 'return') throw new Error('Actual highlighter did not return');
      await result.value;
    });
  }

  function coloredTokens() {
    return Array.from(container.querySelectorAll<HTMLElement>('pre code span[style]'))
      .filter(token => token.style.color);
  }

  function luminance(color: string) {
    const values = color.startsWith('#')
      ? color.slice(1).match(/../g)!.map(value => parseInt(value, 16))
      : color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const channels = values.map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }

  it.each(['light', 'dark'] as const)('uses readable actual JSON syntax colors in %s', async theme => {
    const source = '{"name":"枫树","count":2}';
    await renderHighlighted(source, theme, 'json');
    const tokens = coloredTokens();
    expect(tokens.length).toBeGreaterThan(0);
    const background = luminance(getUITokens(theme).color.subtle);
    for (const token of tokens) {
      const foreground = luminance(token.style.color);
      const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      expect(ratio, `${theme} ${token.textContent}: ${token.style.color}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(codeToTokens).toHaveBeenLastCalledWith(source, {
      lang: 'json', theme: theme === 'dark' ? 'github-dark' : 'github-light',
    });
    expect(originalSource()).toBe(source);
  });

  it.each(['light', 'dark'] as const)('drops old colors while switching from %s', async initialTheme => {
    const source = '{\r\n  "name": "枫树", "count": 2\r\n}\r\n';
    await renderHighlighted(source, initialTheme, 'json');
    const previousColors = coloredTokens().map(token => token.style.color);
    const nextTheme = initialTheme === 'light' ? 'dark' : 'light';
    const engine = await vi.importActual<typeof import('shiki')>('shiki');
    const actual = await engine.codeToTokens(source, {
      lang: 'json', theme: nextTheme === 'dark' ? 'github-dark' : 'github-light',
    });
    let finish!: (value: typeof actual) => void;
    const pending = new Promise<typeof actual>(resolve => { finish = resolve; });
    vi.mocked(codeToTokens).mockReturnValueOnce(pending);
    await act(async () => root.render(
      <UIProvider theme={nextTheme}>
        <CodeBlock code={source} language="json" label="Original source" lineNumbers />
      </UIProvider>,
    ));
    expect(originalSource()).toBe(source);
    expect(coloredTokens()).toHaveLength(0);
    await act(async () => { finish(actual); await pending; });
    expect(originalSource()).toBe(source);
    expect(coloredTokens().map(token => token.style.color)).not.toEqual(previousColors);
  });

  it('ignores an old palette completion after the theme switches again', async () => {
    const source = '{"name":"maple","count":2}';
    await renderHighlighted(source, 'light', 'json');
    const engine = await vi.importActual<typeof import('shiki')>('shiki');
    const actual = await engine.codeToTokens(source, { lang: 'json', theme: 'github-dark' });
    let finish!: (value: typeof actual) => void;
    const pending = new Promise<typeof actual>(resolve => { finish = resolve; });
    vi.mocked(codeToTokens).mockReturnValueOnce(pending);
    await act(async () => root.render(
      <UIProvider theme="dark"><CodeBlock code={source} language="json" lineNumbers /></UIProvider>,
    ));
    expect(coloredTokens()).toHaveLength(0);
    await renderHighlighted(source, 'light', 'json');
    const currentColors = coloredTokens().map(token => token.style.color);
    expect(currentColors.length).toBeGreaterThan(0);
    await act(async () => { finish(actual); await pending; });
    expect(originalSource()).toBe(source);
    expect(coloredTokens().map(token => token.style.color)).toEqual(currentColors);
  });

  it('drops old syntax colors while the language changes', async () => {
    const source = '{"name":"maple","count":2}\r\n';
    await renderHighlighted(source, 'dark', 'json');
    const engine = await vi.importActual<typeof import('shiki')>('shiki');
    const actual = await engine.codeToTokens(source, { lang: 'text', theme: 'github-dark' });
    let finish!: (value: typeof actual) => void;
    const pending = new Promise<typeof actual>(resolve => { finish = resolve; });
    vi.mocked(codeToTokens).mockReturnValueOnce(pending);
    await act(async () => root.render(
      <UIProvider theme="dark"><CodeBlock code={source} language="text" lineNumbers /></UIProvider>,
    ));
    expect(originalSource()).toBe(source);
    expect(coloredTokens()).toHaveLength(0);
    await act(async () => { finish(actual); await pending; });
    expect(originalSource()).toBe(source);
    expect(coloredTokens()).toHaveLength(0);
    expect(codeToTokens).toHaveBeenLastCalledWith(source, { lang: 'text', theme: 'github-dark' });
  });

  it.each(['light', 'dark'] as const)('preserves the actual CSV CRLF source in %s', async theme => {
    const source = 'label,count\r\n"maple,10709577db9b",2\r\n';
    await renderHighlighted(source, theme);
    expect(originalSource()).toBe(source);
    expect(container.querySelectorAll('.pt-code-line')).toHaveLength(3);
    expect(container.querySelectorAll('.pt-line-number')).toHaveLength(3);
  });

  it('preserves mixed LF/CRLF, empty lines, tabs, Unicode and trailing spaces', async () => {
    const source = '\tα  \r\n\r\nβ\nω  \r\n';
    await renderHighlighted(source, 'light');
    expect(originalSource()).toBe(source);
  });

  it('keeps a lone CR inside the original line', async () => {
    const source = 'alpha\rbeta\r';
    await renderHighlighted(source, 'light');
    expect(originalSource()).toBe(source);
    expect(container.querySelectorAll('.pt-code-line')).toHaveLength(1);
  });

  it('keeps syntax colors when the source changes and excludes stale highlighted tokens', async () => {
    await renderHighlighted('{"first":1}', 'light', 'json');
    const source = '{\r\n  "second": 2\r\n}\r\n';
    await renderHighlighted(source, 'dark', 'json');
    expect(originalSource()).toBe(source);
    expect(originalSource()).not.toContain('first');
    expect(container.querySelector('pre code span[style]')).not.toBeNull();
  });
});
