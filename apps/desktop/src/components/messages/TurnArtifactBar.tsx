import { useMemo } from 'react';
import { Link } from '@peers-touch/ui';
import { Cloud, ExternalLink, FileText, Image, HardDrive, MonitorSmartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ToolArtifactRole } from '../../gen/proto/domain/agent/agent_pb';
import type { ChatFileArtifact } from '../../store/chatArtifacts';
import { useChatArtifactStore } from '../../store/chatArtifacts';
import { useChatStore } from '../../store/chat';
import { usePortalStore } from '../../store/portal';

const EMPTY_ARTIFACTS: readonly ChatFileArtifact[] = [];

interface TurnArtifactBarProps {
  turnId?: string;
  toolCallId?: string;
  attemptId?: string;
  kind?: 'file' | 'image' | 'all';
  artifactIds?: readonly string[];
  excludeArtifactIds?: readonly string[];
  placement?: 'turn' | 'tool';
  nativeItemId?: string;
}

function artifactPlacement(artifact: ChatFileArtifact): 'turn' | 'tool' {
  if (artifact.nativeSource) return artifact.nativeSource.role === ToolArtifactRole.AFTER ? 'turn' : 'tool';
  return !artifact.browserSource && (!artifact.toolSource || artifact.toolSource.role === ToolArtifactRole.AFTER)
    ? 'turn' : 'tool';
}

function artifactLocation(artifact: ChatFileArtifact, onDeviceLabel: string, stationLabel: string, originalLabel: string) {
  if (artifact.localAvailable) return { Icon: HardDrive, label: onDeviceLabel };
  if (artifact.stationObjectRef) return { Icon: Cloud, label: stationLabel };
  return { Icon: MonitorSmartphone, label: originalLabel };
}

/**
 * The single receipt-bound open owner: a stale conversation can never open an
 * artifact through a prose link or the turn card after the user navigates away.
 */
export function openTurnArtifact(artifact: ChatFileArtifact) {
  if (useChatStore.getState().currentSessionKey !== artifact.conversationId) return;
  usePortalStore.getState().openArtifact(artifact);
}

export function turnArtifactHref(artifact: ChatFileArtifact): string {
  return `peers-touch://artifact/${encodeURIComponent(artifact.conversationId)}/${encodeURIComponent(artifact.id)}`;
}

/**
 * Ordinary-user entry point to real TurnArtifact records: each completed turn
 * that produced workspace files lists them inline, and opening a row pushes the
 * Station-truth artifact into the portal detail view. Code-block pseudo-artifacts
 * extracted from message text intentionally do not appear here.
 */
export function TurnArtifactBar({
  turnId, toolCallId, attemptId, kind = 'file', artifactIds, excludeArtifactIds, placement, nativeItemId,
}: TurnArtifactBarProps) {
  const { t } = useTranslation('agent');
  const conversationId = useChatStore((state) => state.currentSessionKey);
  const conversationArtifacts = useChatArtifactStore((state) => {
    if (!turnId) return EMPTY_ARTIFACTS;
    return state.byConversationId[conversationId] ?? EMPTY_ARTIFACTS;
  });

  const turnArtifacts = useMemo(
    () => conversationArtifacts.filter((artifact) => artifact.turnId === turnId
      && artifact.toolSource?.role !== ToolArtifactRole.BEFORE
      && artifact.nativeSource?.role !== ToolArtifactRole.BEFORE
      && (!placement || artifactPlacement(artifact) === placement)
      && (kind === 'all' || (artifact.kind ?? 'file') === kind)
      && (!artifactIds || artifactIds.includes(artifact.id))
      && !excludeArtifactIds?.includes(artifact.id)
      && (!toolCallId || artifact.toolCallId === toolCallId)
      && (!nativeItemId || artifact.nativeSource?.nativeItemId === nativeItemId)
      && (!attemptId || (artifact.nativeSource?.attemptId ?? artifact.toolSource?.attemptId ?? artifact.browserSource?.attemptId) === attemptId)),
    [conversationArtifacts, turnId, toolCallId, attemptId, kind, artifactIds, excludeArtifactIds, placement, nativeItemId],
  );

  if (!turnId || turnArtifacts.length === 0) return null;

  return (
    <div className="sc-artifacts" data-pt-agent-turn-artifacts={turnId}>
      <div className="sc-artifacts__head">
        <FileText size={14} className="sc-artifacts__head-icon" />
        <span className="sc-artifacts__title">
          {t('agent.turnArtifact.title', { count: turnArtifacts.length })}
        </span>
      </div>
      <div className="sc-artifacts__card">
        {turnArtifacts.map((artifact) => {
          const { Icon, label } = artifactLocation(
            artifact,
            t('agent.portal.artifact.onDevice'),
            t('agent.portal.artifact.stationCopy'),
            t('agent.portal.artifact.originalDevice'),
          );
          return (
            <div
              key={artifact.id}
              className="sc-artifacts__row"
              data-pt-agent-turn-artifact={artifact.id}
              data-turn-artifact-turn-id={artifact.turnId}
              data-pt-agent-turn-artifact-kind={artifact.kind ?? 'file'}
            >
              {artifact.kind === 'image' ? <Image size={16} className="sc-artifacts__row-icon" />
                : <FileText size={16} className="sc-artifacts__row-icon" />}
              <Link
                href={turnArtifactHref(artifact)}
                className="sc-artifacts__link"
                title={t('agent.portal.artifact.open')}
                data-pt-agent-turn-artifact-link={artifact.id}
                data-pt-agent-turn-artifact-name
                data-pt-agent-turn-artifact-open={artifact.id}
                onClick={event => { event.preventDefault(); openTurnArtifact(artifact); }}
              >
                <span className="sc-artifacts__link-name">{artifact.name}</span>
                <span className="sc-artifacts__location" title={label}>
                  <Icon size={11} />
                  <span className="sc-artifacts__location-label">{label}</span>
                  {artifact.changeType && (
                    <span data-pt-agent-artifact-change={artifact.changeType}>
                      · {t(`agent.portal.artifact.change.${artifact.changeType}`)}
                    </span>
                  )}
                </span>
                <ExternalLink size={13} />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
