import type { MobileAgentArtifact } from '@peers-touch/ui-composite';
import { ToolArtifactRole } from '../../gen/proto/domain/agent/agent_pb';
import { artifactKey, type AgentArtifactSnapshot } from '../../runtimes/agentArtifacts';

/** Adapt immutable original metadata to the shared view. Bodies are never
 * synthesized from final answers or mutable Desktop workspace references. */
export function projectAgentArtifacts(snapshot?: AgentArtifactSnapshot): MobileAgentArtifact[] {
  if (!snapshot) return [];
  return Object.entries(snapshot.catalogs).flatMap(([conversationId, catalog]) => {
    const versions: MobileAgentArtifact[] = catalog.versions.flatMap(version => {
      const artifact = catalog.logical.find(item => item.artifactId === version.artifactId);
      if (!artifact) return [];
      const key = artifactKey(artifact.artifactId, version.versionId);
      const preview = snapshot.previews[key];
      return [{
        id: artifact.artifactId, name: artifact.name, version: version.seq, href: '',
        content: preview?.state === 'ready' ? preview.text : '',
        native: {
          conversationId, versionId: version.versionId, sourceTurnId: version.sourceTurnId,
          state: preview?.state ?? 'unread', reason: preview?.reason, binary: preview?.binary,
          busy: !!snapshot.busy, canOutput: version.size <= 32n * 1024n * 1024n,
        },
      }];
    });
    const adopted = new Set(catalog.versions.map(item => item.sourceTurnArtifactId));
    const files: MobileAgentArtifact[] = catalog.files.filter(item => !adopted.has(item.artifactId)
      && (!item.toolSource || item.toolSource.role !== ToolArtifactRole.BEFORE)
      && !!item.name && !item.browserSource).map(item => {
      const key = artifactKey(item.artifactId, '');
      const preview = snapshot.previews[key];
      const localOnly = !item.locator?.stationObjectRef;
      return { id: item.artifactId, name: item.name, version: 1, href: '',
        content: preview?.state === 'ready' ? preview.text : '', localOnly,
        native: {
          conversationId, versionId: '', sourceTurnId: item.turnId,
          state: preview?.state ?? 'unread', reason: preview?.reason, binary: preview?.binary,
          busy: !!snapshot.busy, canOutput: !localOnly && item.size <= 32n * 1024n * 1024n,
        },
      };
    });
    return [...versions, ...files];
  });
}
