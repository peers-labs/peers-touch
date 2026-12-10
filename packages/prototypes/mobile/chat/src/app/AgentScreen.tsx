import { MobileAgentSurface } from '@peers-touch/ui-composite';
import type { CompositeTranslate, MobileAgentAction, MobileAgentModel } from '@peers-touch/ui-composite';
import zhCommon from '../../../../../locales/zh-CN/common.json';

// The mobile chat prototype keeps its Chinese presentation; the production host
// injects the active-locale translator instead.
const prototypeTranslate: CompositeTranslate = (key, options) => {
  const value = (zhCommon as unknown as Record<string, string>)[key] ?? key;
  if (!options) return value;
  return Object.entries(options).reduce(
    (next, [name, replacement]) => next.split(`{{${name}}}`).join(String(replacement)),
    value,
  );
};

/** Prototype data/actions only. The whole presentation has one shared owner. */
export function AgentScreen({ model, dispatch, onFilesPicked }: {
  model: MobileAgentModel; dispatch: (action: MobileAgentAction) => void; onFilesPicked: (files: File[]) => void;
}) {
  const sampleModel: MobileAgentModel = { ...model, topics: model.topics.map(topic => ({
    ...topic, turns: topic.turns.map(turn => ({
      ...turn,
      approval: turn.approval ?? { toolCallId: `${turn.id}:sample-approval`, title: '写入调研摘要',
        arguments: JSON.stringify({ action: 'write_file', path: '移动端 Agent 调研摘要.md', scope: '本话题成果目录' }, null, 2) },
      question: turn.question ?? { toolCallId: `${turn.id}:sample-question`, prompt: '这份摘要主要给谁看？',
        choices: ['产品与设计同事', '技术团队'], draft: model.answerDraft },
    })),
  })) };
  return <MobileAgentSurface model={sampleModel} dispatch={action => dispatch(action.type === 'answer-draft'
    ? { type: 'field', field: 'answerDraft', value: action.value } : action)} onFilesPicked={onFilesPicked} t={prototypeTranslate} />;
}
