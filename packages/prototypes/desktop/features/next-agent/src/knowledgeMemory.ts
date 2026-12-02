import type { Knowledge, MemoryEntry } from './capabilities';
import { prototypeId } from './identity';

export function newKnowledge(): Knowledge {
  return { id: prototypeId(), name: '', text: '', source: '我填写的资料', revision: 1, scope: 'personal', root: '',
    status: 'pending', fixture: 'ready', history: [] };
}
export function knowledgeProblem(k: Knowledge): string | undefined {
  if (!k.name.trim() || !k.text.trim() || !k.source.trim()) return '填写名称、来源和可读正文。';
  if (k.scope === 'root' && (!k.root.startsWith('/') || k.root.split('/').includes('..'))) return '工作根范围使用不含 .. 的绝对目录。';
  return undefined;
}
export function indexKnowledge(k: Knowledge): Knowledge {
  const problem = knowledgeProblem(k) ?? (k.text.length > 120000 || k.readStatus === 'too-large' ? '正文超过 120 KB 原型读取范围。保留原资料，精简或拆分后重试。'
    : k.readStatus === 'unsupported' ? '原型尚不能解析此文件类型。保留选择，请提供文本版后重新索引。'
      : k.fixture === 'index-error' ? '索引服务失败（模拟）。正文和版本保留，重试后才可采用。' : undefined);
  return { ...k, status: problem ? 'error' : 'ready', problem };
}
export function normalizeKnowledge(k: Knowledge): Knowledge {
  return { ...newKnowledge(), ...k, source: k.source ?? '我的历史资料', revision: k.revision ?? 1,
    status: k.status ?? 'ready', history: k.history ?? [] };
}
export function newMemory(): MemoryEntry {
  return { id: prototypeId(), text: '', status: 'candidate', revision: 1, scope: 'personal', agentId: '',
    root: '', keywords: '*', source: '我填写的记忆', updatedAt: new Date().toISOString(), history: [] };
}
export function memoryProblem(m: MemoryEntry): string | undefined {
  if (!m.text.trim() || !m.source.trim()) return '填写内容与来源。';
  if (m.scope === 'agent' && !m.agentId) return '选择这条记忆适用的助手。';
  if (m.scope === 'root' && (!m.root.startsWith('/') || m.root.split('/').includes('..'))) return '工作根范围使用不含 .. 的绝对目录。';
  if (!m.keywords.trim()) return '填写触发词，用逗号分隔；* 表示此范围中的所有任务。';
  return undefined;
}
export function recalledMemories(memories: MemoryEntry[], agentId: string, root: string, text: string, excluded: string[] = []) {
  return memories.filter(m => m.status === 'confirmed' && !excluded.includes(m.id)
    && (m.scope === 'personal' || (m.scope === 'agent' && m.agentId === agentId) || (m.scope === 'root' && m.root === root))
    && (m.keywords === '*' || m.keywords.split(/[,，]/).some(w => w.trim() && text.includes(w.trim()))));
}
export function revisedMemory(previous: MemoryEntry, next: MemoryEntry): MemoryEntry {
  return { ...next, revision: previous.revision + 1, updatedAt: new Date().toISOString(),
    history: [...previous.history, { revision: previous.revision, text: previous.text, status: previous.status }] };
}
