import { createDesktopClientStorageRuntime } from './desktopClientStorage';
import { log } from '../utils/logger';
import type { ToolDecisionRevision } from '../services/toolDecisionRevision';

export interface AgentQuestionDraftIdentity {
  actor: string;
  station: string;
  epoch: number;
  topic: string;
  toolCall: string;
  revision: ToolDecisionRevision;
  payloadHash: string;
}
export interface AgentQuestionDraft { answer: string; other: boolean }

function identityKey(identity: AgentQuestionDraftIdentity): string {
  return JSON.stringify([identity.actor, identity.station, identity.epoch, identity.topic,
    identity.toolCall, identity.revision, identity.payloadHash]);
}
function documentKey(identity: AgentQuestionDraftIdentity): string {
  return `question:${JSON.stringify([identity.topic, identity.toolCall, identity.revision, identity.payloadHash])}`;
}
function repository(identity: AgentQuestionDraftIdentity) {
  return createDesktopClientStorageRuntime({
    ptid: identity.actor, stationPeerId: identity.station,
  }).repositories.agentComposerDrafts;
}

/** Local intent storage only. The original ToolCall remains the wait/decision authority. */
export class AgentQuestionDraftOwner {
  private drafts = new Map<string, AgentQuestionDraft | null>();
  private identities = new Map<string, AgentQuestionDraftIdentity>();
  private writes: Promise<unknown> = Promise.resolve();
  private generation = 0;

  reset(): void { this.generation += 1; this.drafts.clear(); this.identities.clear(); }

  async load(identity: AgentQuestionDraftIdentity): Promise<AgentQuestionDraft | null> {
    const key = identityKey(identity);
    this.identities.set(key, identity);
    if (this.drafts.has(key)) return this.drafts.get(key) ?? null;
    const generation = this.generation;
    await this.writes;
    if (generation !== this.generation) return null;
    const raw = await repository(identity).readValue(documentKey(identity));
    if (generation !== this.generation) return null;
    // Typing or clearing during hydration outranks the saved draft.
    if (this.drafts.has(key)) return this.drafts.get(key) ?? null;
    const record = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const draft = typeof record.answer === 'string' && record.answer.length <= 4000
      && typeof record.other === 'boolean' ? { answer: record.answer, other: record.other } : null;
    this.drafts.set(key, draft);
    return draft;
  }

  save(identity: AgentQuestionDraftIdentity, draft: AgentQuestionDraft): void {
    if (draft.answer.length > 4000) return;
    this.drafts.set(identityKey(identity), draft);
    this.identities.set(identityKey(identity), identity);
    const storage = repository(identity);
    const key = documentKey(identity);
    this.writes = this.writes.catch(() => undefined).then(() => storage.write(key, draft))
      .catch((cause) => { log.warn('toolRuntime', 'Question draft persistence failed', { cause: String(cause) }); });
  }

  remove(identity: AgentQuestionDraftIdentity): void {
    this.identities.delete(identityKey(identity));
    this.drafts.set(identityKey(identity), null);
    const storage = repository(identity);
    const key = documentKey(identity);
    this.writes = this.writes.catch(() => undefined).then(() => storage.remove(key))
      .catch((cause) => { log.warn('toolRuntime', 'Question draft removal failed', { cause: String(cause) }); });
  }

  settle(toolCall: string): void {
    for (const identity of this.identities.values()) {
      if (identity.toolCall === toolCall) this.remove(identity);
    }
  }
}
