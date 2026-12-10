import { Button, CopyButton, Icon, Link } from '@peers-touch/ui';
import type { MobileAgentAction, MobileAgentMessageSelection, MobileAgentModel } from './mobile-agent.types';
import { mobileAgentMessageReason, mobileAgentMessageSelection, mobileAgentTurnMarkdown } from './mobile-agent-message';

export function MobileAgentMessageActions({ model, selection, dispatch }: {
  model: MobileAgentModel;
  selection: MobileAgentMessageSelection;
  dispatch: (action: MobileAgentAction) => void;
}) {
  const source = mobileAgentMessageSelection(model, selection);
  if (!source) return <p role="status">这条回答已不可访问。请关闭后重新选择。</p>;
  const { turn } = source;
  const disable = (reason: string) => reason ? { kind: 'disabled' as const, reason } : undefined;
  const row = (intent: 'regenerate' | 'continue' | 'fork' | 'forward' | 'delete', label: string,
    iconId: 'rotate-cw' | 'chevron-right' | 'git-branch' | 'forward' | 'delete') => {
    const reason = mobileAgentMessageReason(model, selection, intent);
    return <Button actionId={`agent.answer.${intent}`} emphasis="quiet" fullWidth contentAlign="start"
      className="ptc-mobile-agent-message-action" tone={intent === 'delete' ? 'danger' : 'neutral'}
      leading={<Icon iconId={iconId} size={18} />} availability={disable(reason)}
      onActivate={() => intent === 'forward' || intent === 'delete'
        ? dispatch({ type: 'overlay', value: { ...selection, kind: intent === 'forward' ? 'forward-message' : 'delete-message' } })
        : dispatch({ type: 'message-action', ...selection, intent })}>
      <span><span>{label}</span>{reason && <small>{reason}</small>}</span>
    </Button>;
  };
  return <div className="ptc-mobile-agent-message-actions">
    <div role="group" aria-label="回答内容">
      <CopyButton actionId="agent.answer.copy" text={turn.output} label="复制回答" copiedLabel="已复制"
        emphasis="quiet" fullWidth contentAlign="start" className="ptc-mobile-agent-message-action"
        availability={disable(!turn.output || turn.answerDeleted ? '没有可复制的回答。' : '')}
        onCopyError={() => dispatch({ type: 'notice', value: '未能复制，请选择正文后使用系统复制。' })} />
      {row('regenerate', '重新生成', 'rotate-cw')}
      {row('continue', '继续生成', 'chevron-right')}
    </div>
    <div role="group" aria-label="继续使用">
      {row('fork', '从这里创建分支', 'git-branch')}
      <Button actionId="agent.answer.thread" emphasis="quiet" fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action" leading={<Icon iconId="message-square-more" size={18} />}
        availability={disable('手机原型暂未接入线程，可创建分支话题。')}>
        <span><span>发起线程</span><small>手机原型暂未接入，可创建分支话题。</small></span>
      </Button>
      <Button actionId="agent.answer.translate" emphasis="quiet" fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action" leading={<Icon iconId="languages" size={18} />}
        availability={disable('手机原型暂未接入翻译服务，可复制回答。')}>
        <span><span>翻译回答</span><small>手机原型暂未接入，可复制回答。</small></span>
      </Button>
      {row('forward', '转发给 Agent', 'forward')}
    </div>
    <div role="group" aria-label="过程与成果">
      {!!turn.process.length && <Button actionId="agent.answer.process" label="查看工作过程" emphasis="quiet"
        leading={<Icon iconId="activity" size={18} />} fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action"
        onActivate={() => dispatch({ type: 'overlay', value: { ...selection, kind: 'turn-details' } })} />}
      {!!turn.artifacts.length && <Button actionId="agent.answer.artifacts" label="查看本轮成果" emphasis="quiet"
        leading={<Icon iconId="file-text" size={18} />} fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action"
        onActivate={() => {
          const artifact = [...turn.artifacts].sort((a, b) => b.version - a.version)[0];
          dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version: artifact.version } });
        }} />}
      <Link emphasis="quiet" className="ptc-mobile-agent-message-download" href={`data:text/markdown;charset=utf-8,${encodeURIComponent(mobileAgentTurnMarkdown(turn))}`}
        download={`agent-turn-${turn.id}.md`} aria-label="导出本轮 Markdown" data-action-id="agent.answer.export">
        <Icon iconId="download" size={18} /><span>导出本轮 Markdown</span>
      </Link>
    </div>
    <div role="group" aria-label="删除回答">{row('delete', '删除回答', 'delete')}</div>
  </div>;
}
