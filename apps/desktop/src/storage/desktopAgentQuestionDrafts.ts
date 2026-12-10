import { createDesktopClientStorageRuntime } from './desktopClientStorage';
import { log } from '../utils/logger';
import type { ToolDecisionRevision } from '../services/toolDecisionRevision';
import type { BrowserControlInput, BrowserSessionMeta } from '../services/desktop_api';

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

// ---------------------------------------------------------------------------
// Browser control intent book
//
// These records are LOCAL intent/observation only. They are never Station
// receipts, authorization or worker leases. The existing agentComposerDrafts
// repository is the only durable boundary; no new kernel/adapter/lease service
// is introduced here. The book key deliberately excludes the transient session
// epoch and source position so a renderer restart recovers the same intent.
// ---------------------------------------------------------------------------

export type BrowserControlPhase =
  | 'transfer_pending'
  | 'worker_confirmed'
  | 'returned_but_undecided'
  | 'settled'
  | 'reconciliation_required';

export interface BrowserControlScope {
  actor: string;
  station: string;
  device: string;
  conversationId: string;
  requestId: string;
}

export interface BrowserControlOriginal {
  sourceSessionId: string;
  sourceTabId: string;
  turnId: string;
  attemptId: string;
  origin: string;
  decisionOwner: 'tool_decision';
}

export interface BrowserControlCanonical {
  sessionId: string;
  lease: string;
  leaseVersion: number;
  handoffRequestId: string;
  screenshotRequired: boolean;
}

export interface BrowserControlConfirmed {
  input: BrowserControlInput;
  canonical: BrowserControlCanonical;
}

export interface BrowserControlDraft {
  schemaVersion: 1;
  kind: 'browser-control';
  scope: BrowserControlScope;
  original: BrowserControlOriginal;
  phase: BrowserControlPhase;
  pending?: BrowserControlInput;
  confirmed?: BrowserControlConfirmed;
}

export interface BrowserControlBookScope {
  actor: string;
  station: string;
  device: string;
  conversationId: string;
}

export interface BrowserControlBook {
  schemaVersion: 1;
  kind: 'browser-control-book';
  scope: BrowserControlBookScope;
  entries: BrowserControlDraft[];
}

/** Thrown when the initiating runtime context (actor/Station/epoch/lifetime) changed. */
export type BrowserControlAssertCurrent = () => void;

export interface BrowserControlDecisionMatch {
  toolCallId: string;
  accepted: boolean;
  approvalId?: string;
  decisionId?: string;
  revision?: number | string;
}

const CONTROL_SCHEMA_VERSION = 1 as const;
const CONTROL_BOOK_PREFIX = 'bc_';
// Local capacity guard only; it does not replicate the Station 32-receipt authority.
const MAX_CONTROL_ENTRIES = 32;

export function isStrictNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse a lease clock from a number / numeric string / bigint-like value.
 * `0` is valid; every caller must use this instead of `value || fallback`.
 * Precision beyond Number safe integer range is rejected, never rounded.
 */
export function parseStrictLeaseVersion(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value >= 0) return value;
    throw new Error(`browser control ${label} clock is not a safe non-negative integer`);
  }
  if (typeof value === 'bigint') {
    if (value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value);
    throw new Error(`browser control ${label} clock exceeds safe integer precision`);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const big = BigInt(trimmed);
      if (big <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(big);
    }
  }
  throw new Error(`browser control ${label} clock is missing or invalid`);
}

function sameControlValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== 'object') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b)
      && a.length === b.length && a.every((item, index) => sameControlValue(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    // Missing and explicit undefined are equivalent for persisted JSON values.
    if (!sameControlValue(left[key], right[key])) return false;
  }
  return true;
}

async function controlBookKey(scope: Pick<BrowserControlScope, 'device' | 'conversationId'>): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('browser control storage unavailable: Web Crypto digest is missing');
  }
  const digest = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${scope.device}\u0000${scope.conversationId}`),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${CONTROL_BOOK_PREFIX}${hex}`;
}

function controlBookScope(scope: BrowserControlScope): BrowserControlBookScope {
  return {
    actor: scope.actor,
    station: scope.station,
    device: scope.device,
    conversationId: scope.conversationId,
  };
}

