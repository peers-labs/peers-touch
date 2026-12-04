// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useComputerUseControl, type ComputerUseSnapshot } from './computerUseControl';
import { ComputerUseSurfaceHost } from '../components/agent/computer-use/ComputerUseSurfaceHost';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock('../kernel/runtimeDiagnostics', () => ({ diagnosticInvoke: native.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: native.listen }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

type Update = {
  local: ComputerUseSnapshot;
  taskSettled?: boolean;
  station?: { confirmed: boolean };
};
let root: Root;
let container: HTMLDivElement;
let sessions: ComputerUseSnapshot[];
let receiver: (event: { payload: Update }) => void;
let presentationReceiver: (event: { payload: { revision: number; expanded: boolean } }) => void;
let control: ReturnType<typeof useComputerUseControl>;

function snapshot(overrides: Partial<ComputerUseSnapshot> = {}): ComputerUseSnapshot {
  return {
    sessionRef: 'computer_first', conversationId: 'topic', turnId: 'turn-first', attemptId: 'attempt-first',
    state: 'ready', appName: 'Editor', windowTitle: 'Original document',
    lastAdmittedToolCallId: 'call-first', actionOutcomeUnknown: false, wrapperAvailable: true, ...overrides,
  };
}
function reply(value: object) {
  return { ok: true, data: { status: JSON.stringify(value) } };
}
function Probe({ conversationId = 'topic', sessionRef }: { conversationId?: string; sessionRef?: string }) {
  control = useComputerUseControl(sessionRef, conversationId);
  return null;
}
async function emit(update: Update) {
  await act(async () => receiver({ payload: update }));
}
async function reconcile() {
  await act(async () => { await vi.advanceTimersByTimeAsync(750); });
}
async function mount(surface = false) {
  await act(async () => root.render(surface
    ? <ComputerUseSurfaceHost presentation="task" conversationId="topic" /> : <Probe />));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  sessions = [snapshot()];
  native.listen.mockImplementation(async (_name, callback) => {
    if (_name === 'computer-use:presentation') presentationReceiver = callback;
    else receiver = callback;
    return vi.fn();
  });
  native.invoke.mockImplementation(async (name, args) => {
    if (name === 'agent_computer_use_stop') {
      const local = sessions.find(row => row.sessionRef === args.input.session_ref)!;
      return reply({ local: { ...local, state: 'stopped' }, station: { confirmed: true } });
    }
    return reply({ available: true, sessions, presentation: { revision: 0, expanded: false } });
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('original native control projection', () => {
  it.each(['event-first', 'reply-first'] as const)(
    'preserves an explicit reopen after an earlier close acknowledgement (%s)', async order => {
      await act(async () => root.render(<Probe sessionRef="computer_first" />));
      native.invoke.mockResolvedValueOnce(reply({ revision: 1, expanded: true }));
      await act(async () => control.setExpanded(true));
      let close!: (value: object) => void;
      native.invoke.mockReturnValueOnce(new Promise(resolve => { close = resolve; }));
      await act(async () => control.setExpanded(false));
      const closeIntent = native.invoke.mock.calls[native.invoke.mock.calls.length - 1][1].input.intent;
      await act(async () => control.setExpanded(true));
      native.invoke.mockImplementation(async (_name, args) => {
        expect(args.input.expected_revision).toBe(2);
        return reply({ revision: 3, expanded: true, intent: args.input.intent });
      });
      const closed = { revision: 2, expanded: false, intent: closeIntent };
      if (order === 'event-first') {
        await act(async () => presentationReceiver({ payload: closed }));
        await act(async () => close(reply(closed)));
      } else {
        await act(async () => close(reply(closed)));
        await act(async () => presentationReceiver({ payload: closed }));
      }
      expect(control.expanded).toBe(true);
      expect(native.invoke.mock.calls.filter(([name]) => name === 'agent_computer_use_expand')).toHaveLength(3);
    },
  );

  it('invalidates queued opens when the native owner dismisses the menu', async () => {
    await act(async () => root.render(<Probe sessionRef="computer_first" />));
    let settle!: (value: object) => void;
    native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await act(async () => control.setExpanded(true));
    await act(async () => control.setExpanded(true));
    await act(async () => presentationReceiver({ payload: { revision: 1, expanded: false } }));
    await act(async () => settle(reply({ revision: 0, expanded: true })));
    expect(control.expanded).toBe(false);
    expect(native.invoke.mock.calls.filter(([name]) => name === 'agent_computer_use_expand')).toHaveLength(1);
    expect(native.listen).toHaveBeenCalledWith('computer-use:presentation', expect.any(Function), {
      target: { kind: 'WebviewWindow', label: 'computer-use-computer_first' },
    });
  });

  it('shows an expanded menu only after native placement succeeds', async () => {
    await act(async () => root.render(<Probe sessionRef="computer_first" />));
    let settle!: (value: object) => void;
    native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await act(async () => control.setExpanded(true));
    expect(control.expanded).toBe(false);
    await act(async () => settle(reply({ revision: 1, expanded: true })));
    expect(control.expanded).toBe(true);
    native.invoke.mockRejectedValueOnce(new Error('native placement refused'));
    await act(async () => control.setExpanded(false));
    expect(control.expanded).toBe(false);
    expect(control.reason).toBe('native placement refused');
  });

  it.each(['sessionRef', 'turnId', 'attemptId'] as const)(
    'replaces former completion and cancellation when %s changes in the same Topic', async field => {
      await mount();
      await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true, station: { confirmed: true } });
      sessions = [snapshot({ [field]: 'replacement', state: 'running' })];
      await reconcile();
      expect(control.projection?.local).toEqual(sessions[0]);
      expect(control.projection?.taskSettled).toBeUndefined();
      expect(control.projection?.station).toBeUndefined();
    },
  );

  it('reopens controls for a second same-Topic task and stops the new session', async () => {
    await mount(true);
    await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true });
    sessions = [];
    await reconcile();
    expect(container.querySelector('[data-entity="computer-use"]')).toBeNull();
    sessions = [snapshot({ sessionRef: 'computer_second', turnId: 'turn-second', attemptId: 'attempt-second' })];
    await reconcile();
    expect(container.querySelector('[data-action-id="computer.open"]')).not.toBeNull();
    const stop = container.querySelector<HTMLButtonElement>('[data-action-id="computer.stop"]');
    expect(stop).not.toBeNull();
    await act(async () => stop!.click());
    expect(native.invoke).toHaveBeenCalledWith('agent_computer_use_stop', {
      input: { session_ref: 'computer_second' },
    });
  });

  it('replaces former task flags when a new session arrives through a native event', async () => {
    await mount();
    await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true, station: { confirmed: true } });
    const second = snapshot({ sessionRef: 'computer_second', turnId: 'turn-second', state: 'stopped' });
    await emit({ local: second, station: { confirmed: false } });
    expect(control.projection).toEqual({ local: second, station: { confirmed: false } });
  });

  it('keeps an acknowledgement when polling the same native session', async () => {
    await mount();
    await act(async () => control.stop());
    sessions = [snapshot({ state: 'stopped' })];
    await reconcile();
    expect(control.projection?.station?.confirmed).toBe(true);
    expect(control.projection?.local.state).toBe('stopped');
  });

  it.each(['success', 'failure'] as const)(
    'ignores an older periodic status %s after a native event selects the next task', async outcome => {
      await mount();
      let settle!: (value: object) => void;
      let reject!: (error: Error) => void;
      native.invoke.mockReturnValueOnce(new Promise((resolve, fail) => { settle = resolve; reject = fail; }));
      await reconcile();
      const second = snapshot({ sessionRef: 'computer_second', turnId: 'turn-second',
        attemptId: 'attempt-second', state: 'running' });
      await emit({ local: second });
      await act(async () => {
        if (outcome === 'success') settle(reply({ available: true, reason: 'old task unavailable', sessions: [snapshot()] }));
        else reject(new Error('old status failed'));
      });
      expect(control.projection?.local).toEqual(second);
      expect(control.reason).toBeUndefined();
      sessions = [second];
      await reconcile();
      expect(control.projection?.local).toEqual(second);
    },
  );

  it('does not roll back a newer pause acknowledgement with an earlier periodic status', async () => {
    await mount();
    let settle!: (value: object) => void;
    native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await reconcile();
    const paused = snapshot({ state: 'paused' });
    native.invoke.mockResolvedValueOnce(reply({ available: true, sessions: [paused] }));
    await act(async () => control.pause());
    expect(control.projection?.local.state).toBe('paused');
    await act(async () => settle(reply({ available: true, sessions: [snapshot()] })));
    expect(control.projection?.local.state).toBe('paused');
  });

  it.each(['success', 'failure'] as const)(
    'keeps the same task terminal after an older pause %s', async outcome => {
      await mount();
      let settle!: (value: object) => void;
      let reject!: (error: Error) => void;
      native.invoke.mockReturnValueOnce(new Promise((resolve, fail) => { settle = resolve; reject = fail; }));
      await act(async () => control.pause());
      await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true });
      await act(async () => {
        if (outcome === 'success') settle(reply({ available: true, sessions: [snapshot({ state: 'paused' })] }));
        else reject(new Error('retired pause failed'));
      });
      expect(control.projection?.local.state).toBe('stopped');
      expect(control.projection?.taskSettled).toBe(true);
      expect(control.reason).toBeUndefined();
      sessions = [];
      await reconcile();
      expect(control.projection?.local.state).toBe('stopped');
      expect(control.projection?.taskSettled).toBe(true);
    },
  );

  it('retains a matching late Station acknowledgement without replacing newer native retirement', async () => {
    await mount();
    let settle!: (value: object) => void;
    native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await act(async () => control.stop());
    await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true, station: { confirmed: false } });
    await act(async () => settle(reply({
      local: snapshot({ state: 'stop_unconfirmed' }), station: { confirmed: true },
    })));
    expect(control.projection?.local.state).toBe('stopped');
    expect(control.projection?.station?.confirmed).toBe(true);
    expect(control.projection?.taskSettled).toBe(true);
    await emit({ local: snapshot({ state: 'stopped' }), station: { confirmed: false } });
    expect(control.projection?.station?.confirmed).toBe(true);
  });

  it('does not import former completion into a new session command response', async () => {
    await mount();
    await emit({ local: snapshot({ state: 'stopped' }), taskSettled: true });
    const second = snapshot({ sessionRef: 'computer_second', turnId: 'turn-second', state: 'stopped' });
    await emit({ local: second });
    native.invoke.mockResolvedValueOnce(reply({ local: second, station: { confirmed: false } }));
    await act(async () => control.stop());
    expect(control.projection).toEqual({ local: second, station: { confirmed: false } });
  });

  it('retains Stop on both the failed action and its original session target', async () => {
    sessions = [snapshot({ state: 'unavailable', error: 'background_unavailable' })];
    await mount(true);
    const stop = container.querySelector<HTMLButtonElement>('[data-action-id="computer.stop"]');
    expect(stop).not.toBeNull();
    await act(async () => stop!.click());
    expect(native.invoke).toHaveBeenCalledWith('agent_computer_use_stop', {
      input: { session_ref: 'computer_first' },
    });
  });

  it.each(['success', 'failure'] as const)(
    'ignores a delayed Stop %s after switching Conversation and preserves the new command', async outcome => {
      await mount();
      let settle!: (value: object) => void;
      let reject!: (error: Error) => void;
      const oldReply = new Promise((resolve, fail) => { settle = resolve; reject = fail; });
      native.invoke.mockReturnValueOnce(oldReply);
      await act(async () => control.stop());
      const second = snapshot({ conversationId: 'other-topic', sessionRef: 'computer_second',
        turnId: 'turn-second', attemptId: 'attempt-second' });
      sessions = [second];
      await act(async () => root.render(<Probe conversationId="other-topic" />));
      expect(control.projection?.local).toEqual(second);
      expect(control.pending).toBe(false);
      let finishSecond!: (value: object) => void;
      native.invoke.mockReturnValueOnce(new Promise(resolve => { finishSecond = resolve; }));
      await act(async () => control.pause());
      await act(async () => {
        if (outcome === 'success') settle(reply({ local: snapshot({ state: 'stopped' }) }));
        else reject(new Error('old task failed'));
      });
      expect(control.projection?.local).toEqual(second);
      expect(control.reason).toBeUndefined();
      expect(control.pending).toBe(true);
      await act(async () => finishSecond(reply({ available: true, sessions: [{ ...second, state: 'paused' }] })));
      expect(control.projection?.local.state).toBe('paused');
      expect(control.pending).toBe(false);
    },
  );

  it.each(['sessionRef', 'turnId', 'attemptId'] as const)(
    'ignores an earlier pause response after the same Conversation replaces %s', async field => {
      await mount();
      let settle!: (value: object) => void;
      native.invoke.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
      await act(async () => control.pause());
      const second = snapshot({ [field]: 'replacement', state: 'running' });
      await emit({ local: second });
      expect(control.pending).toBe(false);
      await act(async () => settle(reply({ available: true, sessions: [snapshot({ state: 'paused' })] })));
      expect(control.projection?.local).toEqual(second);
      expect(control.reason).toBeUndefined();
    },
  );

  it('retires a pending control publication when its host unmounts', async () => {
    await mount();
    let reject!: (error: Error) => void;
    native.invoke.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    await act(async () => control.stop());
    await act(async () => root.unmount());
    await act(async () => reject(new Error('retired task failed')));
    expect(container.childElementCount).toBe(0);
    root = createRoot(container);
    await mount();
    expect(control.reason).toBeUndefined();
    expect(control.pending).toBe(false);
  });
});
