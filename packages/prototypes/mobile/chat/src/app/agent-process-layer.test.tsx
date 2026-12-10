// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import type { MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';
import { MobileAgentLayers } from '../../../../../ui/composite/src/mobile-agent/MobileAgentLayers';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer } from './agent-state';

vi.mock('shiki', () => ({ bundledLanguages: {}, codeToTokens: async () => ({ tokens: [] }) }));
let root: ReturnType<typeof createRoot>, container: HTMLDivElement, model: MobileAgentModel;
const render = () => act(() => root.render(<UIProvider>
  <MobileAgentLayers model={model} dispatch={dispatch} modelPicker={null} t={(key: string) => key} />
</UIProvider>));
const dispatch = (action: MobileAgentAction) => { model = mobileAgentReducer(model, action); render(); };
const topic = () => model.topics.find(item => item.id === model.topicId)!;
const click = (id: string) => act(() => document.querySelector<HTMLButtonElement>(`[data-action-id="${id}"]`)!.click());
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  model = createMobileAgentModel('agent-desktop-result');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const select = (processId: string) => {
  const original = topic().turns[0];
  model.overlay = { kind: 'process-details', processId, turnId: original.id, topicId: model.topicId,
    actorId: model.actor.id, generation: model.actor.generation };
  render();
};
it('rejects stale actor, generation, topic, turn and record selections instead of exposing another record', () => {
  const initial = createMobileAgentModel('agent-desktop-result');
  const shell = topic().turns[0].process.find(entry => entry.kind === 'shell')!;
  for (const invalidate of [
    () => { model.actor = { ...model.actor, id: 'another-actor' }; },
    () => { model.actor = { ...model.actor, generation: model.actor.generation + 1 }; },
    () => { model.topicId = 'mobile-writing'; },
    () => { topic().turns = []; },
    () => { topic().turns[0].process = []; },
  ]) {
    model = structuredClone(initial);
    select(shell.id);
    expect(document.querySelector('[data-process-detail-id]')).not.toBeNull();
    invalidate();
    render();
    expect(document.querySelector('[data-process-detail-id]')).toBeNull();
    expect(document.body.textContent).toContain('mobile.agent.ui.layers.processRecordUnavailable');
  }
});
it('uses one layer for recorded child invocations and returns to the exact original parent', () => {
  topic().draft = '保留原草稿';
  const turn = topic().turns[0];
  const shell = turn.process.find(entry => entry.kind === 'shell')!;
  turn.process = [{ id: 'parent', kind: 'tool', title: '受限子任务', name: 'delegate_task', status: 'complete',
    children: [{ ...shell, id: 'child' }] }];
  select('parent');
  click('agent.process.child');
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(document.querySelector('[data-process-detail-id="child"]')).not.toBeNull();
  click('agent.process.parent');
  expect(document.querySelector('[data-process-detail-id="parent"]')).not.toBeNull();
  expect(topic().draft).toBe('保留原草稿');
  dispatch({ type: 'back' });
  expect(model.page).toBe('conversation');
  expect(model.overlay.kind).toBe('none');
  expect(document.querySelector('[data-process-detail-id]')).toBeNull();
});
it('returns from an operation to the full-turn process menu through the same overlay owner', () => {
  const turn = topic().turns[0];
  model.overlay = { kind: 'turn-details', turnId: turn.id, topicId: model.topicId,
    actorId: model.actor.id, generation: model.actor.generation };
  render();
  const shell = turn.process.find(entry => entry.kind === 'shell')!;
  click(`agent.process.${shell.id}`);
  expect(model.overlay.kind).toBe('process-details');
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  click('agent.process.return');
  expect(model.overlay.kind).toBe('turn-details');
  expect(document.querySelector('[data-process-detail-id]')).toBeNull();
  expect(document.querySelectorAll('[data-process-id]')).toHaveLength(turn.process.length);
});
