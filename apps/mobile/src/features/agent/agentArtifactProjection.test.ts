import { create } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { ArtifactVersionSchema, LogicalArtifactSchema, TurnArtifactSchema, ToolArtifactRole } from '../../gen/proto/domain/agent/agent_pb';
import { projectAgentArtifacts } from './agentArtifactProjection';
import { artifactKey } from '../../runtimes/agentArtifacts';

describe('original artifact view adaptation', () => {
  it('keeps distinct version identities, suppresses adopted file duplicates, and leaves unuploaded files unavailable', () => {
    const files = ['adopted', 'original', 'before'].map(artifactId => create(TurnArtifactSchema, {
      artifactId, conversationId: 'c1', name: `${artifactId}.txt`, turnId: 't1', size: 4n,
      toolSource: artifactId === 'before' ? { role: ToolArtifactRole.BEFORE } : undefined,
    }));
    const projected = projectAgentArtifacts({ busy: '', previews: {
      [artifactKey('report', 'v1')]: { state: 'ready', text: 'Verified v1', reason: '', binary: false },
    }, catalogs: { c1: {
      logical: [create(LogicalArtifactSchema, { artifactId: 'report', conversationId: 'c1', name: 'report.txt' })],
      versions: [1, 2].map(seq => create(ArtifactVersionSchema, {
        artifactId: 'report', versionId: `v${seq}`, seq, sourceTurnId: 't1', sourceTurnArtifactId: 'adopted', size: 4n,
      })), files, error: '',
    } } });
    expect(projected.map(item => [item.id, item.version, item.content])).toEqual([
      ['report', 1, 'Verified v1'], ['report', 2, ''], ['original', 1, ''],
    ]);
    expect(projected[1].native?.versionId).toBe('v2');
    expect(projected[2]).toMatchObject({ localOnly: true, href: '', native: { canOutput: false } });
  });
});
