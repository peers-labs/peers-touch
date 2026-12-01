/** Closed inert-data schemas for the existing Portal input boundary. */
import type { SearchSurfaceCapture } from '@peers-touch/ui-composite';
import { REACTION_CATALOG } from '../../chat-domain/reactions';

export class ReplayAdmissionError extends Error {
  constructor(readonly code: string, detail: string) { super(`${code}: ${detail}`); }
}
export function ensure(condition: unknown, code: string, detail: string): asserts condition {
  if (!condition) throw new ReplayAdmissionError(code, detail);
}
type Schema = (value: unknown, path: string) => void;
const optional = new WeakSet<Schema>();
const opt = (schema: Schema): Schema => {
  const wrapper: Schema = (value, path) => { if (value !== undefined) schema(value, path); };
  optional.add(wrapper);
  return wrapper;
};
const nullable = (schema: Schema): Schema => (value, path) => { if (value !== null) schema(value, path); };
const text: Schema = (value, path) => ensure(typeof value === 'string', 'INVALID_SHAPE', path);
const id: Schema = (value, path) => ensure(typeof value === 'string' && value.length > 0 && value.trim() === value,
  'INVALID_IDENTITY', path);
const boolean: Schema = (value, path) => ensure(typeof value === 'boolean', 'INVALID_SHAPE', path);
const number = (minimum = 0, integer = false): Schema => (value, path) => ensure(typeof value === 'number'
  && Number.isFinite(value) && value >= minimum && (!integer || Number.isSafeInteger(value)), 'INVALID_SHAPE', path);
