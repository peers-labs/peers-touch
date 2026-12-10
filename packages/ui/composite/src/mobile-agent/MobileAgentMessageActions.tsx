import { Button, CopyButton, Icon, Link } from '@peers-touch/ui';
import type { CompositeTranslate } from '../i18n';
import type { MobileAgentAction, MobileAgentMessageSelection, MobileAgentModel } from './mobile-agent.types';
import { mobileAgentMessageReason, mobileAgentMessageSelection, mobileAgentTurnMarkdown } from './mobile-agent-message';

export function MobileAgentMessageActions({ model, selection, dispatch, t }: {
  model: MobileAgentModel;
  selection: MobileAgentMessageSelection;
  dispatch: (action: MobileAgentAction) => void;
  t: CompositeTranslate;
}) {
  const source = mobileAgentMessageSelection(model, selection);
  if (!source) return <p role="status">{t('mobile.agent.ui.actions.answerUnavailable')}</p>;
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
    <div role="group" aria-label={t('mobile.agent.ui.actions.groupContent')}>
      <CopyButton actionId="agent.answer.copy" text={turn.output} label={t('mobile.agent.ui.actions.copyAnswer')} copiedLabel={t('mobile.agent.ui.common.copied')}
        emphasis="quiet" fullWidth contentAlign="start" className="ptc-mobile-agent-message-action"
        availability={disable(!turn.output || turn.answerDeleted ? t('mobile.agent.ui.actions.noCopyableAnswer') : '')}
        onCopyError={() => dispatch({ type: 'notice', value: t('mobile.agent.ui.actions.copyFailedNotice') })} />
      {row('regenerate', t('mobile.agent.ui.actions.regenerate'), 'rotate-cw')}
      {row('continue', t('mobile.agent.ui.actions.continueGenerate'), 'chevron-right')}
    </div>
    <div role="group" aria-label={t('mobile.agent.ui.actions.groupContinue')}>
      {row('fork', t('mobile.agent.ui.actions.forkHere'), 'git-branch')}
      <Button actionId="agent.answer.thread" emphasis="quiet" fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action" leading={<Icon iconId="message-square-more" size={18} />}
        availability={disable(t('mobile.agent.ui.actions.threadUnavailableReason'))}>
        <span><span>{t('mobile.agent.ui.actions.threadTitle')}</span><small>{t('mobile.agent.ui.actions.threadHint')}</small></span>
      </Button>
      <Button actionId="agent.answer.translate" emphasis="quiet" fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action" leading={<Icon iconId="languages" size={18} />}
        availability={disable(t('mobile.agent.ui.actions.translateUnavailableReason'))}>
        <span><span>{t('mobile.agent.ui.actions.translateTitle')}</span><small>{t('mobile.agent.ui.actions.translateHint')}</small></span>
      </Button>
      {row('forward', t('mobile.agent.ui.actions.forward'), 'forward')}
    </div>
    <div role="group" aria-label={t('mobile.agent.ui.actions.groupProcess')}>
      {!!turn.process.length && <Button actionId="agent.answer.process" label={t('mobile.agent.ui.actions.viewProcess')} emphasis="quiet"
        leading={<Icon iconId="activity" size={18} />} fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action"
        onActivate={() => dispatch({ type: 'overlay', value: { ...selection, kind: 'turn-details' } })} />}
      {!!turn.artifacts.length && <Button actionId="agent.answer.artifacts" label={t('mobile.agent.ui.actions.viewArtifacts')} emphasis="quiet"
        leading={<Icon iconId="file-text" size={18} />} fullWidth contentAlign="start"
        className="ptc-mobile-agent-message-action"
        onActivate={() => {
          const artifact = [...turn.artifacts].sort((a, b) => b.version - a.version)[0];
          dispatch({ type: 'overlay', value: { kind: 'artifact', artifactId: artifact.id, version: artifact.version } });
        }} />}
      <Link emphasis="quiet" className="ptc-mobile-agent-message-download" href={`data:text/markdown;charset=utf-8,${encodeURIComponent(mobileAgentTurnMarkdown(turn))}`}
        download={`agent-turn-${turn.id}.md`} aria-label={t('mobile.agent.ui.actions.exportAria')} data-action-id="agent.answer.export">
        <Icon iconId="download" size={18} /><span>{t('mobile.agent.ui.actions.export')}</span>
      </Link>
    </div>
    <div role="group" aria-label={t('mobile.agent.ui.actions.groupDelete')}>{row('delete', t('mobile.agent.ui.actions.deleteAnswer'), 'delete')}</div>
  </div>;
}
