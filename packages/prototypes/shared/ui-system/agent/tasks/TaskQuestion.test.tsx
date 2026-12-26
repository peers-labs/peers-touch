import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIProvider } from '@peers-touch/ui';
import { TaskQuestion } from './TaskQuestion';
import type { TaskQuestion as QuestionModel } from './task-types';

let root: Root;
let mount: HTMLDivElement;

const question: QuestionModel = {
  id: 'q-scope',
  prompt: '桌面发私信 / 社交的本地执行面，本期怎么排？',
  context: '这决定发布说明是否把它列为「已支持」。',
  choices: ['只闭环对话', '顺带做桌面私信桥接', '本周先不安排'],
  reminderCount: 1,
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  vi.unstubAllGlobals();
});

describe('TaskQuestion resolved state', () => {
  it('keeps the original prompt and context next to the answer', async () => {
    await act(async () => {
      root.render(
        <UIProvider>
          <TaskQuestion question={{ ...question, answer: '本周先不安排' }} onAnswer={() => {}} />
        </UIProvider>,
      );
    });
    const card = mount.querySelector('[data-pt-task-question-answer]');
    expect(card).not.toBeNull();
    const text = card?.textContent ?? '';
    // The answer must never be orphaned from the question it resolves.
    expect(text).toContain('桌面发私信 / 社交的本地执行面，本期怎么排？');
    expect(text).toContain('这决定发布说明是否把它列为「已支持」。');
    expect(text).toContain('已决定');
    expect(text).toContain('本周先不安排');
  });

  it('renders choices before an answer and reports selection', async () => {
    const onAnswer = vi.fn();
    await act(async () => {
      root.render(
        <UIProvider>
          <TaskQuestion question={question} onAnswer={onAnswer} />
        </UIProvider>,
      );
    });
    expect(mount.querySelector('[data-pt-task-question]')).not.toBeNull();
    // Choices are the real peers-ui Radio inputs; locate the one whose label
    // carries the choice text and activate it.
    const choice = Array.from(mount.querySelectorAll('input[type="radio"]'))
      .find(input => input.closest('label')?.textContent?.includes('本周先不安排'));
    expect(choice).toBeTruthy();
    await act(async () => { choice?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onAnswer).toHaveBeenCalledWith('本周先不安排');
  });
});
