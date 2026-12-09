import { create } from '@bufbuild/protobuf';
import { describe, expect, it, vi } from 'vitest';
import { ArtifactVersionSchema, LogicalArtifactSchema, TurnArtifactSchema } from '../gen/proto/domain/agent/agent_pb';
import type { AgentGateway } from '../services/gateways/agentGateway';
import type { MobileAuthSession } from '../features/auth/authSession';
import type { AgentArtifactPort, AgentArtifactReadback } from '../services/agentArtifacts';
import { artifactKey, createAgentArtifacts } from './agentArtifacts';

const session: MobileAuthSession = { stationPeerId: 'station', actorRef: { ptid: 'alice' }, sessionId: 'session',
  deviceId: 'phone', lifecycleGeneration: 1, authenticatedAt: 1, stationUrl: 'https://station.test' };
function harness() {
  let generation = 1;
  let count = 0;
  const gateway = {
    listArtifacts: vi.fn(async () => ({ artifacts: [create(LogicalArtifactSchema, {
      artifactId: 'report', conversationId: 'c1', currentVersionId: 'v2', currentSeq: 2, name: 'report.md',
    })] })),
    listTurnArtifacts: vi.fn(async () => ({ artifacts: [create(TurnArtifactSchema, {
      artifactId: 'desktop-file', conversationId: 'c1', turnId: 't1', name: 'local.txt',
    })] })),
    listArtifactVersions: vi.fn(async () => ({ versions: [1, 2].map(seq => create(ArtifactVersionSchema, {
      artifactId: 'report', versionId: `v${seq}`, seq, createdBy: 'alice', sourceTurnId: `t${seq}`,
    })) })),
  };
  const port: AgentArtifactPort = {
    requestId: () => `request-${++count}`, cancel: vi.fn(async () => {}),
    execute: vi.fn<AgentArtifactPort['execute']>(async (_session, _id, target, operation) => ({
      name: 'report.md', contentType: 'text/markdown', reason: '', text: `Original ${target.versionId}`,
      state: operation === 'read' ? 'ready' : 'completed',
    })),
  };
  const publish = vi.fn();
  const artifacts = createAgentArtifacts({ active: () => ({
    session, generation, gateway: gateway as unknown as AgentGateway, signal: new AbortController().signal,
  }), current: value => value === generation, publish }, port);
  return { artifacts, gateway, port, publish, fence() { generation += 1; artifacts.fence(); } };
}