const choices = (...values: unknown[]): Schema => (value, path) => ensure(values.includes(value), 'UNSUPPORTED_FIELD', path);
const pattern = (regex: RegExp): Schema => (value, path) => {
  id(value, path); ensure(regex.test(value as string), 'INVALID_IDENTITY', path);
};
const array = (schema: Schema, maximum: number, minimum = 0): Schema => (value, path) => {
  ensure(Array.isArray(value) && value.length <= maximum && value.length >= minimum, 'OVER_BUDGET', path);
  value.forEach((item, index) => schema(item, `${path}[${index}]`));
};
const object = (shape: Record<string, Schema>): Schema => (value, path) => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_SHAPE', path);
  const data = value as Record<string, unknown>;
  ensure(Object.keys(data).every(key => Object.hasOwn(shape, key)), 'UNSUPPORTED_FIELD', `${path}: unknown key`);
  for (const [key, schema] of Object.entries(shape)) {
    ensure(Object.hasOwn(data, key) || optional.has(schema), 'INVALID_SHAPE', `${path}.${key}: required`);
    schema(data[key], `${path}.${key}`);
  }
};
const record = (schema: Schema, maximum: number): Schema => (value, path) => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_SHAPE', path);
  const entries = Object.entries(value);
  ensure(entries.length <= maximum, 'OVER_BUDGET', path);
  for (const [key, item] of entries) { id(key, path); schema(item, `${path}.${key}`); }
};
const discriminated = (key: string, branches: Record<string, Schema>): Schema => (value, path) => {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_SHAPE', path);
  const kind = (value as Record<string, unknown>)[key];
  ensure(typeof kind === 'string' && Object.hasOwn(branches, kind), 'UNSUPPORTED_REQUIRED_OWNER', `${path}.${key}`);
  branches[kind](value, path);
};
export const artifactRefSchema = object({
  artifactKind: choices('acceptance-artifact-ref'), workspaceId: pattern(/^[a-f0-9]{16}$/),
  gateId: pattern(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/), runId: pattern(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/),
  path: (value, path) => {
    id(value, path);
    ensure(!(value as string).startsWith('/') && !(value as string).split('/').some(part => !part || part === '.' || part === '..'),
      'INVALID_ARTIFACT_REF', path);
  },
  sha256: pattern(/^[a-f0-9]{64}$/), mediaType: id,
});
const refs = array(artifactRefSchema, 512, 1);
const resource: Schema = (value, path) => object({
  kind: id, id, conversationId: opt(id), messageId: opt(id), targetPage: opt(id),
  authorityNamespace: id, contentRevision: opt(text),
  anchor: opt(object({ kind: id, id })), parent: opt(resource),
})(value, path);
export const capturedResourceSchema = resource;
const readOperation = object({
  requestId: id, identity: id, partition: id,
  sources: array(object({
    sourceId: id, bindingId: opt(text), sourceRevision: opt(text), readScope: opt(text),
    policyRevision: opt(text), state: opt(id), extent: opt(id), noStore: opt(boolean),
  }), 512),
  query: text, mode: choices('suggest', 'submit'), filter: id, locale: id, cursor: text, refresh: boolean,
});
export const readObservationSchema = nullable(object({
  responseRead: nullable(readOperation), reads: array(readOperation, 513),
  rows: array(object({
    requestId: id, rowKey: id, sourceId: id, resource, stage: choices('progressive', 'final'),
  }), 512),
}));
const messagingDestination = discriminated('kind', {
  conversation: object({ kind: choices('conversation'), conversationId: id, messageId: opt(id) }),
  thread: object({ kind: choices('thread'), conversationId: id, rootId: id, replyId: id }),
});
const settingsDestination = object({
  kind: choices('settings'), group: id, section: id,
});
const settingsProjectionDestination = object({ group: id, section: id });
const passiveCss: Schema = (value, path) => {
  text(value, path);
  const css = value as string;
  ensure(!/[\\{};:@]|\/\*|url\s*\(/i.test(css), 'UNSUPPORTED_FIELD', `${path}: active CSS`);
  const functions = [...css.matchAll(/([\w-]+)\s*\(/g)].map(match => match[1].toLowerCase());
  ensure(functions.every(name => ['rgb', 'rgba', 'hsl', 'hsla', 'color', 'color-mix', 'calc',
    'cubic-bezier', 'linear-gradient', 'radial-gradient', 'var', 'min', 'max', 'clamp'].includes(name)),
  'UNSUPPORTED_FIELD', `${path}: CSS function`);
};
const row = object({
  rowKey: id, kind: choices('person', 'conversation', 'message', 'moment', 'function', 'content'),
  title: text, snippet: opt(text), zoneKey: opt(text), metaText: opt(text), iconId: opt(id),
  copyText: opt(text), copyable: opt(boolean),
  resource: opt(object({ id: opt(id), sourceId: opt(id), kind: opt(id) })),
});
const rows = array(row, 512);
const model = object({
  query: text, status: choices('idle', 'loading', 'ready', 'error'), isProgressive: boolean,
  groups: array(object({ key: id, labelKey: id, rows }), 512),
  quickFunctions: opt(rows), recentItems: opt(rows), showEmpty: boolean,
  emptyTitleKey: opt(text), errorKey: opt(nullable(text)),
  filters: array(object({ id, labelKey: id, active: boolean }), 64),
  pendingSources: array(id, 512),
  coverage: array(object({ zoneKey: id, detailKey: opt(id), status: opt(id) }), 512),
  hasMore: boolean, opening: boolean, groupTitleKey: id, displayedQuery: opt(text),
  draftMatches: opt(boolean), loadingVisible: opt(boolean), functionsMode: opt(boolean),
  activateFirstOnSubmit: opt(boolean), selectedKey: opt(nullable(id)), scrollTop: opt(number()),
  info: opt(object({ title: text, sections: array(object({
    title: text, paragraphs: array(text, 512), items: opt(array(text, 512)),
  }), 64) })),
});
export const presentationSchema = object({
  model, labels: record(text, 1024),
  theme: (value, path) => {
    record(passiveCss, 512)(value, path);
    ensure(Object.keys(value as object).every(key => /^--pt-[\w-]+$/.test(key)), 'UNSUPPORTED_FIELD', path);
  },
});
const conversation = object({
  id, name: text, last: text, lastAt: text, lastTs: opt(number()), unread: number(0, true),
  tone: passiveCss, kind: choices('person', 'group'), selfDirect: opt(boolean), online: opt(boolean),
  pinned: opt(boolean), muted: opt(boolean), myNickname: opt(text),
  avatarImage: opt(text),
  members: opt(array(object({ name: text, tone: passiveCss, role: opt(choices('owner', 'admin', 'member')) }), 512)),
});
const message = object({
  id, from: choices('me', 'peer'), senderName: opt(text), senderTone: opt(passiveCss), text, at: text,
  ts: opt(number()), kind: opt(choices('text', 'service')),
  status: opt(choices('sending', 'sent', 'delivered', 'read', 'failed')),
  edited: opt(boolean), recalled: opt(boolean), pinned: opt(boolean), markedForLater: opt(boolean),
  replyTo: opt(object({ who: text, text })), threadCount: opt(number(0, true)),
  reactions: opt(object({
    counts: object(Object.fromEntries(REACTION_CATALOG.map(reaction => [reaction.kind, opt(number(0, true))]))),
    viewer: array(choices(...REACTION_CATALOG.map(reaction => reaction.kind)), REACTION_CATALOG.length),
  })),
});
const reply = object({ id, from: choices('me', 'peer'), senderName: opt(text), text, at: text });
const messagingFields = {
  kind: choices('messaging'), objectKey: id, actorId: id, activationId: id, conversation,
  messages: array(message, 1024), threads: record(array(reply, 256), 1024),
};
const acquired = (schema: Schema) => discriminated('status', {
  acquired: object({ status: choices('acquired'), value: schema }),
  unknown: object({ status: choices('unknown') }),
});
export const messagingTimeEvidenceSchema = object({
  owner: choices('desktop.chatMessageModel.formatChatMessageTime'),
  surface: choices('main', 'thread'), messageId: id, senderPtid: id,
  sentAtMs: number(), resolved: text,
  domState: choices('mounted', 'not-mounted', 'not-on-surface'), domAt: acquired(text),
});
const messagingThreadTimeEvidence: Schema = (value, path) => {
  object({ rootId: id, root: messagingTimeEvidenceSchema,
    replies: array(messagingTimeEvidenceSchema, 256) })(value, path);
  const thread = value as { rootId: string; root: { messageId: string; surface: string;
    domState: string; domAt: { status: string } }; replies: { messageId: string; surface: string }[] };
  ensure(thread.root.messageId === thread.rootId && thread.root.surface === 'thread'
    && thread.root.domState === 'mounted' && thread.root.domAt.status === 'acquired'
    && thread.replies.every(reply => reply.messageId !== thread.rootId && reply.surface === 'thread'),
  'WRONG_MESSAGING_TIME_EVIDENCE', `${path}: mounted root and separate replies`);
};
const messagingWindowTimeEvidence = object({
  originalRequestId: id, main: array(messagingTimeEvidenceSchema, 1024),
  thread: opt(messagingThreadTimeEvidence),
});
export const nativeMessagingSchema = object({
  ...messagingFields, revision: id, authorityNamespace: id, sourceId: id,
  retention: choices('fixture-presentation-only'), completeness: choices('opened-context-complete'),
  provenance: refs, timeEvidence: array(messagingWindowTimeEvidence, 512, 1),
  openedBy: array(object({
    originalRequestId: id, frameId: id, readRequestId: id, rowKey: id,
    destination: messagingDestination, resolved: resource, provenance: refs,
  }), 512, 1),
});
const counter = pattern(/^(0|[1-9]\d*)$/);
const socialDestination = object({ kind: choices('social'), postId: id, commentId: opt(id) });
const socialReactions = acquired(array(object({
  kind: number(0, true), count: counter, reactedByViewer: boolean,
}), 64));
const socialContentFields = {
  id, authorId: id, text, generation: acquired(id), createdAtMillis: acquired(number()),
  reactions: socialReactions,
  display: object({ name: acquired(text), tone: acquired(passiveCss), glyph: acquired(text), time: acquired(text),
    dateTime: acquired(text), timeTitle: acquired(text) }),
};
const socialAuthor = object({
  actorId: id, isSelf: boolean, profileAcquired: boolean, name: acquired(text),
  avatar: acquired(text), stationId: acquired(text), stationName: acquired(text),
});
export const isPublicSocialAuthority = (value: unknown): value is string =>
  typeof value === 'string' && /^social:public:\S+$/.test(value);
export const nativeSocialSchema = object({
  kind: choices('social'), objectKey: id, actorId: id, activationId: id,
  revision: id, authorityNamespace: (value, path) => {
    id(value, path);
    ensure(value === 'social' || isPublicSocialAuthority(value), 'UNSUPPORTED_FIELD', path);
  }, sourceId: id, noStore: boolean,
  retention: choices('fixture-presentation-only'), completeness: choices('opened-context-complete'),
  post: object({ ...socialContentFields, contentKind: choices('TEXT'), state: id,
    audienceKind: acquired((value, path) => typeof value === 'string' ? id(value, path) : number(0, true)(value, path)),
    commentsCount: acquired(counter), trust: acquired(array(text, 16)) }),
  comments: array(object({ ...socialContentFields, postId: id, replyToCommentId: text,
    likesCount: acquired(counter), isLiked: acquired(boolean), repliesCount: acquired(counter) }), 1024),
  commentTopology: acquired(array(object({ id, parentId: opt(id), depth: choices(0, 1) }), 1024)),
  authors: array(socialAuthor, 1025, 1), viewer: socialAuthor,
  window: object({
    loaded: acquired(boolean), loading: acquired(boolean), hasMore: acquired(boolean),
    nextCursor: acquired(text), state: acquired(id), errorCode: acquired(id),
  }),
  provenance: refs,
  openedBy: array(object({
    originalRequestId: id, originalGeneration: number(0, true), frameId: id, readRequestId: id,
    rowKey: id, destination: socialDestination, resolved: resource, provenance: refs,
  }), 1, 1),
});
const nativeObjects = array(discriminated('kind', {
  messaging: nativeMessagingSchema,
  social: nativeSocialSchema,
  settings: object({ kind: choices('settings'), objectKey: id, revision: id,
    destination: settingsProjectionDestination, provenance: refs }),
}), 128);
const targetFields = { frameId: id, rowKey: id, objectKey: id };
const nativeTargets = array(discriminated('binding', {
  'messaging.device.open': object({ ...targetFields, binding: choices('messaging.device.open'),
    sourceId: id, readRequestId: id, requested: resource, resolved: resource,
    destination: messagingDestination, originalRequestId: id }),
  'prototype.settings': object({ ...targetFields, binding: choices('prototype.settings'),
    destination: settingsDestination, navigationSequence: number(1, true), navigationRef: artifactRefSchema }),
  'social.device.open': object({ ...targetFields, binding: choices('social.device.open'),
    sourceId: id, readRequestId: id, requested: resource, resolved: resource,
    destination: socialDestination, originalRequestId: id }),
  'social.station.public.open': object({ ...targetFields, binding: choices('social.station.public.open'),
    sourceId: id, readRequestId: id, requested: resource, resolved: resource,
    destination: socialDestination, originalRequestId: id }),
}), 512);
const demoTargets = array(object({
  ...targetFields, binding: choices('prototype.messaging'), destination: messagingDestination,
}), 512);
const frameFields = {
  id, revision: number(0, true), mode: choices('suggest', 'submit', 'functions'), filter: id,
  presentation: presentationSchema,
  refusals: opt(array(object({
    rowKey: id, originalRequestId: opt(id), readRequestId: opt(id),
    outcome: choices('denied', 'unavailable', 'unsupported', 'retryable', 'cancelled', 'stale', 'timed-out'),
  }), 512)),
  continuation: opt(id),
};
const intent = discriminated('kind', {
  query: object({ kind: choices('query'), value: text, admitted: choices(true) }),
  filter: object({ kind: choices('filter'), filterId: id }),
  submit: object({ kind: choices('submit') }), refresh: object({ kind: choices('refresh') }),
  retry: object({ kind: choices('retry') }), more: object({ kind: choices('more'), continuation: id }),
});
const actionIntent = discriminated('kind', {
  query: object({ kind: choices('query'), value: text, admitted: boolean }),
  filter: object({ kind: choices('filter'), filterId: id }),
  submit: object({ kind: choices('submit') }), refresh: object({ kind: choices('refresh') }),
  retry: object({ kind: choices('retry') }), more: object({ kind: choices('more'), continuation: text }),
});
export const originalActionSchema = object({
  artifactKind: choices('search-original-action'), inputRef: artifactRefSchema,
  beforeFrameRef: artifactRefSchema, afterFrameRef: artifactRefSchema,
  beforeOwnerRef: artifactRefSchema, afterOwnerRef: artifactRefSchema,
  fromSequence: number(0, true), toSequence: number(1, true), intent,
  outcome: choices('settled', 'retryable', 'denied', 'cancelled'), requestIds: array(id, 2080),
  actions: array(object({
    sequence: number(1, true), identity: id, intent: actionIntent, query: text,
    mode: choices('suggest', 'submit', 'functions'), filter: id,
    outcome: choices('settled', 'retryable', 'denied', 'cancelled'),
    errorKey: nullable(text), truncated: boolean,
    calls: array(object({
      requestId: id, identity: id, query: text, mode: choices('suggest', 'submit'),
      filter: id, locale: id, cursor: text, refresh: boolean,
      outcome: choices('pending', 'succeeded', 'failed'), responseRead: nullable(readOperation),
    }), 32),
  }), 65, 1),
});
export const originalFunctionNavigationSchema = object({
  artifactKind: choices('search-original-function-navigation'), inputRef: artifactRefSchema,
  beforeFrameRef: artifactRefSchema, beforeOwnerRef: artifactRefSchema,
  action: choices('original-semantic-row-click'), rowKey: id,
  navigation: object({
    sequence: number(1, true), identity: id, rowKey: id,
    destination: object({ page: choices('settings'), tab: id }), outcome: choices('executed'),
  }),
  target: object({ page: choices('settings'), tab: id, group: id }),
  screenshot: artifactRefSchema, dom: artifactRefSchema,
});
const transitionFields = {
  id, generation: number(1, true), fromFrameId: id, fromFrameRevision: number(0, true), intent,
  frameIds: array(id, 64, 1), outcome: choices('settled', 'retryable', 'denied', 'cancelled'),
};
const open = object({
  captureId: id, generation: number(1, true), actorId: id, activationId: id,
  frameId: id, rowKey: id, originalRequestId: id, readRequestId: opt(id),
  outcome: choices('accepted', 'unavailable', 'denied', 'unsupported', 'retryable', 'cancelled', 'stale', 'timed-out'),
  originalResolveRef: opt(artifactRefSchema), originalOpenRef: artifactRefSchema,
  destinationRefs: array(artifactRefSchema, 512),
  returned: opt(object({
    frameId: id, originalReturnRef: artifactRefSchema, beforeObservationRef: artifactRefSchema,
    ownerObservationRef: artifactRefSchema,
    context: object({ query: text, filter: id, selectedRowKey: id, scrollTop: number() }),
  })),
});
export const originalRequirementsSchema = object({
  version: choices(1), scriptId: id, assertions: array(id, 512, 1),
  operations: array(discriminated('kind', {
    'content-open': object({ id, kind: choices('content-open'), sampleKey: id }),
    'function-navigation': object({ id, kind: choices('function-navigation'), rowKey: id }),
  }), 64, 1),
});
export const nativeEnvelopeSchema = object({
  version: choices(1),
  identity: object({
    captureId: id, nativeCommit: pattern(/^[a-f0-9]{40}$/),
    nativeBuildDigest: pattern(/^[a-f0-9]{64}$/), sourceDigest: pattern(/^(?:clean|sha256:[a-f0-9]{64})$/),
    reportRef: artifactRefSchema, reportStatus: choices('PASS', 'FAIL', 'BLOCKED'),
    actorId: id, activationId: id, readIdentity: id, fixtureEpoch: id, fixtureKind: choices('synthetic-acceptance'),
    scenarioId: id, scriptId: id, generation: number(1, true),
    viewport: object({ width: number(1, true), height: number(1, true) }),
    locale: choices('zh-CN', 'en', 'en-US'), theme: choices('light', 'dark'),
    exportPolicy: choices('fixture-presentation-only'),
  }),
  integrity: object({ assembledBy: choices('device-search-journey'), verifiedArtifacts: array(object({
    ref: artifactRefSchema, sha256: pattern(/^[a-f0-9]{64}$/),
  }), 4096, 1) }),
  initialFrameId: id,
  frames: array(object({ ...frameFields, readObservation: readObservationSchema,
    viewport: opt(object({ width: number(1, true), height: number(1, true) })),
    nativeObservationRef: artifactRefSchema, targets: nativeTargets }), 64, 1),
  objects: nativeObjects,
  transitions: array(object({ ...transitionFields, requestIds: array(id, 512),
    nativeActionRef: artifactRefSchema, nativeObservationRefs: refs }), 512),
  opens: array(open, 4096),
  originalTrajectory: opt(object({
    requirements: originalRequirementsSchema,
    bindings: array(object({ stepId: id, frameId: id, rowKey: id,
      originalRequestId: opt(id), navigationSequence: opt(number(1, true)) }), 64, 1),
  })),
  commonFixture: opt(object({
    inputRef: artifactRefSchema,
    rows: array(object({
      frameId: id, rowKey: id, sampleKey: id, receiptRef: artifactRefSchema,
      readbackRef: artifactRefSchema, parentReceiptRef: opt(artifactRefSchema),
      ownerObservationRef: artifactRefSchema,
    }), 4096),
    objects: opt(array(object({
      objectKey: id, originalRequestId: id, targetObservationRef: artifactRefSchema,
      bodies: array(object({ id, sampleKey: id, receiptRef: artifactRefSchema,
        readbackRef: artifactRefSchema, parentReceiptRef: opt(artifactRefSchema) }), 1025, 1),
    }), 128)),
  })),
});
export const demoEnvelopeSchema = object({
  version: choices(1), kind: choices('prototype-search-demo'), id, generation: number(1, true),
  initialFrameId: id, frames: array(object({ ...frameFields, targets: demoTargets }), 64, 1),
  objects: array(object(messagingFields), 128),
  transitions: array(object(transitionFields), 512),
});

export function checkInputBudget(value: unknown, depth = 0, budget = { text: 0 }) {
  ensure(depth <= 32, 'OVER_BUDGET', 'nesting');
  if (typeof value === 'string') {
    const bytes = new TextEncoder().encode(value).byteLength;
    budget.text += bytes;
    ensure(bytes <= 64 * 1024 && budget.text <= 4 * 1024 * 1024, 'OVER_BUDGET', 'text');
    ensure(!/-----BEGIN .*PRIVATE KEY-----/i.test(value), 'EXPORT_DENIED', 'private key');
    ensure(!/<\/?(?:script|style|iframe|object)\b/i.test(value), 'UNSUPPORTED_FIELD', 'active content');
  } else if (Array.isArray(value)) value.forEach(item => checkInputBudget(item, depth + 1, budget));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      ensure(!['__proto__', 'constructor', 'prototype'].includes(key), 'UNSUPPORTED_FIELD', key);
      checkInputBudget(item, depth + 1, budget);
    }
  } else ensure(value === null || value === undefined || typeof value === 'number'
    || typeof value === 'boolean', 'INVALID_SHAPE', 'inert JSON');
  if (depth === 0) ensure(new TextEncoder().encode(JSON.stringify(value)).byteLength <= 8 * 1024 * 1024,
    'OVER_BUDGET', 'input');
}

