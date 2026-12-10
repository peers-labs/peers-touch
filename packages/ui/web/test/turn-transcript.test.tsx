// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TurnTranscript } from '../src/turn-transcript';

describe('TurnTranscript duration disclosure', () => {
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

  function render(content: React.ReactNode) {
    act(() => root.render(content));
    return container.querySelector('.pt-turn-transcript')!;
  }

  it('shows working duration beside the chevron and keeps the record name only as aria-label', () => {
    const node = render(
      <TurnTranscript recordLabel="Turn 记录" duration="工作 5 分 2 秒" process={<div>过程</div>}>
        <p>最终回答</p>
      </TurnTranscript>,
    );
    const summary = node.querySelector('.pt-turn-transcript__trigger') as HTMLElement;
    expect(summary.getAttribute('aria-label')).toBe('Turn 记录');
    expect(summary.textContent).toContain('工作 5 分 2 秒');
    expect(summary.textContent).not.toContain('Turn 记录');
    expect(node.querySelector('.pt-turn-transcript__duration')?.textContent).toBe('工作 5 分 2 秒');
    expect(summary.querySelector('.pt-turn-transcript__duration + .pt-turn-transcript__chevron')).toBeTruthy();
    expect(node.querySelector('[data-turn-answer]')?.textContent).toContain('最终回答');
  });

  it('keeps the divider record mounted while folded, with the process hidden but retained', () => {
    const node = render(
      <TurnTranscript recordLabel="Turn record" duration="Worked for 12s" process={<div>诊断</div>}>
        <p>answer</p>
      </TurnTranscript>,
    );
    const record = node.querySelector('.pt-turn-transcript__record') as HTMLDetailsElement;
    expect(record.open).toBe(false);
    expect(record.querySelector('[data-turn-process]')?.textContent).toContain('诊断');
    expect(node.querySelector('[data-turn-answer]')?.textContent).toContain('answer');
  });

  it('keeps a chevron-only trigger when duration is unknown', () => {
    const node = render(
      <TurnTranscript recordLabel="Turn record" process={<div>过程</div>}>
        <p>answer</p>
      </TurnTranscript>,
    );
    expect(node.querySelector('.pt-turn-transcript__duration')).toBeNull();
    const summary = node.querySelector('.pt-turn-transcript__trigger') as HTMLElement;
    expect(summary.getAttribute('aria-label')).toBe('Turn record');
  });

  it('discloses the process on click and keeps the answer mounted', () => {
    const node = render(
      <TurnTranscript recordLabel="Turn record" duration="Worked for 3s" process={<div>工具过程</div>}>
        <p>最终回答</p>
      </TurnTranscript>,
    );
    const record = node.querySelector('.pt-turn-transcript__record') as HTMLDetailsElement;
    act(() => (node.querySelector('summary') as HTMLElement).click());
    expect(record.open).toBe(true);
    expect(record.querySelector('[data-turn-process]')?.textContent).toContain('工具过程');
    expect(node.querySelector('[data-turn-answer]')?.textContent).toContain('最终回答');
  });

  it('reveals a new navigation once and still lets the reader collapse it', () => {
    const paint = (key?: string) => render(
      <TurnTranscript recordLabel="Turn record" revealProcessKey={key} process={<p>原过程</p>}>
        <p>原回答</p>
      </TurnTranscript>,
    );
    const node = paint();
    const record = node.querySelector('details')!;
    expect(record.open).toBe(false);
    paint('original-message:1');
    expect(record.open).toBe(true);
    act(() => {
      (node.querySelector('summary') as HTMLElement).click();
      record.dispatchEvent(new Event('toggle'));
    });
    expect(record.open).toBe(false);
    paint('original-message:1');
    expect(record.open).toBe(false);
    paint('original-message:2');
    expect(record.open).toBe(true);
    expect(node.querySelector('[data-turn-answer]')?.textContent).toBe('原回答');
  });
});
