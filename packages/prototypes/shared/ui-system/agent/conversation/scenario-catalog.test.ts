import { describe, expect, it } from 'vitest';
import { SEED_TOPICS } from '../agent-data';
import { SCENARIO_MATRIX, SCENARIO_SEEDS } from './scenario-catalog';
import type { ConversationMessage, ToolCallView } from './types';

/**
 * The scenario catalog is the prototype's information contract (see
 * docs/client/common/ux-design-methodology.md §2.11). These tests keep every
 * conversation purposeful: each topic exists, counts are truthful, every
 * assistant turn carries real reasoning, and the union of specimens covers
 * the full turn-projection vocabulary instead of repeating filler copy.
 */

const assistantMessages = (messages: readonly ConversationMessage[]): ConversationMessage[] =>
  messages.filter(message => message.role === 'assistant');

function allTools(messages: readonly ConversationMessage[]): ToolCallView[] {
  const tools: ToolCallView[] = [];
  const walk = (list: readonly ConversationMessage[]) => {
    for (const message of list) {
      if (message.tools) tools.push(...message.tools);
      for (const part of message.parts ?? []) {
        if (part.kind === 'tool') tools.push(part.tool);
      }
      for (const tool of message.tools ?? []) {
        if (tool.childExecution) walk(tool.childExecution.messages);
      }
    }
  };
  walk(messages);
  return tools;
}

describe('scenario catalog completeness', () => {
  it('covers every seeded topic with a non-empty scenario and truthful count', () => {
    expect(SCENARIO_MATRIX.map(spec => spec.topicId).sort()).toEqual(
      SEED_TOPICS.map(topic => topic.id).sort(),
    );
    for (const topic of SEED_TOPICS) {
      const scenario = SCENARIO_SEEDS[topic.id];
      expect(scenario, topic.id).toBeDefined();
      expect(scenario!.length, `${topic.id} has messages`).toBeGreaterThan(0);
      expect(topic.messageCount, `${topic.id} messageCount matches rendered seed`).toBe(scenario!.length);
    }
  });

  it('gives every assistant turn a complete, collapsed reasoning record', () => {
    for (const [topicId, messages] of Object.entries(SCENARIO_SEEDS)) {
      for (const message of assistantMessages(messages)) {
        const flatReasoning = typeof message.thinking === 'string' && message.thinking.trim().length > 0;
        const partReasoning = (message.parts ?? []).some(part => part.kind === 'thought' && part.text.trim());
        expect(flatReasoning || partReasoning, `${topicId}/${message.id} has thinking`).toBe(true);
        if (flatReasoning) {
          expect(message.thinkingDone, `${topicId}/${message.id} thinking is done`).toBe(true);
        }
      }
    }
  });

  it('never repeats the same reasoning or user prompt across scenarios', () => {
    const reasoningTexts = new Set<string>();
    const userTexts = new Set<string>();
    for (const messages of Object.values(SCENARIO_SEEDS)) {
      for (const message of messages) {
        if (message.role === 'assistant' && message.thinking) {
          expect(reasoningTexts.has(message.thinking), `duplicate reasoning: ${message.id}`).toBe(false);
          reasoningTexts.add(message.thinking);
        }
        if (message.role === 'user' && message.content) {
          const key = message.content.trim();
          expect(userTexts.has(key), `duplicate user prompt: ${message.id}`).toBe(false);
          userTexts.add(key);
        }
      }
    }
    // The 60-beat stress arc must actually contain 60 distinct prompts.
    expect(userTexts.size).toBeGreaterThanOrEqual(14 + 60);
  });

  it('covers every tool family and terminal/approval status', () => {
    const tools = Object.values(SCENARIO_SEEDS).flatMap(allTools);
    const kinds = new Set(tools.map(tool => tool.kind));
    for (const kind of ['shell', 'file-read', 'file-write', 'web-fetch', 'todo', 'clarification', 'delegation', 'mcp'] as const) {
      expect(kinds.has(kind), `tool kind ${kind}`).toBe(true);
    }
    const statuses = new Set(tools.map(tool => tool.status));
    for (const status of ['completed', 'failed', 'cancelled', 'approval_required'] as const) {
      expect(statuses.has(status), `tool status ${status}`).toBe(true);
    }
  });

  it('covers the attribution states, lifecycle tags and special projections', () => {
    const attributionStates = new Set(
      Object.values(SCENARIO_SEEDS).flatMap(messages =>
        messages.flatMap(message => message.attribution ?? []).map(item => item.state)),
    );
    for (const state of ['included', 'truncated', 'omitted', 'denied'] as const) {
      expect(attributionStates.has(state), `attribution ${state}`).toBe(true);
    }
    const all = Object.values(SCENARIO_SEEDS).flat();
    expect(all.some(message => message.amended)).toBe(true);
    expect(all.some(message => message.forwardedFrom)).toBe(true);
    expect(all.some(message => message.typedError?.errorType === 'LIFECYCLE_CANCELLED')).toBe(true);
    expect(all.some(message => (message.tools ?? []).some(tool => tool.childExecution))).toBe(true);
    expect(all.some(message => (message.parts ?? []).some(part => part.kind === 'native'))).toBe(true);
  });

  it('represents both direct-model and external-CLI runtimes in one thread vocabulary', () => {
    const cargo = SCENARIO_SEEDS['topic-cargo-cache'];
    const cliTurn = cargo.find(message => (message.parts ?? []).some(part => part.kind === 'native'));
    expect(cliTurn).toBeDefined();
    const native = cliTurn!.parts!.find(part => part.kind === 'native');
    expect(native).toMatchObject({ kind: 'native', status: 'completed' });
    const matrix = SCENARIO_MATRIX.find(spec => spec.topicId === 'topic-cargo-cache');
    expect(matrix?.runtime).toBe('mixed');
  });

  it('keeps user-facing topic names aligned with their seeded content', () => {
    // "钢琴磁吸" is the internal RequestIndex piano-rail geometry fixture name;
    // it must not leak into a user-facing task title that mismatches the body.
    for (const topic of SEED_TOPICS) {
      expect(topic.title, topic.id).not.toContain('钢琴磁吸');
    }
    const density = SEED_TOPICS.find(topic => topic.id === 'topic-piano-density')!;
    const stress = SEED_TOPICS.find(topic => topic.id === 'topic-piano-stress')!;
    expect(density.title).toContain('OAuth');
    expect(stress.title).toContain('OAuth');
    const densityFirstUser = SCENARIO_SEEDS['topic-piano-density'].find(m => m.role === 'user')!.content!;
    expect(densityFirstUser).toContain('授权');
    const stressFirstUser = SCENARIO_SEEDS['topic-piano-stress'].find(m => m.role === 'user')!.content!;
    expect(stressFirstUser).toMatch(/白屏|授权|回调/);
  });

  it('keeps the legacy weekly-report contract the acceptance suite depends on', () => {
    const writing = SCENARIO_SEEDS['topic-writing'];
    const result = writing.find(message => message.id === 'm-short-2');
    expect(result).toBeDefined();
    expect(result?.content).toContain('本期决定');
    const writes = result?.tools?.filter(tool => tool.kind === 'file-write') ?? [];
    expect(writes).toHaveLength(3);
    expect(writes.map(tool => tool.id)).toEqual([
      'short-result-report', 'short-result-design', 'short-result-data',
    ]);
    expect(result?.tools?.find(tool => tool.path === 'docs/reports/agent-weekly.md')?.diffAfter)
      .toContain('Agent 周报');
  });
});
