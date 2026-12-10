import type { ArtifactVersion, LogicalArtifact, TurnArtifact } from '../gen/proto/domain/agent/agent_pb';
import { agentArtifactPort, type AgentArtifactPort, type AgentArtifactTarget } from '../services/agentArtifacts';
import type { AgentGateway } from '../services/gateways/agentGateway';
import type { MobileAuthSession } from '../features/auth/authSession';

export interface AgentArtifactPreview {
  state: 'loading' | 'ready' | 'failed';
  text: string;
  binary: boolean;
  reason: string;
}
export interface AgentArtifactCatalog {
  logical: readonly LogicalArtifact[];
  versions: readonly ArtifactVersion[];
  files: readonly TurnArtifact[];
  error: string;
}
export interface AgentArtifactSnapshot {
  catalogs: Readonly<Record<string, AgentArtifactCatalog>>;
  previews: Readonly<Record<string, AgentArtifactPreview>>;
  busy: string;
}
const uniqueIds = (ids: readonly string[]) => ids.every(Boolean) && new Set(ids).size === ids.length;

/** Live and restored metadata must identify the same exact immutable version. */
export function assertAgentArtifactCatalog(
  conversationId: string, catalog: AgentArtifactCatalog, actorPtid: string, turnIds: readonly string[] = [],
): void {
  const { logical, versions, files } = catalog;
  const requestedTurns = new Set(turnIds);
  if (!conversationId || logical.length > 100 || files.length > 300 || versions.length > 10_000
    || !uniqueIds([...logical.map(item => item.artifactId), ...files.map(item => item.artifactId)])
    || !uniqueIds(versions.map(item => item.versionId))
    || logical.some(item => item.conversationId !== conversationId)
    || files.some(item => item.conversationId !== conversationId || !item.turnId
      || (requestedTurns.size > 0 && !requestedTurns.has(item.turnId)))
    || versions.some(item => item.createdBy !== actorPtid || !Number.isInteger(item.seq) || item.seq < 1
      || !logical.some(artifact => artifact.artifactId === item.artifactId))) {
    throw new Error('mobile.agent.artifactCatalogMismatch');
  }
  for (const artifact of logical) {
    const rows = versions.filter(item => item.artifactId === artifact.artifactId);
    if (rows.length > 100 || new Set(rows.map(item => item.seq)).size !== rows.length
      || (artifact.currentVersionId
        ? !rows.some(item => item.versionId === artifact.currentVersionId && item.seq === artifact.currentSeq)
        : artifact.currentSeq !== 0)) {
      throw new Error('mobile.agent.artifactCatalogMismatch');
    }
  }
}
interface ArtifactOwner {
  active(): { session: MobileAuthSession; generation: number; gateway: AgentGateway; signal: AbortSignal };
  current(generation: number): boolean;
  publish(snapshot: AgentArtifactSnapshot): void;
  save?(catalogs: Readonly<Record<string, AgentArtifactCatalog>>): Promise<void>;
}
export const artifactKey = (artifactId: string, versionId: string) => JSON.stringify([artifactId, versionId]);
const failure = (error: unknown) => {
  const value = error instanceof Error ? error.message
    : error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
  if (value.includes('artifactLocalOnly')) return '文件仅在原电脑，尚未上传。';
  if (value.includes('artifactTooLarge')) return '文件超过手机 32 MiB 的读取上限，请在原电脑下载。';
  if (value.includes('artifactChanged')) return '原文件校验失败。请重新读取原成果。';
  if (value.includes('artifactUnauthorized')) return '这份成果已无法访问。请重新连接确认权限。';
  return '成果读取失败。请关闭后重新选择。';
};
const empty = (): AgentArtifactSnapshot => ({ catalogs: {}, previews: {}, busy: '' });

/** The session runtime owns bounded metadata and a single authorized preview.
 * Immutable bodies are always read through native, never derived from messages. */
