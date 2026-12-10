import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider, createFeedbackChannel } from '@peers-touch/ui';
import { GlobalSearchOverlay } from './GlobalSearchOverlay';
import { SettingsFeature, supportsSettingsDestination, type AiSettingsContent } from '../settings/SettingsFeature';
import { SkillsSection } from '../settings/sections/AiSections';
import { INITIAL_PROVIDERS, modelKey } from '../ai-catalog';
import { makeTranslate } from '../prefs';

let root: Root;
let mount: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0));
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});
afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('incoming commands through the original shared search surface', () => {
  it('keeps sample source coverage readable and opens the shared explanation on demand', async () => {
    await act(async () => root.render(<UIProvider><GlobalSearchOverlay open
      onClose={() => {}} onNavigate={() => {}} /></UIProvider>));
    const body = document.querySelector('.ptc-search-body')!;
    expect(body.textContent).toContain(makeTranslate('zh-CN')('search.coverage.device'));
    expect(document.querySelector('.sk-search-boundary')).toBeNull();
    const info = document.querySelector<HTMLButtonElement>('.ptc-search-info')!;
    expect(info).not.toBeNull();
    await act(async () => info.click());
    expect(document.querySelector('.ptc-search-popover')?.textContent)
      .toContain(makeTranslate('zh-CN')('search.boundary'));
  });

  it('renders typed commands in independent groups and opens the exact topic by keyboard', async () => {
    const navigate = vi.fn();
    await act(async () => root.render(<GlobalSearchOverlay open mode="commands"
      commandCatalog={{ agents: [{ id: 'a', name: 'Agent', description: 'Description' }],
        topics: [{ id: 't', agentId: 'a', title: 'Topic', updatedAt: '2026-12-01' }] }}
      onClose={() => {}} onNavigate={navigate} />));
    expect(document.querySelectorAll('.ptc-search-overlay')).toHaveLength(1);
    expect(document.querySelector('.ptc-search-field input')?.getAttribute('placeholder'))
      .toBe(makeTranslate('zh-CN')('palette.placeholder'));
    expect([...document.querySelectorAll('[data-search-group]')].map(node => node.getAttribute('data-search-group')))
      .toEqual(['page', 'agent', 'topic', 'action']);
    expect(document.querySelector('[data-search-group="recent"]')).toBeNull();
    expect(document.querySelector('.ptc-search-info')).toBeNull();
    const topic = document.querySelector<HTMLButtonElement>('[data-search-row-key="topic-t"]')!;
    expect(topic.getAttribute('data-search-result')).toBe('function');
    await act(async () => {
      topic.focus();
      topic.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'agent', agentId: 'a', topicId: 't' });
  });

  it('uses the effective settings directory for rendering and never acknowledges a fallback', async () => {
    const ready = vi.fn();
    const custom: AiSettingsContent = { sections: ['providers'], advancedSections: ['hooks'],
      supportedSections: ['providers', 'hooks'], renderSection: section => <span data-custom-section={section}>{section}</span> };
    expect(supportsSettingsDestination('ai', 'hooks', custom)).toBe(true);
    expect(supportsSettingsDestination('ai', 'models', custom)).toBe(false);
    // jsdom does not implement layout; only make the addressable host visible.
    const rectangles = vi.spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue([{}] as unknown as DOMRectList);
    const props = { feedback: createFeedbackChannel(), catalog: { providers: INITIAL_PROVIDERS, defaultModel: modelKey('openai', 'gpt-5.4') },
      setProviders: vi.fn(), onDefaultModel: vi.fn(), aiContent: custom, onAnchorReady: ready };
    await act(async () => root.render(<UIProvider feedback={props.feedback}><SettingsFeature {...props}
      navigation={{ nonce: 1, group: 'ai', section: 'models' }} /></UIProvider>));
    expect(ready).not.toHaveBeenCalled();
    await act(async () => root.render(<UIProvider feedback={props.feedback}><SettingsFeature {...props}
      navigation={{ nonce: 2, group: 'ai', section: 'hooks' }} /></UIProvider>));
    expect(ready).toHaveBeenCalledExactlyOnceWith(2, document.querySelector('[data-search-settings-target="ai:hooks"]'));
    expect(document.querySelector('[data-custom-section="hooks"]')).not.toBeNull();
    rectangles.mockRestore();
  });

  it('retains the original disabled empty and whitespace-only Skill import affordance', async () => {
    await act(async () => root.render(<UIProvider><SkillsSection /></UIProvider>));
    await act(async () => document.querySelector<HTMLButtonElement>('[data-action-id="skill.import-open"]')!.click());
    const confirm = () => document.querySelector('[data-action-id="skill.import-confirm"]');
    expect(confirm()?.getAttribute('aria-disabled')).toBe('true');
    const input = document.querySelector<HTMLInputElement>('[data-skill-import] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '   ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(confirm()?.getAttribute('aria-disabled')).toBe('true');
  });
});