function parseControlInput(value: unknown): BrowserControlInput {
  if (!isPlainRecord(value)) throw new Error('browser control intent is invalid');
  const {
    sessionId, conversationId, requestId, tabId, expectedLeaseVersion, action,
    replacementSessionId, replacementExpectedLeaseVersion,
  } = value;
  if (typeof sessionId !== 'string' || !sessionId
    || typeof conversationId !== 'string' || !conversationId
    || typeof requestId !== 'string' || !requestId
    || typeof tabId !== 'string' || !tabId
    || !isStrictNonNegativeInteger(expectedLeaseVersion)
    || (action !== 'takeover' && action !== 'return' && action !== 'replace' && action !== 'end')) {
    throw new Error('browser control intent identity is invalid');
  }
  if (action === 'replace') {
    if (typeof replacementSessionId !== 'string' || !replacementSessionId
      || !isStrictNonNegativeInteger(replacementExpectedLeaseVersion)) {
      throw new Error('browser replace intent is missing its independent target clock');
    }
    return {
      action, sessionId, conversationId, requestId, tabId, expectedLeaseVersion,
      replacementSessionId, replacementExpectedLeaseVersion,
    };
  }
  if (replacementSessionId !== undefined || replacementExpectedLeaseVersion !== undefined) {
    throw new Error('browser non-replace intent must not carry replacement clocks');
  }
  return { action, sessionId, conversationId, requestId, tabId, expectedLeaseVersion };
}

function parseControlOriginal(value: unknown): BrowserControlOriginal {
  if (!isPlainRecord(value)) throw new Error('browser control original lineage is invalid');
  const { sourceSessionId, sourceTabId, turnId, attemptId, origin, decisionOwner } = value;
  if (typeof sourceSessionId !== 'string' || !sourceSessionId
    || typeof sourceTabId !== 'string'
    || typeof turnId !== 'string'
    || typeof attemptId !== 'string'
    || typeof origin !== 'string'
    || decisionOwner !== 'tool_decision') {
    throw new Error('browser control original lineage is invalid');
  }
  return { sourceSessionId, sourceTabId, turnId, attemptId, origin, decisionOwner };
}

function parseControlCanonical(value: unknown): BrowserControlCanonical {
  if (!isPlainRecord(value)) throw new Error('browser control canonical result is invalid');
  const { sessionId, lease, leaseVersion, handoffRequestId, screenshotRequired } = value;
  if (typeof sessionId !== 'string' || !sessionId
    || typeof lease !== 'string' || !lease
    || !isStrictNonNegativeInteger(leaseVersion)
    || typeof handoffRequestId !== 'string'
    || typeof screenshotRequired !== 'boolean') {
    throw new Error('browser control canonical result is invalid');
  }
  return { sessionId, lease, leaseVersion, handoffRequestId, screenshotRequired };
}

function parseControlConfirmed(value: unknown): BrowserControlConfirmed {
  if (!isPlainRecord(value)) throw new Error('browser control confirmation is invalid');
  const input = parseControlInput(value.input);
  const canonical = parseControlCanonical(value.canonical);
  return { input, canonical };
}

function parseControlDraft(value: unknown, bookScope: BrowserControlBookScope): BrowserControlDraft {
  if (!isPlainRecord(value)) throw new Error('browser control entry is invalid');
  if (value.schemaVersion !== CONTROL_SCHEMA_VERSION || value.kind !== 'browser-control') {
    throw new Error('browser control entry schema is unsupported');
  }
  if (!isPlainRecord(value.scope)) throw new Error('browser control entry scope is invalid');
  const scope = value.scope as unknown as BrowserControlScope;
  if (scope.actor !== bookScope.actor || scope.station !== bookScope.station
    || scope.device !== bookScope.device || scope.conversationId !== bookScope.conversationId
    || typeof scope.requestId !== 'string' || !scope.requestId) {
    throw new Error('browser control entry scope does not match its book');
  }
  const phase = value.phase;
  if (phase !== 'transfer_pending' && phase !== 'worker_confirmed'
    && phase !== 'returned_but_undecided' && phase !== 'settled'
    && phase !== 'reconciliation_required') {
    throw new Error('browser control entry phase is invalid');
  }
  const draft: BrowserControlDraft = {
    schemaVersion: CONTROL_SCHEMA_VERSION,
    kind: 'browser-control',
    scope,
    original: parseControlOriginal(value.original),
    phase,
  };
  if (value.pending !== undefined) draft.pending = parseControlInput(value.pending);
  if (value.confirmed !== undefined) draft.confirmed = parseControlConfirmed(value.confirmed);
  if (phase === 'transfer_pending' && !draft.pending) {
    throw new Error('transfer_pending browser control entry is missing its immutable input');
  }
  if ((phase === 'worker_confirmed' || phase === 'returned_but_undecided') && !draft.confirmed) {
    throw new Error(`${phase} browser control entry is missing its confirmation`);
  }
  return draft;
}

