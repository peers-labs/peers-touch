import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const wrapperSource = readFileSync(
  new URL('./LazyMarkdown.tsx', import.meta.url),
  'utf8',
);
const assistantSource = readFileSync(
  new URL('./messages/AssistantMessage.tsx', import.meta.url),
  'utf8',
);
const orderedReadingSource = readFileSync(
  new URL('./messages/TurnOrderedReading.tsx', import.meta.url),
  'utf8',
);
const userSource = readFileSync(
  new URL('./messages/UserMessage.tsx', import.meta.url),
  'utf8',
);

describe('chat markdown engine alignment (peers Markdown primitive)', () => {
  it('backs the wrapper with the peers Markdown, not the lobehub engine', () => {
    expect(wrapperSource).toContain(
      "import { Markdown, type MarkdownProps } from '@peers-touch/ui';",
    );
    expect(wrapperSource).not.toContain('@lobehub');
    expect(wrapperSource).not.toContain('React.lazy');
  });

  it('enables the north-star feature set and the localized reasoning block', () => {
    expect(wrapperSource).toMatch(/math:\s*true/);
    expect(wrapperSource).toMatch(/diagrams:\s*true/);
    expect(wrapperSource).toMatch(/footnotes:\s*true/);
    expect(wrapperSource).toMatch(/alerts:\s*true/);
    expect(wrapperSource).toContain('InlineThinkingTag');
    expect(wrapperSource).toContain('renderReasoning');
    expect(wrapperSource).toContain('resolveImage');
  });

  it('wires the ordered reading body to type-adaptive peers codeActions', () => {
    // The ordered turn reading owns the assistant markdown body and its code
    // action set (AssistantMessage passes the export/run handlers down).
    expect(assistantSource).toContain('onExportCode={handleExportCodeBlock}');
    expect(assistantSource).toContain('onRunCode={handleRunCodeBlock}');
    expect(orderedReadingSource).toContain('codeActions={(block) =>');
    // Code block action contracts survive the engine swap.
    expect(orderedReadingSource).toContain('actionId="code-block-export"');
    expect(orderedReadingSource).toContain('actionId="code-block-run"');
    expect(orderedReadingSource).toContain(
      'onExportCode(block.code, block.language)',
    );
    expect(orderedReadingSource).toContain(
      'onRunCode(block.code, block.language)',
    );
    // Actions adapt to output type: Run is gated to runnable languages and
    // text-like fences get neutral Copy/Download labels (no Run on a poem).
    expect(orderedReadingSource).toContain('isRunnableCodeLanguage(block.language)');
    expect(orderedReadingSource).toContain('isTextLikeCodeLanguage(block.language)');
    expect(orderedReadingSource).toContain('codeCopyLabel=');
    expect(orderedReadingSource).not.toContain('actionsRender');
    expect(orderedReadingSource).not.toContain('componentProps');
  });

  it('uses the peers content prop at every body call site', () => {
    expect(userSource).toContain('content={message.content}');
    expect(userSource).not.toContain('chatMarkdownProps');
  });
});
