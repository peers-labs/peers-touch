import { useTranslation } from 'react-i18next';
import type { ToolResultContents } from '../../gen/proto/domain/agent/agent_pb';
import type { ChatFileArtifact } from '../../store/chatArtifacts';
import { useChatArtifactStore } from '../../store/chatArtifacts';
import { useChatStore } from '../../store/chat';
import { matchesToolResultResource } from '../../services/toolResultContents';
import { TurnArtifactBar } from './TurnArtifactBar';

const EMPTY_ARTIFACTS: readonly ChatFileArtifact[] = [];

export function ToolResultContentsView({
  contents, turnId, toolCallId,
}: { contents: ToolResultContents; turnId: string; toolCallId: string }) {
  const { t } = useTranslation('agent');
  const conversationId = useChatStore((state) => state.currentSessionKey);
  const artifacts = useChatArtifactStore((state) => state.byConversationId[conversationId] ?? EMPTY_ARTIFACTS);
  const resources = contents.items.flatMap((item) => item.content.case === 'resource' ? [item.content.value] : []);
  const matches = resources.filter((resource) => artifacts.some((artifact) => matchesToolResultResource(
    resource, artifact, conversationId, turnId, toolCallId,
  )));
  return (
    <div className="sc-tool-stack" data-pt-tool-contents={toolCallId}>
      {contents.items.map((item, index) => item.content.case === 'text'
        ? <pre className="sc-tool-pre" key={index}>{item.content.value}</pre> : null)}
      <TurnArtifactBar turnId={turnId} toolCallId={toolCallId} kind="all"
        artifactIds={matches.map((resource) => resource.artifactId)} />
      {resources.filter((resource) => !matches.includes(resource)).map((resource) => (
        <div className="sc-tool-warn" key={resource.artifactId} data-pt-tool-resource-unavailable={resource.artifactId}>
          {resource.name} · {t('agent.portal.artifact.originalDeviceHelp')}
        </div>
      ))}
    </div>
  );
}