function parseControlBook(raw: unknown, expectedScope: BrowserControlBookScope): BrowserControlBook {
  if (!isPlainRecord(raw)) throw new Error('browser control book is not an object');
  if (raw.schemaVersion !== CONTROL_SCHEMA_VERSION || raw.kind !== 'browser-control-book') {
    throw new Error('browser control book schema is unsupported');
  }
  if (!isPlainRecord(raw.scope)) throw new Error('browser control book scope is invalid');
  const scope = raw.scope as unknown as BrowserControlBookScope;
  if (scope.actor !== expectedScope.actor || scope.station !== expectedScope.station
    || scope.device !== expectedScope.device || scope.conversationId !== expectedScope.conversationId) {
    throw new Error('browser control book scope does not match the requested scope');
  }
  if (!Array.isArray(raw.entries) || raw.entries.length > MAX_CONTROL_ENTRIES) {
    throw new Error('browser control book entries are invalid or exceed capacity');
  }
  const entries = raw.entries.map((entry) => parseControlDraft(entry, scope));
  return { schemaVersion: CONTROL_SCHEMA_VERSION, kind: 'browser-control-book', scope, entries };
}

function emptyControlBook(scope: BrowserControlBookScope): BrowserControlBook {
  return { schemaVersion: CONTROL_SCHEMA_VERSION, kind: 'browser-control-book', scope, entries: [] };
}

function controlStorageError(message: string, cause?: unknown): Error {
  const error = new Error(`browser control storage ${message}`) as Error & {
    code: string;
    cause?: unknown;
  };
  error.code = 'BROWSER_CONTROL_STORAGE_UNAVAILABLE';
  if (cause !== undefined) error.cause = cause;
  return error;
}

function controlCanonicalFromMeta(meta: BrowserSessionMeta): BrowserControlCanonical {
  return {
    sessionId: meta.sessionId,
    lease: meta.lease,
    leaseVersion: meta.leaseVersion,
    handoffRequestId: meta.handoffRequestId,
    screenshotRequired: meta.screenshotRequired,
  };
}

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

