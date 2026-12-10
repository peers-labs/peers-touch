// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DocumentReaderSurface, parseArtifactTable, type RenderOriginalHtmlPreview } from './DocumentReaderSurface';

let root: ReturnType<typeof createRoot>, container: HTMLDivElement;
const body = '<link rel="stylesheet" href="theme.css"><h1>Original page</h1><script>fetch("https://outside.invalid")</script>';
const resource = { path: 'theme.css', name: 'theme.css', mimeType: 'text/css', size: 17n,
  sha256: 'fixture', stationObjectRef: 'prototype:style' };
const bundle = { entryPath: 'index.html', sha256: 'fixture', resources: [resource] };
const resources = [{ resource, body: new TextEncoder().encode('h1{color:#32634a}') }];
const renderHtmlPreview: RenderOriginalHtmlPreview = (html, _bundle, dependencyResources) => {
  if (dependencyResources.length === 0) throw new Error('ARTIFACT_PREVIEW_DEPENDENCY_UNAVAILABLE');
  const css = new TextDecoder().decode(dependencyResources[0]!.body);
  const safeHtml = html.replace(/<script[\s\S]*?<\/script>/g, '');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'">${safeHtml}<style>${css}</style>`;
};
function mount(overrides = {}) {
  act(() => root.render(<DocumentReaderSurface body={body} name="index.html" language="html"
    bundle={bundle} resources={resources} renderHtmlPreview={renderHtmlPreview} t={key => key} markdown={text => text} {...overrides} />));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
it('renders captured CSS in an inert frame and switches to the exact source', () => {
  mount();
  const frame = container.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('');
  expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(frame.srcdoc).toContain('color:#32634a');
  expect(frame.srcdoc).not.toContain('<script>');
  expect(frame.srcdoc).toContain("default-src 'none'");
  act(() => [...container.querySelectorAll('button')].find(button => button.textContent === 'source')!.click());
  expect(container.querySelector('iframe')).toBeNull();
  expect(container.textContent).toContain(body);
});
it('keeps the original source readable when a dependency is missing', () => {
  mount({ resources: [] });
  expect(container.querySelector('iframe')).toBeNull();
  expect(container.textContent).toContain('htmlUnavailable');
  expect(container.textContent).toContain(body);
});
it('does not treat a ranged HTML read as a complete preview', () => {
  mount({ range: { byteOffset: 0, totalSize: 200, loading: false, onRead: vi.fn() } });
  expect(container.querySelector('iframe')).toBeNull();
  expect(container.querySelector('[data-pt-artifact-text-reader="source"]')).not.toBeNull();
});
it('parses quoted document cells without executing spreadsheet expressions', () => {
  expect(parseArtifactTable('name,value\r\n"line\nbreak","a,b"\r\nformula,=SUM(A1)\r\n', ','))
    .toEqual([['name', 'value'], ['line\nbreak', 'a,b'], ['formula', '=SUM(A1)']]);
  expect(() => parseArtifactTable('"closed"x', ',')).toThrow();
});
