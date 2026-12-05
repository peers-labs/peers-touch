// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown, findMarkdownMentions, type MarkdownMention } from '../src/markdown';

describe('Markdown receipt-bound mention links', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  function render(content: string, mentions?: readonly MarkdownMention[]) {
    act(() => root.render(<Markdown content={content} mentions={mentions} />));
    return container;
  }

  it('links only tokens backed by a real receipt and opens the same owner on click', () => {
    const onOpen = vi.fn();
    const view = render('结果文件 purchase-6af5d36066.txt 已核对，另一个 unknown.txt 不在本轮。', [
      { token: 'purchase-6af5d36066.txt', title: '打开 purchase-6af5d36066.txt', href: 'computer:///purchase-6af5d36066.txt', onOpen },
    ]);
    const links = [...view.querySelectorAll('a')];
    expect(links).toHaveLength(1);
    const link = links[0];
    expect(link.textContent).toBe('purchase-6af5d36066.txt');
    expect(link.getAttribute('href')).toBe('computer:///purchase-6af5d36066.txt');
    expect(view.textContent).toContain('unknown.txt 不在本轮');
    act(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('never turns unmatched plain file names into links', () => {
    const view = render('仅文本 brief.md 与 catalog/purchase.txt，没有任何凭证。');
    expect(view.querySelectorAll('a')).toHaveLength(0);
  });

  it('opens an existing local Markdown link through its exact receipt', () => {
    const onOpen = vi.fn();
    const view = render('已核对 [采购文件](purchase.txt)。', [
      { token: 'purchase.txt', title: 'purchase.txt', href: 'peers-touch://workspace/read?path=purchase.txt', onOpen },
    ]);
    const link = view.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('peers-touch://workspace/read?path=purchase.txt');
    expect(link.textContent).toBe('采购文件');
    act(() => link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(view.querySelector('a a')).toBeNull();
  });

  it('reuses one link for repeated tokens and keeps normal http links on their owner', () => {
    const onOpen = vi.fn();
    const onOpenLink = vi.fn();
    act(() => root.render(
      <Markdown
        content="a.txt 与 a.txt，参考 [文档](https://example.test/a)"
        mentions={[{ token: 'a.txt', title: '打开 a.txt', href: 'computer:///a.txt', onOpen }]}
        onOpenLink={onOpenLink}
      />,
    ));
    const mentionLinks = container.querySelectorAll('a[data-pt-mention]');
    expect(mentionLinks).toHaveLength(2);
    const httpLink = container.querySelector('a[href="https://example.test/a"]') as HTMLAnchorElement;
    expect(httpLink).toBeTruthy();
    act(() => httpLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
    expect(onOpenLink).toHaveBeenCalledWith('https://example.test/a');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('cannot bind forged raw HTML to a receipt or nest links inside an existing link', () => {
    const onOpen = vi.fn();
    const view = render('<a data-pt-mention="0" onclick="evil()" href="https://example.test">x.txt</a>\n\n[x.txt](https://example.test)', [
      { token: 'x.txt', title: 'x', href: 'computer:///x.txt', onOpen },
    ]);
    expect(view.querySelector('a[data-pt-mention="0"]')).toBeNull();
    expect([...view.querySelectorAll('a[data-pt-mention]')].every(link =>
      link.getAttribute('href') === 'computer:///x.txt')).toBe(true);
    expect(view.querySelector('a a')).toBeNull();
    expect(view.querySelector('[onclick]')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('preserves literal filename code spans, blocks, path boundaries, and Markdown punctuation', () => {
    const view = render('`x.txt`，**x.txt**；prefix-x.txt folder/x.txt x.txt.bak\n\n```text\nx.txt\n```', [
      { token: 'x.txt', title: 'x', href: 'computer:///x.txt', onOpen: vi.fn() },
    ]);
    expect(view.querySelectorAll('a[data-pt-mention]')).toHaveLength(2);
    expect(view.querySelector('code a')?.textContent).toBe('x.txt');
    expect(view.querySelector('strong a')?.textContent).toBe('x.txt');
    expect(view.textContent).toContain('prefix-x.txt folder/x.txt x.txt.bak');
  });

  it('ignores empty/oversized tokens and leaves ambiguous basenames unresolved', () => {
    const view = render('x.txt', [
      { token: '', title: '', href: 'computer:///empty', onOpen: vi.fn() },
      { token: 'x'.repeat(257), title: '', href: 'computer:///long', onOpen: vi.fn() },
      { token: 'x.txt', title: '', href: 'computer:///one/x.txt', onOpen: vi.fn() },
      { token: 'x.txt', title: '', href: 'computer:///two/x.txt', onOpen: vi.fn() },
    ]);
    expect(view.querySelectorAll('a')).toHaveLength(0);
    expect(view.textContent?.trim()).toBe('x.txt');
  });

  it('selects only rendered links, excluding filename substrings, code blocks and external labels', () => {
    const mentions = [{
      token: 'x.txt', title: 'x', href: 'peers-touch://workspace/read?path=x.txt', onOpen: vi.fn(),
    }];
    for (const content of ['prefix-x.txt folder/x.txt x.txt.bak', '```text\nx.txt\n```', '[x.txt](https://example.test)']) {
      expect(findMarkdownMentions(content, mentions)).toEqual([]);
      expect(render(content, mentions).querySelectorAll('a[data-pt-mention]')).toHaveLength(0);
    }
    expect(findMarkdownMentions('`x.txt` 与 [文件](x.txt)', mentions)).toEqual(mentions);
  });

  it('disambiguates duplicate names only through the exact full path', () => {
    const mentions = ['/one/x.txt', '/two/x.txt'].flatMap(path => ['x.txt', path].map(token => ({
      token, title: path, href: `peers-touch://workspace/read?path=${encodeURIComponent(path)}`, onOpen: vi.fn(),
    })));
    expect(findMarkdownMentions('x.txt 与 [文件](x.txt)', mentions)).toEqual([]);
    const selected = findMarkdownMentions('[文件](%2Fone%2Fx.txt)', mentions);
    expect(selected.map(item => item.title)).toEqual(['/one/x.txt']);
    expect(render('[文件](%2Fone%2Fx.txt)', mentions).querySelector('a')?.getAttribute('href')).toBe(selected[0].href);
  });
});