function controlRepository(scope: BrowserControlScope) {
  // Device stays neutral in the runtime scope (same as question drafts); the
  // device identity is part of the hashed book key and the validated value.
  return createDesktopClientStorageRuntime({
    ptid: scope.actor, stationPeerId: scope.station,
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

  // -------------------------------------------------------------------------
  // Strict browser-control intent book.
  //
  // Unlike the best-effort question draft APIs, every control read/modify/write
  // is serialized on the same queue and returns the real storage failure to
  // the caller. A write is only accepted after a raw readback proves the exact
  // book/scope/input/phase persisted. No in-memory cache is used for control
  // records, so a fresh module/renderer recovers from the same raw storage.
  // -------------------------------------------------------------------------

  /**
   * Serialize one strict control operation. The current task's rejection is
   * returned to its caller; the shared queue tail always absorbs failures so a
   * rejected transfer cannot block later explicit recovery.
   */
  private enqueueStrict<T>(work: () => Promise<T>): Promise<T> {
    const task = this.writes.catch(() => undefined).then(work);
    this.writes = task.then(() => undefined, () => undefined);
    return task;
  }

  private assertControlCurrent(
    generation: number,
    assertCurrent: BrowserControlAssertCurrent | undefined,
  ): void {
    if (generation !== this.generation) {
      throw controlStorageError('owner generation changed');
    }
    assertCurrent?.();
  }

  private async readControlBook(
    scope: BrowserControlScope,
    generation: number,
    assertCurrent: BrowserControlAssertCurrent | undefined,
  ): Promise<BrowserControlBook> {
    const storage = controlRepository(scope);
    const key = await controlBookKey(scope);
    this.assertControlCurrent(generation, assertCurrent);
    const result = await storage.read(key);
    this.assertControlCurrent(generation, assertCurrent);
    if (!result.envelope) return emptyControlBook(controlBookScope(scope));
    return parseControlBook(result.envelope.value, controlBookScope(scope));
  }

  private async writeControlBook(
    book: BrowserControlBook,
    scope: BrowserControlScope,
    generation: number,
    assertCurrent: BrowserControlAssertCurrent | undefined,
  ): Promise<BrowserControlBook> {
    const storage = controlRepository(scope);
    const key = await controlBookKey(scope);
    this.assertControlCurrent(generation, assertCurrent);
    try {
      await storage.write(key, book);
    } catch (cause) {
      throw controlStorageError('write failed before the worker control call', cause);
    }
    this.assertControlCurrent(generation, assertCurrent);
    // Raw readback through the repository, never an owner memory cache. A null
    // adapter / quota failure / lost write reads back as null or mismatched.
    const readback = await storage.readValue(key);
    this.assertControlCurrent(generation, assertCurrent);
    if (readback === null || readback === undefined) {
      throw controlStorageError('readback found no durable control book');
    }
    const parsed = parseControlBook(readback, controlBookScope(scope));
    if (!sameControlValue(parsed, book)) {
      throw controlStorageError('readback does not match the written control book');
    }
    return parsed;
  }

  async loadControl(
    scope: BrowserControlScope,
    assertCurrent?: BrowserControlAssertCurrent,
  ): Promise<BrowserControlDraft | null> {
    const generation = this.generation;
    return this.enqueueStrict(async () => {
      this.assertControlCurrent(generation, assertCurrent);
      const book = await this.readControlBook(scope, generation, assertCurrent);
      return book.entries.find((entry) => entry.scope.requestId === scope.requestId) ?? null;
    });
  }

  async prepareControl(
    scope: BrowserControlScope,
    original: BrowserControlOriginal,
    input: BrowserControlInput,
    assertCurrent?: BrowserControlAssertCurrent,
  ): Promise<BrowserControlDraft> {
    const generation = this.generation;
    return this.enqueueStrict(async () => {
      this.assertControlCurrent(generation, assertCurrent);
      // Validate the exact intent before touching storage.
      parseControlInput(input);
      parseControlOriginal(original);
      const book = await this.readControlBook(scope, generation, assertCurrent);
      const existing = book.entries.find((entry) => entry.scope.requestId === scope.requestId);
      let entry: BrowserControlDraft;

      if (existing) {
        if (existing.phase === 'transfer_pending') {
          // The first uncertain transfer owns the immutable input. Recovery
          // must reuse it field-for-field; a different action/clocks is a
          // conflict, never an overwrite.
          if (!existing.pending || !sameControlValue(existing.pending, input)) {
            throw controlStorageError(
              'an unresolved browser transfer exists with a different exact input',
            );
          }
          entry = existing;
        } else if (existing.phase === 'reconciliation_required') {
          throw controlStorageError('browser control requires reconciliation before a new transfer');
        } else if (existing.phase === 'settled') {
          entry = {
            schemaVersion: CONTROL_SCHEMA_VERSION,
            kind: 'browser-control',
            scope,
            original,
            phase: 'transfer_pending',
            pending: input,
          };
        } else {
          // A prior takeover/replace/return is confirmed. The caller builds the
          // next exact input from that canonical result; original lineage stays.
          entry = {
            ...existing,
            phase: 'transfer_pending',
            pending: input,
          };
        }
      } else {
        if (book.entries.length >= MAX_CONTROL_ENTRIES) {
          // Worker-confirmed takeover/replace intents have already completed
          // their uncertain transfer and are recoverable from Station/worker
          // metadata. Reclaim only those provably terminal local records;
          // never evict unresolved transfers or decisions still awaiting use.
          const terminalEntries = book.entries.filter(
            (entry) => entry.phase === 'worker_confirmed',
          );
          if (terminalEntries.length === 0) {
            throw controlStorageError(`control book capacity of ${MAX_CONTROL_ENTRIES} is reached`);
          }
          const terminalRequestIds = new Set(
            terminalEntries.map((entry) => entry.scope.requestId),
          );
          book.entries = book.entries.filter(
            (entry) => !terminalRequestIds.has(entry.scope.requestId),
          );
        }
        if (book.entries.length >= MAX_CONTROL_ENTRIES) {
          throw controlStorageError(`control book capacity of ${MAX_CONTROL_ENTRIES} is reached`);
        }
        entry = {
          schemaVersion: CONTROL_SCHEMA_VERSION,
          kind: 'browser-control',
          scope,
          original,
          phase: 'transfer_pending',
          pending: input,
        };
        book.entries.push(entry);
      }

      const persisted = await this.writeControlBook(book, scope, generation, assertCurrent);
      return persisted.entries.find((item) => item.scope.requestId === scope.requestId) ?? entry;
    });
  }

  async confirmControl(
    scope: BrowserControlScope,
    input: BrowserControlInput,
    confirmed: BrowserControlConfirmed,
    assertCurrent?: BrowserControlAssertCurrent,
  ): Promise<BrowserControlDraft> {
    const generation = this.generation;
    return this.enqueueStrict(async () => {
      this.assertControlCurrent(generation, assertCurrent);
      parseControlInput(input);
      parseControlConfirmed(confirmed);
      if (!sameControlValue(confirmed.input, input)) {
        throw controlStorageError('confirmation input does not match the exact control input');
      }
      const book = await this.readControlBook(scope, generation, assertCurrent);
      const entry = book.entries.find((item) => item.scope.requestId === scope.requestId);
      if (!entry || !entry.pending || !sameControlValue(entry.pending, input)) {
        throw controlStorageError('cannot confirm a browser control without its matching pending intent');
      }
      // A confirmed return stays undecided until the original ToolDecision is
      // accepted; takeover/replace are worker-confirmed projections.
      entry.phase = input.action === 'return' ? 'returned_but_undecided' : 'worker_confirmed';
      entry.confirmed = {
        input,
        canonical: { ...confirmed.canonical },
      };
      const persisted = await this.writeControlBook(book, scope, generation, assertCurrent);
      return persisted.entries.find((item) => item.scope.requestId === scope.requestId) ?? entry;
    });
  }

  /**
   * Remove the request only after the original ToolRuntime decision is accepted
   * for the exact tool call. A rejected/lost decision keeps the confirmation so
   * the UI can retry the decision without transferring again.
   */
  async settleControl(
    scope: BrowserControlScope,
    matchedDecision: BrowserControlDecisionMatch,
    assertCurrent?: BrowserControlAssertCurrent,
  ): Promise<void> {
    const generation = this.generation;
    return this.enqueueStrict(async () => {
      this.assertControlCurrent(generation, assertCurrent);
      if (!matchedDecision.accepted || matchedDecision.toolCallId !== scope.requestId) {
        throw controlStorageError('refusing to settle a browser control without a matching accepted decision');
      }
      const storage = controlRepository(scope);
      const key = await controlBookKey(scope);
      const book = await this.readControlBook(scope, generation, assertCurrent);
      const nextEntries = book.entries.filter(
        (entry) => entry.scope.requestId !== scope.requestId,
      );
      if (nextEntries.length === book.entries.length) return;
      if (nextEntries.length === 0) {
        await storage.remove(key);
        this.assertControlCurrent(generation, assertCurrent);
        return;
      }
      book.entries = nextEntries;
      await this.writeControlBook(book, scope, generation, assertCurrent);
    });
  }
}

// Single production owner/write queue shared by ToolRuntime and the browser
// control store. Tests may still construct the class directly.
export const agentQuestionDraftOwner = new AgentQuestionDraftOwner();

// Re-exported for callers that build canonical confirmations from adapter meta.
export { controlCanonicalFromMeta };
