// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendControl } from './SendControl';
import { SendModeToggle } from './SendModeToggle';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function mount(props: {
  isStreaming: boolean;
  disabled?: boolean;
  hasDraft?: boolean;
  mode?: 'queue' | 'steer';
  steerDisabled?: boolean;
  steerReason?: string;
  onSend?: () => void;
  onQueue?: () => void;
  onSteer?: () => void;
  onStop?: () => void;
}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const onSend = vi.fn();
  const onQueue = vi.fn();
  const onSteer = vi.fn();
  const onStop = vi.fn();
  act(() => {
    root.render(
      <SendControl
        isStreaming={props.isStreaming}
        disabled={props.disabled ?? false}
        hasDraft={props.hasDraft ?? false}
        mode={props.mode}
        onSend={props.onSend ?? onSend}
        onQueue={props.onQueue ?? onQueue}
        onSteer={props.onSteer ?? onSteer}
        steerDisabled={props.steerDisabled}
        steerReason={props.steerReason}
        onStop={props.onStop ?? onStop}
      />,
    );
  });
  return {
    host,
    root,
    onSend,
    onQueue,
    onSteer,
    onStop,
    stopButton: () => host.querySelector<HTMLButtonElement>('[data-pt-agent-stop]'),
    sendButton: () => host.querySelector<HTMLButtonElement>('[data-pt-agent-composer-send]'),
    click: (el: Element | null) => act(() => { (el as HTMLButtonElement | null)?.click(); }),
  };
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('SendControl unified send/stop', () => {
  it('is a send button when idle', () => {
    const h = mount({ isStreaming: false });
    expect(h.sendButton()).not.toBeNull();
    expect(h.stopButton()).toBeNull();
    h.click(h.sendButton());
    expect(h.onSend).toHaveBeenCalledTimes(1);
    expect(h.onStop).not.toHaveBeenCalled();
  });

  it('morphs into Stop while streaming with an empty composer', () => {
    const h = mount({ isStreaming: true, hasDraft: false });
    expect(h.stopButton()).not.toBeNull();
    expect(h.sendButton()).toBeNull();
    h.click(h.stopButton());
    expect(h.onStop).toHaveBeenCalledTimes(1);
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it('becomes a queue/send action while streaming once a draft exists', () => {
    const h = mount({ isStreaming: true, hasDraft: true });
    const send = h.sendButton();
    expect(send).not.toBeNull();
    expect(send?.getAttribute('data-pt-agent-composer-queue')).not.toBeNull();
    expect(h.stopButton()).toBeNull();
    h.click(send);
    expect(h.onQueue).toHaveBeenCalledTimes(1);
    expect(h.onSend).not.toHaveBeenCalled();
    expect(h.onStop).not.toHaveBeenCalled();
  });

  it('disables the send/queue action when the composer is not ready', () => {
    const h = mount({ isStreaming: false, disabled: true });
    const send = h.sendButton();
    expect(send?.getAttribute('aria-disabled')).toBe('true');
    h.click(send);
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it('submits a steer action in steer mode without queueing', () => {
    const h = mount({ isStreaming: true, hasDraft: true, mode: 'steer' });
    const send = h.sendButton();
    expect(send).not.toBeNull();
    expect(send?.getAttribute('data-pt-agent-composer-steer')).not.toBeNull();
    expect(send?.getAttribute('data-pt-agent-composer-queue')).toBeNull();
    h.click(send);
    expect(h.onSteer).toHaveBeenCalledTimes(1);
    expect(h.onQueue).not.toHaveBeenCalled();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it('blocks the steer action and exposes the reason while unavailable', () => {
    const h = mount({
      isStreaming: true,
      hasDraft: true,
      mode: 'steer',
      steerDisabled: true,
      steerReason: 'boundary closed',
    });
    const send = h.sendButton();
    expect(send?.getAttribute('aria-disabled')).toBe('true');
    expect(send?.title).toBe('boundary closed');
    h.click(send);
    expect(h.onSteer).not.toHaveBeenCalled();
  });

  it('keeps the stop morph regardless of mode', () => {
    const h = mount({ isStreaming: true, hasDraft: false, mode: 'steer' });
    expect(h.stopButton()).not.toBeNull();
    expect(h.sendButton()).toBeNull();
  });
});

describe('SendModeToggle', () => {
  function mountToggle(mode: 'queue' | 'steer' = 'queue') {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    const onModeChange = vi.fn();
    act(() => {
      root.render(<SendModeToggle mode={mode} onModeChange={onModeChange} />);
    });
    return {
      host,
      root,
      onModeChange,
      queueButton: () => host.querySelector<HTMLButtonElement>('[data-pt-agent-send-mode="queue"]'),
      steerButton: () => host.querySelector<HTMLButtonElement>('[data-pt-agent-send-mode="steer"]'),
      click: (el: Element | null) => act(() => { (el as HTMLButtonElement | null)?.click(); }),
    };
  }

  it('marks the active mode with aria-pressed and switches on click', () => {
    const h = mountToggle('queue');
    expect(h.queueButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(h.steerButton()?.getAttribute('aria-pressed')).toBe('false');
    h.click(h.steerButton());
    expect(h.onModeChange).toHaveBeenCalledWith('steer');
  });

  it('reflects steer as the active mode', () => {
    const h = mountToggle('steer');
    expect(h.steerButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(h.queueButton()?.getAttribute('aria-pressed')).toBe('false');
  });
});
