import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AgentInterventionBar,
  type AgentInterventionDecision,
  type InterventionTranslator,
} from '@peers-touch/ui-composite/agent-intervention';
import type { ToolCallInfo } from '../../store/chat';
import {
  continueAgentWithoutTool,
  logToolDecisionFailure,
  rejectAgentToolWithReason,
  submitAgentToolDecision,
} from '../../runtimes/toolRuntime';
import { useAgentPermissionModeStore } from '../../store/agentPermissionMode';
import {
  interventionDecisionToApproval,
  toolCallToInterventionRequest,
} from './interventionMapping';

export interface ToolInterventionBlockProps {
  tool: ToolCallInfo;
  /** Optional override for the mapped request (tests/story). */
  request?: ReturnType<typeof toolCallToInterventionRequest>;
}

/**
 * Flag-gated host for the v2 numbered intervention bar inside the real tool
 * card. Decisions are submitted through the existing Station decision intent:
 * allow-once -> approved; plain reject -> continue-without-tool recovery;
 * reject-with-reason -> the same recovery command carrying `answer`, which
 * Station injects into the model-facing denial note. The mapper enables
 * SESSION grants for all families and folder-level WORKSPACE grants for file
 * calls; shell WORKSPACE stays withheld because shell grants are exact argv.
 *
 * All copy is resolved through react-i18next (`chat` namespace,
 * `chat.tool.intervention.*`). The literal `t('…')` calls in the translator
 * keep tooling/scripts/check-desktop-locales.mjs statically covering every
 * composite key; the composite itself stays free of the host locales package.
 */
export function ToolInterventionBlock({ tool, request }: ToolInterventionBlockProps) {
  const { t } = useTranslation('chat');
  const [submitting, setSubmitting] = useState(false);
  const interventionRequest = request ?? toolCallToInterventionRequest(tool);
  const permissionMode = useAgentPermissionModeStore((state) => state.mode);
  const setPermissionMode = useAgentPermissionModeStore((state) => state.setMode);

  const translate = useCallback<InterventionTranslator>((key, vars) => {
    switch (key) {
      case 'title':
        return t('chat.tool.intervention.title');
      case 'batch':
        return t('chat.tool.intervention.batch');
      case 'once':
        return t('chat.tool.intervention.once');
      case 'onceHint':
        return t('chat.tool.intervention.onceHint');
      case 'remember':
        return t('chat.tool.intervention.remember');
      case 'rememberHint':
        return t('chat.tool.intervention.rememberHint');
      case 'reject':
        return t('chat.tool.intervention.reject');
      case 'rejectPlaceholder':
        return t('chat.tool.intervention.rejectPlaceholder');
      case 'session':
        return t('chat.tool.intervention.session');
      case 'workspace':
        return t('chat.tool.intervention.workspace');
      case 'stop':
        return t('chat.tool.intervention.stop');
      case 'auto':
        return t('chat.tool.intervention.auto');
      case 'submit':
        return t('chat.tool.intervention.submit');
      case 'submitHint':
        return t('chat.tool.intervention.submitHint');
      case 'root':
        return t('chat.tool.intervention.root');
      case 'chars':
        return t('chat.tool.intervention.chars', vars);
      case 'timeout':
        return t('chat.tool.intervention.timeout', vars);
      case 'env':
        return t('chat.tool.intervention.env');
      case 'matches':
        return t('chat.tool.intervention.matches', vars);
      case 'outOfRootTitle':
        return t('chat.tool.intervention.outOfRootTitle');
      case 'outOfRootDesc':
        return t('chat.tool.intervention.outOfRootDesc', vars);
      case 'blacklistTitle':
        return t('chat.tool.intervention.blacklistTitle');
      case 'blacklistDesc':
        return t('chat.tool.intervention.blacklistDesc', vars);
      case 'modeLabel':
        return t('chat.tool.intervention.modeLabel');
      case 'modeAsk':
        return t('chat.tool.intervention.modeAsk');
      case 'modeAskDesc':
        return t('chat.tool.intervention.modeAskDesc');
      case 'modeAcceptEdits':
        return t('chat.tool.intervention.modeAcceptEdits');
      case 'modeAcceptEditsDesc':
        return t('chat.tool.intervention.modeAcceptEditsDesc');
      case 'modeTrusted':
        return t('chat.tool.intervention.modeTrusted');
      case 'modeTrustedDesc':
        return t('chat.tool.intervention.modeTrustedDesc');
      case 'modePlan':
        return t('chat.tool.intervention.modePlan');
      case 'modePlanDesc':
        return t('chat.tool.intervention.modePlanDesc');
      case 'modeUnavailable':
        return t('chat.tool.intervention.modeUnavailable');
      case 'dmBadge':
        return t('chat.tool.intervention.dmBadge');
      case 'cliBadge':
        return t('chat.tool.intervention.cliBadge');
      case 'allowlist':
        return t('chat.tool.intervention.allowlist');
      default:
        return key;
    }
  }, [t]);

  const handleDecision = (decision: AgentInterventionDecision) => {
    if (submitting) return;
    const intent = interventionDecisionToApproval(decision);
    // Durable scope only rides a remember decision. The mapper offers
    // SESSION for every family and WORKSPACE only for file calls.
    const grantScope = decision.choice === 'remember' ? decision.scope : undefined;
    setSubmitting(true);
    const work = intent.approved
      ? submitAgentToolDecision(tool.id, true, intent.answer, grantScope)
      : intent.answer
        ? rejectAgentToolWithReason(tool.id, intent.answer)
        : continueAgentWithoutTool(tool.id);
    void work
      .catch((error: unknown) => logToolDecisionFailure(tool.id, error))
      .finally(() => setSubmitting(false));
  };

  // The CAS adapter must return the shared composite surface directly (the
  // authority resolver binds the JSX tag to the composite export). Decision
  // state stays local to this host; the submitting guard prevents double
  // dispatch while the composite renders its own busy/disabled affordances.
  return (
    <AgentInterventionBar
      request={interventionRequest}
      mode={permissionMode}
      onModeChange={(mode) => void setPermissionMode(mode)}
      lang={typeof navigator !== 'undefined' && navigator.language?.startsWith('en') ? 'en' : 'zh'}
      t={translate}
      onDecision={handleDecision}
    />
  );
}