export function createAgentArtifacts(owner: ArtifactOwner, port: AgentArtifactPort = agentArtifactPort) {
  let snapshot = empty();
  let epoch = 0;
  const requests = new Set<string>();
  const loads = new Map<string, Promise<void>>();
  let saves: Promise<void> = Promise.resolve();
  const publish = (next: Partial<AgentArtifactSnapshot>) => {
    snapshot = { ...snapshot, ...next }; owner.publish(snapshot);
  };
  function target(conversationId: string, artifactId: string, version: number): AgentArtifactTarget {
    const catalog = snapshot.catalogs[conversationId];
    const logical = catalog?.logical.find(item => item.artifactId === artifactId);
    if (logical) {
      const original = catalog.versions.find(item => item.artifactId === artifactId && item.seq === version);
      if (!original) throw new Error('mobile.agent.artifactMissing');
      return { conversationId, artifactId, versionId: original.versionId };
    }
    if (version !== 1 || !catalog?.files.some(item => item.artifactId === artifactId)) {
      throw new Error('mobile.agent.artifactMissing');
    }
    return { conversationId, artifactId, versionId: '' };
  }
  async function execute(conversationId: string, artifactId: string, version: number,
    operation: 'read' | 'download' | 'share') {
    const active = owner.active();
    const original = target(conversationId, artifactId, version);
    const key = artifactKey(original.artifactId, original.versionId);
    const requestId = port.requestId();
    const selectedEpoch = operation === 'read' ? ++epoch : epoch;
    if (operation !== 'read' && snapshot.busy) throw new Error('系统正在处理上一份文件。');
    requests.add(requestId);
    if (operation === 'read') publish({ previews: { [key]: { state: 'loading', text: '', binary: false, reason: '' } } });
    else publish({ busy: key });
    try {
      const result = await port.execute(active.session, requestId, original, operation);
      if (!owner.current(active.generation) || (operation === 'read' && selectedEpoch !== epoch)) return;
      if (operation === 'read') {
        if (result.state !== 'ready') throw new Error(result.reason);
        publish({ previews: { [key]: { state: 'ready', text: result.text ?? '', binary: result.text === null, reason: '' } } });
      } else if (!['completed', 'cancelled'].includes(result.state)) {
        throw new Error(result.reason || '系统无法处理此文件。');
      }
      return result.state;
    } catch (error) {
      if (owner.current(active.generation) && (operation !== 'read' || selectedEpoch === epoch)) {
        if (operation === 'read') publish({ previews: { [key]: { state: 'failed', text: '', binary: false, reason: failure(error) } } });
        else throw new Error('系统文件操作未完成，请关闭系统面板后重试。');
      }
    } finally {
      requests.delete(requestId);
      if (owner.current(active.generation) && operation !== 'read' && snapshot.busy === key) publish({ busy: '' });
    }
  }
  return {
    get: () => snapshot,
    target,
    restore(catalogs: Readonly<Record<string, AgentArtifactCatalog>>) {
      const active = owner.active();
      if (Object.keys(catalogs).length > 12) throw new Error('mobile.agent.artifactCatalogMismatch');
      for (const [conversationId, catalog] of Object.entries(catalogs)) {
        assertAgentArtifactCatalog(conversationId, catalog, active.session.actorRef.ptid);
      }
      publish({ catalogs, previews: {}, busy: '' });
    },
    read: (conversationId: string, artifactId: string, version: number) => execute(conversationId, artifactId, version, 'read'),
    output: (conversationId: string, artifactId: string, version: number, operation: 'download' | 'share') =>
      execute(conversationId, artifactId, version, operation),
    closePreview() { epoch += 1; publish({ previews: {} }); },
    fence() {
      epoch += 1;
      for (const id of requests) void port.cancel(id).catch(() => undefined);
      requests.clear(); loads.clear(); snapshot = empty();
      owner.publish(snapshot);
    },
    load(conversationId: string, turnIds: string[]) {
      const pending = loads.get(conversationId);
      if (pending) return pending;
      const active = owner.active();
      const work = (async () => {
        const [logical, files] = await Promise.all([
          active.gateway.listArtifacts(conversationId, active.signal),
          active.gateway.listTurnArtifacts(conversationId, turnIds, active.signal),
        ]);
        if (!owner.current(active.generation)) return;
        if (logical.artifacts.length > 100 || files.artifacts.length > 300
          || !uniqueIds([...logical.artifacts.map(item => item.artifactId), ...files.artifacts.map(item => item.artifactId)])
          || logical.artifacts.some(item => item.conversationId !== conversationId)
          || files.artifacts.some(item => item.conversationId !== conversationId)) {
          throw new Error('mobile.agent.artifactCatalogMismatch');
        }
        const versions: ArtifactVersion[] = [];
        // Original API has no cursor; bound work and reject an incomplete catalog.
        for (const artifact of logical.artifacts) {
          const response = await active.gateway.listArtifactVersions(artifact.artifactId, active.signal);
          if (!owner.current(active.generation)) return;
          if (response.versions.length > 100 || response.versions.some(item => item.artifactId !== artifact.artifactId
            || item.createdBy !== active.session.actorRef.ptid || !item.versionId || item.seq < 1)
            || new Set(response.versions.map(item => item.seq)).size !== response.versions.length) {
            throw new Error('mobile.agent.artifactCatalogMismatch');
          }
          versions.push(...response.versions);
        }
        const catalog = {
          logical: logical.artifacts, versions, files: files.artifacts, error: '',
        };
        assertAgentArtifactCatalog(conversationId, catalog, active.session.actorRef.ptid, turnIds);
        const catalogs = { ...snapshot.catalogs, [conversationId]: catalog };
        const ids = Object.keys(catalogs);
        while (ids.length > 12) delete catalogs[ids.shift()!];
        publish({ catalogs });
        if (owner.save) {
          const save = saves.catch(() => undefined).then(async () => {
            if (owner.current(active.generation)) await owner.save!(catalogs);
          });
          saves = save;
          await save;
        }
      })().catch(error => {
        if (owner.current(active.generation)) publish({ catalogs: { ...snapshot.catalogs, [conversationId]: {
          logical: [], versions: [], files: [], error: failure(error),
        } }, previews: {} });
      }).finally(() => { if (loads.get(conversationId) === work) loads.delete(conversationId); });
      loads.set(conversationId, work);
      return work;
    },
  };
}
