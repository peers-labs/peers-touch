import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, TextArea } from '@peers-touch/ui';
import { useTranslation } from 'react-i18next';
import type { ToolCallInfo } from '../../store/chat';
import { isTerminalToolStatus, toolRuntime } from '../../runtimes/toolRuntime';
import { useChatStore } from '../../store/chat';
import { useBrowserSessionsStore } from '../../store/browserSessions';
import { useWorkbenchTabsStore } from '../../store/workbenchTabs';
import { useSessionStore } from '../../store/session';

function BrowserHandoffQuestion({ tool, prompt }: { tool: ToolCallInfo; prompt: string }) {
  const { t } = useTranslation('chat');
  const sessions = useBrowserSessionsStore((state) => state.sessionsByConversation);
  const currentTopic = useChatStore((state) => state.currentSessionKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = Object.entries(sessions).find(([, rows]) => rows.some((row) => row.handoff?.requestId === tool.id));
  const session = owner?.[1].find((row) => row.handoff?.requestId === tool.id);
  const handoff = session?.handoff;
  const waiting = tool.status === 'approval_required';
  const lost = Boolean(session && (!session.live || session.status !== 'active' ||
    !session.tabs.some((tab) => tab.tabId === handoff?.tabId)));
  const replacements = (owner?.[1] ?? []).filter((row) => row.live && row.status === 'active')
    .flatMap((row) => row.tabs.filter((tab) => {
      if (row.sessionId === session?.sessionId && tab.tabId === handoff?.tabId) return false;
      try { return new URL(tab.url).origin === handoff?.origin; } catch { return false; }
    }).map((tab) => ({ sessionId: row.sessionId, tabId: tab.tabId, title: tab.title || tab.url })));

  async function act(action: 'takeover' | 'return' | 'replace' | 'end',
    replacement?: { sessionId: string; tabId: string }) {
    if (busy || !waiting) return;
    setBusy(true);
    setError('');
    try {
      if (action !== 'end') {
        if (!owner || owner[0] !== currentTopic) throw new Error(t('chat.browserHandoff.openOriginal'));
        if (handoff?.state !== 'returned' || action !== 'return') {
          await useBrowserSessionsStore.getState().changeControl(owner[0], tool.id, action, replacement);
        }
        useWorkbenchTabsStore.getState().openTool('browser');
      }
      if (action === 'return' || action === 'end') {
        const response = await toolRuntime.submitDecision(tool.id, action === 'return',
          action === 'return' ? 'browser_returned' : undefined);
        if (!response.accepted) throw new Error(response.outcome_error?.locale_key || response.error_code);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return <div className="sc-clarify" data-pt-agent-browser-handoff={tool.id}>
    <strong className="sc-clarify__prompt">{prompt}</strong>
    {waiting && <>
      <p data-pt-agent-browser-handoff-state={lost ? 'lost' : handoff?.state ?? 'loading'}>
        {t(lost ? 'chat.browserHandoff.lost' : !handoff ? 'chat.browserHandoff.loading' :
          handoff.state === 'human' ? 'chat.browserHandoff.human' :
            handoff.state === 'returned' ? 'chat.browserHandoff.returned' : 'chat.browserHandoff.waiting')}
      </p>
      {!lost && handoff && <Button
        actionId="browser-handoff-control"
        density="compact"
        emphasis="primary"
        execution={busy ? 'pending' : undefined}
        label={t(handoff.state === 'waiting' ? 'chat.browserHandoff.takeover' : 'chat.browserHandoff.return')}
        onActivate={() => void act(handoff.state === 'waiting' ? 'takeover' : 'return')}
        data-pt-agent-browser-control={handoff.state === 'waiting' ? 'takeover' : 'return'}
      />}
      {lost && replacements.map((replacement) => <Button
        key={`${replacement.sessionId}:${replacement.tabId}`}
        actionId={`browser-handoff-replace-${replacement.tabId}`}
        density="compact"
        emphasis="secondary"
        execution={busy ? 'pending' : undefined}
        label={t('chat.browserHandoff.replace', { title: replacement.title })}
        onActivate={() => void act('replace', replacement)}
        data-pt-agent-browser-replacement={replacement.tabId}
      />)}
      {lost && <Button actionId="browser-handoff-open-browser" density="compact" emphasis="secondary"
        label={t('chat.browserHandoff.openBrowser')}
        onActivate={() => useWorkbenchTabsStore.getState().openTool('browser')} />}
      <Button actionId="browser-handoff-end" density="compact" emphasis="secondary"
        execution={busy ? 'pending' : undefined} label={t('chat.browserHandoff.end')}
        onActivate={() => void act('end')} data-pt-agent-browser-control="end" />
    </>}
    {!waiting && <p>{t(tool.status === 'denied' || tool.status === 'cancelled'
      ? 'chat.browserHandoff.ended' : 'chat.browserHandoff.resumed')}</p>}
    {error && <p className="sc-clarify__error">{t(error)}</p>}
  </div>;
}

export function ClarificationQuestion({ tool }: { tool: ToolCallInfo }) {
  const { t } = useTranslation('chat');
  const [answer, setAnswer] = useState('');
  const [other, setOther] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const session = useSessionStore((state) => state.currentUser);
  const station = useSessionStore((state) => state.stationPeerId);
  const epoch = useSessionStore((state) => state.sessionEpoch);
  const topic = useChatStore((state) => state.currentSessionKey);
  const identity = useMemo(() => session?.actorPtid && station && topic ? {
    actor: session.actorPtid, station, epoch, topic, toolCall: tool.id,
    revision: tool.decisionRevision ?? 0, payloadHash: tool.payloadHash || tool.args || '',
  } : null, [session?.actorPtid, station, epoch, topic, tool.id, tool.decisionRevision, tool.payloadHash, tool.args]);
  const view = useRef({ identity, generation: 0 });
  if (view.current.identity !== identity) {
    view.current = { identity, generation: view.current.generation + 1 };
  }
  let question: { prompt?: string; choices?: string[]; browser?: { session_id: string; tab_id: string } } = {};
  try { question = JSON.parse(tool.args || '{}'); } catch { /* Station rejects malformed questions. */ }
  const waiting = tool.status === 'approval_required';
  const settled = isTerminalToolStatus(tool.status);
  const choices = Array.isArray(question.choices) ? question.choices : [];
  useEffect(() => {
    setAnswer('');
    setOther(false);
    setSubmitting(false);
    setError('');
    if (!identity || question.browser) return;
    const generation = view.current.generation;
    if (!waiting) {
      if (settled) toolRuntime.questionDrafts.remove(identity);
      return;
    }
    void toolRuntime.questionDrafts.load(identity).then((draft) => {
      if (generation !== view.current.generation || !draft) return;
      setAnswer(draft.answer);
      setOther(draft.other);
    }).catch(() => undefined);
    return () => { view.current.generation += 1; };
  }, [identity, waiting, settled, Boolean(question.browser)]);

  function changeAnswer(value: string, custom = other) {
    setAnswer(value);
    setOther(custom);
    if (identity) toolRuntime.questionDrafts.save(identity, { answer: value, other: custom });
  }

  async function submit() {
    if (submitting || !waiting || !answer.trim()) return;
    setSubmitting(true);
    setError('');
    const generation = view.current.generation;
    try {
      const response = await toolRuntime.submitDecision(tool.id, true, answer.trim());
      if (generation !== view.current.generation) return;
      if (!response.accepted) setError(response.outcome_error?.locale_key || response.error_code);
      else if (identity) toolRuntime.questionDrafts.remove(identity);
    } catch (cause) {
      if (generation === view.current.generation) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (generation === view.current.generation) setSubmitting(false);
    }
  }
  if (question.browser) return <BrowserHandoffQuestion tool={tool} prompt={question.prompt ?? ''} />;

  return (
    <div className="sc-clarify" data-pt-agent-clarification={tool.id}>
      <strong className="sc-clarify__prompt">{question.prompt}</strong>
      {waiting && (
        <>
          <div className="sc-clarify__choices">
            {choices.map((choice) => (
              <Button
                key={choice}
                actionId={`clarification-choice-${choice}`}
                density="compact"
                emphasis={!other && answer === choice ? 'primary' : 'secondary'}
                label={choice}
                availability={submitting ? { kind: 'disabled', reason: t('chat.clarification.submitting') } : undefined}
                onActivate={() => changeAnswer(choice, false)}
                data-pt-agent-clarification-choice={choice}
              />
            ))}
            {choices.length > 0 && (
              <Button
                actionId="clarification-other"
                density="compact"
                emphasis={other ? 'primary' : 'secondary'}
                label={t('chat.clarification.other')}
                availability={submitting ? { kind: 'disabled', reason: t('chat.clarification.submitting') } : undefined}
                onActivate={() => changeAnswer('', true)}
                data-pt-agent-clarification-other
              />
            )}
          </div>
          {(other || choices.length === 0) && (
            <TextArea
              className="sc-clarify__input"
              aria-label={question.prompt || t('chat.clarification.answer')}
              value={answer}
              disabled={submitting}
              maxLength={4000}
              rows={3}
              onChange={(event) => changeAnswer(event.target.value)}
              data-pt-agent-clarification-input
            />
          )}
          <Button
            actionId="clarification-submit"
            density="compact"
            emphasis="primary"
            execution={submitting ? 'pending' : undefined}
            label={t('chat.clarification.submit')}
            availability={!answer.trim() ? { kind: 'disabled', reason: t(
              other || choices.length === 0 ? 'chat.clarification.answerRequired' : 'chat.clarification.choiceRequired',
            ) } : undefined}
            onActivate={() => void submit()}
            data-pt-agent-clarification-submit
          />
        </>
      )}
      {tool.result && (
        <p className="sc-clarify__answer" data-pt-agent-clarification-answer>
          {tool.result}
        </p>
      )}
      {error && <p className="sc-clarify__error">{t(error)}</p>}
    </div>
  );
}