describe('Mobile exact original artifacts', () => {
  it('reads and downloads selected v1 while current is v2 without using cached body as output', async () => {
    const h = harness();
    await h.artifacts.load('c1', ['t1', 't2']);
    await h.artifacts.read('c1', 'report', 1);
    expect(h.artifacts.get().previews[artifactKey('report', 'v1')].text).toBe('Original v1');
    await h.artifacts.output('c1', 'report', 1, 'download');
    expect(h.port.execute).toHaveBeenLastCalledWith(session, 'request-2',
      { conversationId: 'c1', artifactId: 'report', versionId: 'v1' }, 'download');
    expect(() => h.artifacts.target('c1', 'report', 3)).toThrow('artifactMissing');
  });
  it('discards a delayed v1 preview after the reader switches to v2', async () => {
    const h = harness();
    await h.artifacts.load('c1', []);
    let resolve!: (result: AgentArtifactReadback) => void;
    vi.mocked(h.port.execute).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const first = h.artifacts.read('c1', 'report', 1);
    await h.artifacts.read('c1', 'report', 2);
    resolve({ state: 'ready', reason: '', text: 'late v1', name: 'report.md', contentType: 'text/markdown' });
    await first;
    expect(h.artifacts.get().previews).toEqual({
      [artifactKey('report', 'v2')]: { state: 'ready', text: 'Original v2', reason: '', binary: false },
    });
  });
  it('removes cached text on a rejected fresh read and retains no previous-account callbacks', async () => {
    const h = harness();
    await h.artifacts.load('c1', []);
    await h.artifacts.read('c1', 'report', 1);
    vi.mocked(h.port.execute).mockRejectedValueOnce(new Error('mobile.agent.artifactUnauthorized'));
    await h.artifacts.read('c1', 'report', 1);
    expect(h.artifacts.get().previews[artifactKey('report', 'v1')]).toMatchObject({ state: 'failed', text: '' });
    let resolve!: (result: AgentArtifactReadback) => void;
    vi.mocked(h.port.execute).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const old = h.artifacts.read('c1', 'report', 2);
    h.fence();
    resolve({ state: 'ready', reason: '', text: 'foreign', name: 'report.md', contentType: 'text/markdown' });
    await old;
    expect(h.artifacts.get()).toEqual({ catalogs: {}, previews: {}, busy: '' });
    expect(h.port.cancel).toHaveBeenCalledWith('request-3');
  });
  it('accepts system cancellation without reporting completion or retaining a busy lock', async () => {
    const h = harness();
    await h.artifacts.load('c1', []);
    vi.mocked(h.port.execute).mockResolvedValueOnce({
      state: 'cancelled', reason: '', text: null, name: 'report.md', contentType: 'text/markdown',
    });
    expect(await h.artifacts.output('c1', 'report', 2, 'share')).toBe('cancelled');
    expect(h.artifacts.get().busy).toBe('');
    expect(h.artifacts.get().previews).toEqual({});
  });
  it('refuses foreign versions and malformed source lists', async () => {
    const h = harness();
    h.gateway.listArtifactVersions.mockResolvedValueOnce({ versions: [
      create(ArtifactVersionSchema, { artifactId: 'report', versionId: 'foreign', seq: 1, createdBy: 'bob' }),
    ] });
    await h.artifacts.load('c1', []);
    expect(h.artifacts.get().catalogs.c1.versions).toEqual([]);
    expect(() => h.artifacts.target('c1', 'report', 1)).toThrow('artifactMissing');
    expect(h.port.execute).not.toHaveBeenCalled();
  });
  it('refuses two visible version numbers that resolve to the same original version', async () => {
    const h = harness();
    h.gateway.listArtifactVersions.mockResolvedValueOnce({ versions: [1, 2].map(seq =>
      create(ArtifactVersionSchema, { artifactId: 'report', versionId: 'v1', seq, createdBy: 'alice' })) });
    await h.artifacts.load('c1', ['t1']);
    await expect(h.artifacts.read('c1', 'report', 2)).rejects.toThrow('artifactMissing');
    expect(h.artifacts.get().catalogs.c1).toMatchObject({ logical: [], versions: [], files: [] });
    expect(h.port.execute).not.toHaveBeenCalled();
  });
  it('refuses duplicate resource identities and files outside the requested original Turns', async () => {
    for (const mode of ['duplicate-logical', 'duplicate-file', 'logical-file-collision', 'wrong-turn']) {
      const h = harness();
      if (mode === 'duplicate-logical') {
        const response = await h.gateway.listArtifacts();
        h.gateway.listArtifacts.mockResolvedValueOnce({ artifacts: [...response.artifacts, ...response.artifacts] });
      } else {
        const response = await h.gateway.listTurnArtifacts();
        h.gateway.listTurnArtifacts.mockResolvedValueOnce({ artifacts: mode === 'duplicate-file'
          ? [...response.artifacts, ...response.artifacts]
          : [create(TurnArtifactSchema, { ...response.artifacts[0],
            ...(mode === 'wrong-turn' ? { turnId: 'other-turn' } : { artifactId: 'report' }) })] });
      }
      await h.artifacts.load('c1', ['t1']);
      expect(h.artifacts.get().catalogs.c1.files, mode).toEqual([]);
      expect(() => h.artifacts.target('c1', 'report', 1), mode).toThrow('artifactMissing');
      expect(h.port.execute, mode).not.toHaveBeenCalled();
    }
  });
  it('rejects an ambiguous restored catalog before publishing it or contacting native', async () => {
    const h = harness();
    await h.artifacts.load('c1', []);
    const original = h.artifacts.get().catalogs;
    const catalog = original.c1;
    const versions = catalog.versions.map(item => create(ArtifactVersionSchema, { ...item, versionId: 'v1' }));
    expect(() => h.artifacts.restore({ c1: { ...catalog, versions } })).toThrow('artifactCatalogMismatch');
    expect(h.artifacts.get().catalogs).toBe(original);
    expect(h.port.execute).not.toHaveBeenCalled();
    expect(() => h.artifacts.restore({ c1: { ...catalog, logical: catalog.logical.map(item =>
      create(LogicalArtifactSchema, { ...item, currentSeq: 1 })) } })).toThrow('artifactCatalogMismatch');
  });
});
