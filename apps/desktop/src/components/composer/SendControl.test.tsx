// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendControl } from './SendControl';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function mount(props: {
  isStreaming: boolean;
  disabled?: boolean;
  hasDraft?: boolean;
  onSend?: () => void;
  onQueue?: () => void;
  onStop?: () => void;
}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  const onSend = vi.fn();
  const onQueue = vi.fn();
  const onStop = vi.fn();
  act(() => {
    root.render(
      <SendControl
        isStreaming={props.isStreaming}
        disabled={props.disabled ?? false}
        hasDraft={props.hasDraft ?? false}
        onSend={props.onSend ?? onSend}
        onQueue={props.onQueue ?? onQueue}
        onStop={props.onStop ?? onStop}
      />,
    );
  });
  return {
    host,
    root,
    onSend,
    onQueue,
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
    expect(h.sendButton()?.disabled).toBe(true);
  });
});
