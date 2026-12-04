// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { ChatTextEditorSurface, type ChatTextEditorSurfaceProps } from './ChatTextEditorSurface';

let root: Root;
let container: HTMLDivElement;
const commit = vi.fn();
const cancel = vi.fn();
function render(props: Partial<ChatTextEditorSurfaceProps> = {}) {
  act(() => root.render(<UIProvider><ChatTextEditorSurface kind="group-name"
    label="Group name" editLabel="Edit name" value="Original" draft="Changed"
    editing canEdit actionId="chat.edit" onStart={() => {}} onDraftChange={() => {}}
    onCommit={commit} onCancel={cancel} {...props} /></UIProvider>));
}
function key(key: string, options: KeyboardEventInit = {}) {
  act(() => container.querySelector('input,textarea')?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...options })));
}
function blur() {
  act(() => container.querySelector('input,textarea')?.dispatchEvent(
    new FocusEvent('focusout', { bubbles: true })));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false, addEventListener() {}, removeEventListener() {},
  })));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
describe('Conversation field settlement', () => {
  it('cancels Escape without committing the following blur', () => {
    render();
    key('Escape');
    blur();
    expect(cancel).toHaveBeenCalledOnce();
    expect(commit).not.toHaveBeenCalled();
  });
  it('settles Enter and following blur once, then permits a new edit', () => {
    render();
    key('Enter');
    blur();
    expect(commit).toHaveBeenCalledOnce();
    render({ editing: false });
    render();
    blur();
    expect(commit).toHaveBeenCalledTimes(2);
  });
  it('preserves normal multiline Enter and commits modified Enter once', () => {
    render({ kind: 'description', maxLength: 300 });
    key('Enter');
    expect(commit).not.toHaveBeenCalled();
    key('Enter', { metaKey: true });
    blur();
    expect(commit).toHaveBeenCalledOnce();
  });
  it('does not settle Enter or Escape while composing text', () => {
    render();
    key('Enter', { isComposing: true });
    key('Escape', { isComposing: true });
    expect(commit).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });
  it('offers no edit action to a member or during persistence', () => {
    render({ editing: false, canEdit: false });
    expect(container.querySelector('button')).toBeNull();
    render({ editing: false, pending: true });
    expect(container.querySelector('button')).toBeNull();
    render({ editing: false });
    expect(container.querySelector('button')?.getAttribute('aria-label')).toBe('Edit name');
  });
});
