import { describe, expect, it } from 'vitest';
import { mobileAgentTurnMarkdown } from '@peers-touch/ui-composite';
import { createMobileAgentModel } from './agent-model';
import { mobileAgentReducer as reduce } from './agent-state';

const selected = (model: ReturnType<typeof createMobileAgentModel>) => model.topics.find(topic => topic.id === model.topicId)!;
describe('public mobile process projection', () => {
  it('exports every invocation and file version in recorded order, preserving failed attempts', () => {
    const turn = selected(createMobileAgentModel('agent-complete')).turns[0];
    const exported = mobileAgentTurnMarkdown(turn);
    let previous = -1;
    for (const entry of turn.process) {
      const at = exported.indexOf(entry.title, previous + 1);
      expect(at).toBeGreaterThan(previous);
      previous = at;
    }
    expect(new Set(turn.process.map(entry => entry.id)).size).toBe(turn.process.length);
    expect(exported).toContain('退出码：1');
    expect(exported).toContain('[stderr] FAIL');
    expect(exported).toContain('修改前');
    expect(exported).toContain('修改后');
    expect(exported).toContain('其余输出未提供');
    expect(exported).toContain('原型样例');
    expect(turn.process.filter(entry => entry.kind === 'shell').length).toBeGreaterThan(5);
  });
  it('resolves a waiting question without discarding history and appends a separate pending approval', () => {
    let model = createMobileAgentModel('agent-clarification');
    const before = selected(model).turns[0];
    model = reduce(reduce(model, { type: 'field', field: 'answerDraft', value: '技术团队' }), { type: 'submit-answer' });
    const after = selected(model).turns[0];
    expect(after.process.slice(0, before.process.length).map(entry => entry.id)).toEqual(before.process.map(entry => entry.id));
    expect(after.process.find(entry => entry.kind === 'tool' && entry.name === 'ask_user')?.status).toBe('complete');
    expect(after.process[after.process.length - 1]?.status).toBe('waiting');
    expect(mobileAgentTurnMarkdown(after)).toContain('技术团队');
  });
  it('keeps a rejected file operation stopped and never adds a successful write', () => {
    let model = createMobileAgentModel('agent-approval');
    model = reduce(model, { type: 'approval', turnId: selected(model).turns[0].id, allow: false });
    const turn = selected(model).turns[0];
    expect(turn.phase).toBe('stopped');
    expect(turn.process.some(entry => entry.status === 'waiting')).toBe(false);
    expect(turn.process.some(entry => entry.kind === 'file-write')).toBe(false);
    expect(mobileAgentTurnMarkdown(turn)).toContain('文件未写入');
  });
  it('keeps exact owner readback authoritative instead of replacing it with sample history', () => {
    const model = createMobileAgentModel('agent-desktop-approval');
    const topic = selected(model);
    const records = [{ id: 'owner-1', kind: 'shell' as const, title: '原执行端命令', status: 'running' as const,
      command: 'pwd', lines: [{ id: 'line-1', stream: 'stdout' as const, text: '/original' }] }];
    const after = reduce(model, { type: 'task-readback', topicId: topic.id,
      actorId: model.actor.id, generation: model.actor.generation,
      continuation: { ...topic.continuation!, revision: topic.continuation!.revision + 1 },
      turns: [{ ...topic.turns[0], process: records, processOrigin: undefined }] });
    expect(selected(after).turns[0].process).toEqual(records);
    const exported = mobileAgentTurnMarkdown(selected(after).turns[0]);
    expect(exported).toContain('/original');
    expect(exported).not.toContain('退出码：0');
    expect(exported).not.toContain('原型样例');
  });
});