/** Native observation metadata stays in its original artifact, not in the model.
 * Native optional null means the same absent slot the shared UI already renders.
 * Only optional display slots are omitted; status, identity and rows are never filled.
 */
export function diagnosticPresentation(value: unknown): SearchSurfaceCapture {
  ensure(value && typeof value === 'object' && !Array.isArray(value), 'INVALID_PRESENTATION', 'observation');
  const observation = value as Record<string, unknown>;
  const data = structuredClone({ model: observation.model, labels: observation.labels, theme: observation.theme });
  ensure(data.model && typeof data.model === 'object' && !Array.isArray(data.model), 'INVALID_PRESENTATION', 'model');
  const presentationModel = data.model as Record<string, unknown>;
  for (const key of ['recentItems', 'quickFunctions', 'info', 'displayedQuery', 'emptyTitleKey'])
    if (presentationModel[key] === null) delete presentationModel[key];
  const groups = presentationModel.groups;
  if (Array.isArray(groups)) {
    // The DOM observer names the recorded data-group-key field groupId.
    // Preserve that identity under the public model's key spelling.
    for (const group of groups) {
      if (group && typeof group === 'object' && Object.hasOwn(group, 'groupId')) {
        ensure(!Object.hasOwn(group, 'key') || group.key === group.groupId,
          'INVALID_PRESENTATION', 'conflicting group identity');
        group.key = group.groupId;
        delete group.groupId;
      }
    }
    const displayRows = groups.flatMap(group => Array.isArray(group?.rows) ? group.rows : []);
    for (const key of ['recentItems', 'quickFunctions'])
      if (Array.isArray(presentationModel[key])) displayRows.push(...presentationModel[key]);
    for (const displayRow of displayRows) {
      if (!displayRow || typeof displayRow !== 'object') continue;
      for (const key of ['snippet', 'zoneKey', 'metaText', 'iconId', 'copyText', 'resource'])
        if (displayRow[key] === null) delete displayRow[key];
    }
  }
  checkInputBudget(data);
  presentationSchema(data, 'presentation');
  return data as SearchSurfaceCapture;
}
