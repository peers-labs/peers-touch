import { describe, expect, it } from 'vitest';
import { buildTurnStream, codePointChunks } from './turn-stream';

describe('codePointChunks', () => {
  it('splits by code points without splitting CJK or emoji', () => {
    expect(codePointChunks('本周任务', 2)).toEqual(['本周', '任务']);
    const chunks = codePointChunks('a😀b', 2);
    expect(chunks.join('')).toBe('a😀b');
    expect(chunks).toEqual(['a😀', 'b']);
  });

  it('covers the full string with the requested max size', () => {
    const text = 'x'.repeat(37);
    const chunks = codePointChunks(text, 4);
    expect(chunks).toHaveLength(10);
    expect(chunks.join('')).toBe(text);
    expect(Math.max(...chunks.map(c => Array.from(c).length))).toBe(4);
  });
});

describe('buildTurnStream', () => {
  it('builds a zh-CN script with thinking, markdown answer and follow-ups', () => {
    const script = buildTurnStream({ locale: 'zh-CN', prompt: '  查一下本周进展  ', workspaceLabel: '默认工作区' });
    expect(script.thoughtLines.length).toBeGreaterThanOrEqual(2);
    expect(script.answer).toContain('查一下本周进展');
    expect(script.answer).toContain('1.');
    expect(script.followUps.length).toBeGreaterThan(0);
    // Every chunk plan reconstructs the exact answer.
    expect(codePointChunks(script.answer, script.answerChunkCodePoints).join('')).toBe(script.answer);
  });

  it('defaults unknown locale to Chinese and falls back workspace label', () => {
    const script = buildTurnStream({ locale: 'fr', prompt: 'x' });
    expect(script.answer).toContain('当前工作区');
    const en = buildTurnStream({ locale: 'en', prompt: 'x', workspaceLabel: 'WS' });
    expect(en.answer).toContain('WS');
    expect(en.answer).toMatch(/1\./);
  });

  it('clips very long prompts without dropping the answer structure', () => {
    const script = buildTurnStream({ locale: 'en', prompt: 'a'.repeat(200) });
    expect(script.answer).toContain('…');
    expect(script.answer.length).toBeLessThan(600);
  });
});
