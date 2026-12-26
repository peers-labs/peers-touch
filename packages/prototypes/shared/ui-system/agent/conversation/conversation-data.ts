import type { ConversationMessage } from './types';
import { SCENARIO_SEEDS } from './scenario-catalog';

/**
 * Deterministic seed conversations, keyed by topic id.
 *
 * Every topic maps to a purpose-built scenario in {@link SCENARIO_SEEDS}; see
 * `SCENARIO_MATRIX` for the feature each specimen proves. The flagship topic
 * exercises every production message/tool state in one scroll, while the other
 * topics each carry a distinct slice of the turn projection vocabulary.
 */

export const SEED_CONVERSATIONS: Readonly<Record<string, readonly ConversationMessage[]>> = SCENARIO_SEEDS;

/** Generic fallback for unknown ids (e.g. externally constructed topics). */
const SHORT: readonly ConversationMessage[] = [
  {
    id: 'm-short-1',
    turnId: 'turn-s1',
    role: 'user',
    status: 'completed',
    timestamp: '昨天',
    content: '整理这个话题的结论。',
  },
  {
    id: 'm-short-2',
    turnId: 'turn-s1',
    role: 'assistant',
    status: 'completed',
    timestamp: '昨天',
    model: 'Seed2.1-Pro',
    thinking: '先核对已有材料，再把结论压缩成决定、依据与待办。',
    thinkingDone: true,
    content: '结论已按证据、决定、待办三段归档，可继续追问或要求导出。',
  },
];

export function seedForTopic(topicId: string): readonly ConversationMessage[] {
  return SEED_CONVERSATIONS[topicId] ?? SHORT;
}

/** Only exact, untouched legacy demo messages are refreshed. User content stays intact. */
export function refreshSeedMessage(topicId: string, message: ConversationMessage): ConversationMessage {
  const seeds = seedForTopic(topicId);
  if (message.id === 'm-short-2') {
    const legacy: ConversationMessage = {
      id: 'm-short-2', turnId: 'turn-s1', role: 'assistant', status: 'completed',
      timestamp: '昨天', model: 'Seed2.1-Pro',
      content: '结论已按证据、决定、待办三段归档，可继续追问或要求导出。',
    };
    const seed = seeds.find(item => item.id === message.id);
    if (seed && JSON.stringify(message) === JSON.stringify(legacy)) return structuredClone(seed);
  }
  if (message.id === 'm-assistant-1') {
    const seed = seeds.find(item => item.id === message.id);
    const legacy = seed && { ...seed,
      content: '只读检查与一次样式令牌替换已完成：单测 1869 通过，文件改动保留前后 digest 与 unified diff，可在工作面文件工具中回读。',
      followUps: ['生成变更摘要', '打开 diff 视图'],
    };
    if (legacy && JSON.stringify(message) === JSON.stringify(legacy)) return structuredClone(seed!);
  }
  return message;
}

export const SLASH_COMMANDS: readonly { id: string; label: string; hint: string }[] = [
  { id: 'slash-approve', label: '/approve', hint: '批准当前待处理请求' },
  { id: 'slash-memory', label: '/memory', hint: '引用已确认记忆' },
  { id: 'slash-skill', label: '/skill', hint: '选择本次启用的技能' },
  { id: 'slash-clear', label: '/clear', hint: '清空输入草稿' },
];

export const SAMPLE_ATTACHMENTS: readonly { name: string; kind: 'image' | 'file'; sizeLabel: string }[] = [
  { name: 'review-notes.md', kind: 'file', sizeLabel: '4.1 KB' },
  { name: 'terminal-capture.png', kind: 'image', sizeLabel: '88 KB' },
  { name: 'diff.patch', kind: 'file', sizeLabel: '12.6 KB' },
];
