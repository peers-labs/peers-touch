import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Tree, UIProvider } from '@peers-touch/ui';
import { AgentProfileNavigation, type AgentProfileSection } from './AgentProfileNavigation';
import { AgentRosterRow } from './AgentRosterRow';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(content: ReactNode) {
  return act(async () => root.render(<UIProvider>{content}</UIProvider>));
}

function keyDown(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  document.activeElement?.dispatchEvent(event);
  return event;
}

it('moves focus and replaces the labelled Profile panel with arrow and boundary keys', async () => {
  const sections = {
    identity: { label: 'Identity', content: <input aria-label="Document" /> },
    extensions: { label: 'Extensions', content: <button>Bind extension</button> },
  };
  function Profile({ revealExtensions }: { revealExtensions?: boolean }) {
    const [section, setSection] = useState<AgentProfileSection>('identity');
    return <AgentProfileNavigation label="Profile sections" sections={sections}
      value={revealExtensions ? 'extensions' : section} onValueChange={setSection} />;
  }

  await render(<Profile />);
  const list = host.querySelector('[role=tablist]')!;
  const tabs = list.querySelectorAll<HTMLButtonElement>('[role=tab]');
  expect(list.getAttribute('aria-label')).toBe('Profile sections');
  tabs[0]!.focus();
  for (const [key, index] of [['ArrowRight', 1], ['Home', 0], ['End', 1], ['ArrowLeft', 0]] as const) {
    await act(async () => { expect(keyDown(key).defaultPrevented).toBe(true); });
    const tab = tabs[index]!;
    const panels = host.querySelectorAll('[role=tabpanel]');
    expect(document.activeElement).toBe(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(panels).toHaveLength(1);
    expect(panels[0]!.getAttribute('aria-labelledby')).toBe(tab.id);
    expect(panels[0]!.id).toBe(tab.getAttribute('aria-controls'));
  }

  await render(<Profile revealExtensions />);
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('[aria-label=Document]')).toBeNull();
  expect(host.querySelector('[role=tabpanel]')?.textContent).toBe('Bind extension');
});

it.each([false, true])('isolates select and overflow for a roster row (delete available: %s)', async (canDelete) => {
  const select = vi.fn(), profile = vi.fn(), remove = vi.fn();
  await render(<AgentRosterRow id="a" name="example" title="Example agent" isDefault={!canDelete}
    selected avatar={<span>A</span>} menuLabel="Actions" profile={{ label: 'Profile', onActivate: profile }}
    deleteAction={canDelete ? { label: 'Delete', onActivate: remove } : undefined} onSelect={select} />);

  const rowButton = host.querySelector<HTMLButtonElement>('button[data-pt-agent-row]')!;
  const menuButton = host.querySelector<HTMLButtonElement>('button[data-pt-agent-menu]')!;
  expect(rowButton.nextElementSibling).toBe(menuButton);
  expect(rowButton.getAttribute('aria-current')).toBe('page');
  menuButton.focus();
  for (const key of ['Enter', ' ']) {
    expect(keyDown(key).defaultPrevented).toBe(false);
    expect(select).not.toHaveBeenCalled();
  }
  // jsdom does not dispatch the native button click after Enter or Space.
  await act(async () => menuButton.click());
  const items = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
  expect(items.map(item => item.getAttribute('data-pt-agent-menu-action')))
    .toEqual(canDelete ? ['edit', 'delete'] : ['edit']);
  await act(async () => items[0]!.click());
  expect(profile).toHaveBeenCalledOnce();
  expect(remove).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
  await act(async () => rowButton.click());
  expect(select).toHaveBeenCalledOnce();
  expect(menuButton.getAttribute('aria-expanded')).toBe('false');
});

it('navigates a lazy workspace folder without selecting it or reopening a file', async () => {
  const toggle = vi.fn();
  const openFile = vi.fn();
  function Workspace({ phase }: { phase: 'boot' | 'unloaded' | 'loaded' }) {
    const [expanded, setExpanded] = useState<string[]>([]);
    return <Tree label="Workspace" expandOnActivate expanded={expanded}
      nodes={phase === 'boot' ? [] : [{
        id: 'src', label: 'src', expandable: true,
        children: phase === 'loaded' ? [{ id: 'src/main.ts', label: 'main.ts' }] : undefined,
      }]}
      onExpandedChange={(ids, path) => { setExpanded(ids); toggle(path); }}
      onSelect={openFile} />;
  }

  await render(<Workspace phase="boot" />);
  await render(<Workspace phase="unloaded" />);
  const folder = host.querySelector<HTMLElement>('[role=treeitem][tabindex="0"]')!;
  expect(folder.getAttribute('aria-expanded')).toBe('false');
  await act(async () => folder.focus());
  await act(async () => { keyDown('ArrowRight'); });
  expect(folder.getAttribute('aria-expanded')).toBe('true');
  expect(toggle).toHaveBeenCalledExactlyOnceWith('src');
  await act(async () => { keyDown('ArrowRight'); });
  expect(document.activeElement).toBe(folder);
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(openFile).not.toHaveBeenCalled();

  await render(<Workspace phase="loaded" />);
  await act(async () => { keyDown('ArrowRight'); });
  const file = host.querySelector('[data-node-id="src/main.ts"]');
  expect(document.activeElement).toBe(file);
  await act(async () => { keyDown('Enter'); });
  expect(openFile).toHaveBeenCalledExactlyOnceWith('src/main.ts');
  await act(async () => { keyDown('ArrowLeft'); });
  expect(document.activeElement).toBe(folder);
  await act(async () => { keyDown(' '); });
  expect(folder.getAttribute('aria-expanded')).toBe('false');
  expect(openFile).toHaveBeenCalledTimes(1);
});
