import {
  canonicalDigest, integrityDigest, equalStringSets, fail,
  requireVerifiedExperienceContext,
} from './canonical.mjs';

export const EVENT_GRAPH_LIMITS = Object.freeze({
  states: 256, transitions: 1024, starts: 16, configurations: 65536, live: 8,
});

const kinds = new Set([
  'entry', 'empty', 'loading', 'waiting', 'pending', 'partial-success', 'success',
  'failure', 'unknown-outcome', 'recovery', 'cancelled', 'offline', 'degraded',
  'restored', 'long-content', 'narrow',
]);

const causalGraphs = new WeakMap();

function bindCausalGraph(graph, analysis, context, { facts, contracts }) {
  const proof = Object.freeze({ graphDigest: canonicalDigest(graph), analysisDigest: integrityDigest(analysis),
    analysis, context, factsDigest: canonicalDigest(facts), contractsDigest: canonicalDigest(contracts) });
  causalGraphs.set(graph, proof);
  return analysis;
}

export function requireValidatedCausalGraph(graph, { facts, contracts } = {}) {
  const proof = causalGraphs.get(graph);
  if (!proof || proof.graphDigest !== canonicalDigest(graph)
    || proof.analysisDigest !== integrityDigest(proof.analysis)
    || (facts && proof.factsDigest !== canonicalDigest(facts))
    || (contracts && proof.contractsDigest !== canonicalDigest(contracts))) {
    fail('EDX_BINDING_INVALID', 'event ranking requires a validated current causal graph');
  }
  requireVerifiedExperienceContext(proof.context);
  return proof.analysis;
}

function invalid(message, details) {
  fail('ED-CONTRACT-001', message, details);
}

function shape(value, required, optional = [], label = 'event') {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || required.some((key) => !Object.hasOwn(value, key))
    || Object.keys(value).some((key) => ![...required, ...optional].includes(key))) {
    invalid(`${label} has an invalid closed field set`);
  }
}

function text(value, label) {
  if (typeof value !== 'string' || !value.trim()) invalid(`${label} must be non-empty`);
}

function id(value, label = 'event ID') {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(value)) {
    invalid(`${label} must be a stable ID`);
  }
}

function list(value, label, minimum = 1) {
  if (!Array.isArray(value) || value.length < minimum) invalid(`${label} is incomplete`);
  return value;
}

function ids(value, label, minimum = 1) {
  list(value, label, minimum).forEach((item) => id(item, label));
  if (new Set(value).size !== value.length) invalid(`${label} contains duplicates`);
}

function index(values, label) {
  const result = new Map();
  for (const value of values ?? []) {
    id(value?.id, label);
    if (result.has(value.id)) invalid(`${label} contains duplicates`);
    result.set(value.id, value);
  }
  return result;
}

function ref(map, key, label) {
  const value = map.get(key);
  if (!value) invalid(`${label} does not resolve: ${key}`);
  return value;
}

function enumeration(value, allowed, label) {
  if (!allowed.includes(value)) invalid(`${label} is unsupported`);
}

export function isEventAwareCase(value) {
  return ['eventSources', 'asyncActions', 'externalEvents'].some(
    (key) => Object.hasOwn(value?.contract ?? {}, key),
  ) || ['asyncBindings', 'eventBindings'].some(
    (key) => Object.hasOwn(value?.candidate ?? {}, key),
  ) || (value?.candidate?.transitions ?? []).some((edge) => Object.hasOwn(edge, 'trigger'))
    || (value?.contract?.acceptedTrace ?? []).some((trace) => Object.hasOwn(trace, 'triggerTrace'));
}

export function isCaseBoundGraph(graph) {
  return graph?.kind !== undefined || graph?.roots !== undefined
    || graph?.edges?.some((edge) => edge.trigger !== undefined || edge.caseTransitionId !== undefined);
}

export function eventSourceRefs(value) {
  const sources = [];
  function visit(item) {
    if (!item || typeof item !== 'object') return;
    if (Object.hasOwn(item, 'blobDigest')) sources.push(item);
    else Object.values(item).forEach(visit);
  }
  visit(value);
  return sources;
}

function source(value) {
  shape(value, ['path', 'blobDigest', 'lineStart', 'lineEnd'], ['symbol'], 'EventSourceRef');
  text(value.path, 'event source path');
  if (value.path.startsWith('/') || value.path.split('/').includes('..')
    || !/^sha256:[0-9a-f]{64}$/.test(value.blobDigest)
    || !Number.isSafeInteger(value.lineStart) || value.lineStart < 1
    || !Number.isSafeInteger(value.lineEnd) || value.lineEnd < value.lineStart) {
    invalid('event source digest/path/range is invalid');
  }
  if (value.symbol !== undefined) text(value.symbol, 'event source symbol');
}

function sources(values) {
  list(values, 'event source references').forEach(source);
}

function policy(value) {
  shape(value, ['channelId', 'generationKey', 'capturedEpochKey', 'currentEpochKey', 'freshness', 'sourceRefs']);
  ['channelId', 'generationKey', 'capturedEpochKey', 'currentEpochKey'].forEach((key) => id(value[key]));
  if (value.capturedEpochKey === value.currentEpochKey) invalid('capture and current epoch keys must differ');
  enumeration(value.freshness, ['captured-epoch-equality'], 'publication freshness');
  sources(value.sourceRefs);
}

function channels(values, label, minimum = 1) {
  list(values, label, minimum);
  values.forEach((item) => id(item?.channelId, label));
  if (new Set(values.map((item) => item.channelId)).size !== values.length) invalid(`${label} contains duplicate channels`);
  return new Map(values.map((item) => [item.channelId, item]));
}

function outcome(value, contract) {
  shape(value, ['id', 'resultKind', 'meaning', 'sourceRefs', 'publicationEffects'],
    contract.rawOutcomes ? ['rawOutcomeId'] : []);
  if (!kinds.has(value.resultKind)) invalid('event outcome kind is invalid');
  text(value.meaning, 'event outcome meaning');
  sources(value.sourceRefs);
  channels(value.publicationEffects, 'publication effects', 0);
  for (const effect of value.publicationEffects) {
    shape(effect, ['channelId', 'effect']);
    enumeration(effect.effect, ['none', 'publish-current', 'retain-current'], 'publication effect');
  }
  if (!equalStringSets(value.publicationEffects.map((item) => item.channelId),
    (contract.publicationPolicies ?? []).map((item) => item.channelId))) invalid('publication effects must exactly cover policy channels');
  if (contract.rawOutcomes) ref(index(contract.rawOutcomes, 'raw outcomes'), value.rawOutcomeId, 'raw outcome');
}

function advances(values, policies, currentRefs) {
  if (values === undefined) return new Map();
  const result = channels(values, 'epoch advances');
  for (const advance of values) {
    shape(advance, ['channelId', 'currentEpochRef', 'sourceRefs']);
    ref(policies, advance.channelId, 'advance policy');
    currentReference(currentRefs, advance.channelId, advance.currentEpochRef);
    sources(advance.sourceRefs);
  }
  return result;
}

function currentReference(currentRefs, channelId, currentEpochRef) {
  id(currentEpochRef, 'current epoch reference');
  if (currentRefs.has(channelId) && currentRefs.get(channelId) !== currentEpochRef) invalid('channel current epoch references disagree');
  currentRefs.set(channelId, currentEpochRef);
}

function binding(value, contract, async, currentRefs) {
  shape(value, async
    ? ['id', 'asyncActionContractId', 'identityBindings', 'occurrenceRef', 'occurrenceSource', 'pendingStateIds', 'sourceRefs']
    : ['id', 'eventContractId', 'identityBindings', 'sourceRefs'], ['publicationCaptures', 'epochAdvances']);
  list(value.identityBindings, 'identity bindings').forEach((item) => {
    shape(item, ['key', 'valueRef', 'source']);
    id(item.key); id(item.valueRef); source(item.source);
  });
  if (!equalStringSets(value.identityBindings.map((item) => item.key), contract.identityKeys)) {
    invalid('identity bindings must exactly cover owning identity keys');
  }
  sources(value.sourceRefs);
  if (async) {
    id(value.occurrenceRef); source(value.occurrenceSource);
    ids(value.pendingStateIds, 'pending states');
  }
  const policies = new Map((contract.publicationPolicies ?? []).map((item) => [item.channelId, item]));
  const advanced = advances(value.epochAdvances, policies, currentRefs);
  const captured = value.publicationCaptures === undefined ? new Map()
    : channels(value.publicationCaptures, 'publication captures');
  for (const capture of captured.values()) {
    shape(capture, ['channelId', 'capturedEpochRef', 'currentEpochRef', 'currentEpochEffect', 'sourceRefs']);
    ['channelId', 'capturedEpochRef', 'currentEpochRef'].forEach((key) => id(capture[key]));
    ref(policies, capture.channelId, 'capture policy');
    if (capture.capturedEpochRef === capture.currentEpochRef) invalid('publication capture channel/slots disagree');
    if (advanced.has(capture.channelId)) invalid('duplicate capture/advance channel');
    currentReference(currentRefs, capture.channelId, capture.currentEpochRef);
    enumeration(capture.currentEpochEffect, ['retain', 'advance'], 'capture effect');
    sources(capture.sourceRefs);
  }
  if (!equalStringSets([...captured.keys(), ...advanced.keys()], [...policies.keys()])) {
    invalid('publication captures/advances must exactly cover policy channels');
  }
}

function publication(trigger, eventOutcome, bound, contract, currentRefs) {
  const policies = new Map((contract.publicationPolicies ?? []).map((item) => [item.channelId, item]));
  const captured = new Map((bound.publicationCaptures ?? []).map((item) => [item.channelId, item]));
  const effects = new Map(eventOutcome.publicationEffects.map((item) => [item.channelId, item.effect]));
  const conditions = trigger.publicationConditions === undefined ? new Map()
    : channels(trigger.publicationConditions, 'publication conditions');
  const advanced = advances(trigger.epochAdvances, policies, currentRefs);
  for (const value of conditions.values()) {
    const capture = ref(captured, value.channelId, 'publication predicate capture');
    if (value.kind === 'foreign-generation') {
      shape(value, ['kind', 'channelId', 'sourceRefs']);
      if (effects.get(value.channelId) !== 'retain-current') invalid('foreign observation cannot publish');
    } else {
      shape(value, ['kind', 'channelId', 'capturedEpochRef', 'currentEpochRef',
        'generationRelation', 'epochRelation', 'currentEpochEffect', 'sourceRefs']);
      enumeration(value.kind, ['captured-epoch-equality'], 'publication predicate');
      enumeration(value.generationRelation, ['same-generation'], 'generation predicate');
      enumeration(value.epochRelation, ['equal-current', 'superseded'], 'epoch predicate');
      enumeration(value.currentEpochEffect, ['retain', 'advance'], 'publication update');
      if (value.capturedEpochRef !== capture.capturedEpochRef
        || value.currentEpochRef !== capture.currentEpochRef
        || (value.epochRelation === 'superseded'
          && (effects.get(value.channelId) !== 'retain-current' || value.currentEpochEffect !== 'retain'))
        || (effects.get(value.channelId) !== 'publish-current' && value.currentEpochEffect !== 'retain')) {
        invalid('publication effect contradicts captured/current equality');
      }
    }
    if (advanced.has(value.channelId)) invalid('duplicate condition/advance channel');
    sources(value.sourceRefs);
  }
  const guarded = [...conditions.values()].some((condition) => condition.kind === 'captured-epoch-equality'
    && condition.epochRelation === 'equal-current');
  const foreign = [...conditions.values()].some((condition) => condition.kind === 'foreign-generation');
  const immediate = trigger.kind === 'external-event' && !bound.publicationCaptures
    && Boolean(bound.epochAdvances);
  if (immediate && bound.epochAdvances.some((advance) => effects.get(advance.channelId) !== 'publish-current')) {
    invalid('capture-free advance requires admitted publication');
  }
  for (const [channelId, effect] of effects) {
    if (effect !== 'publish-current') continue;
    const condition = conditions.get(channelId);
    if (foreign || (captured.has(channelId)
      ? condition?.kind !== 'captured-epoch-equality' || condition.epochRelation !== 'equal-current'
      : !guarded && !(immediate && bound.epochAdvances.some((item) => item.channelId === channelId)))) {
      invalid('publication lacks its current source guard');
    }
  }
  for (const channelId of advanced.keys()) {
    if (foreign || !guarded || effects.get(channelId) !== 'publish-current') invalid('unguarded/non-publication epoch advance');
  }
  if (foreign && [...effects.values()].some((effect) => effect !== 'retain-current')) {
    invalid('foreign observation must retain every channel');
  }
}

export function activationActionId(edge) {
  return edge.candidateActionId ?? (edge.trigger?.kind === 'action-start' ? edge.trigger.candidateActionId : undefined);
}

export function initiatingActionId(edge, transitions) {
  if (edge?.trigger?.kind === 'action-completion') {
    return activationActionId(transitions.get(edge.trigger.startTransitionId));
  }
  return activationActionId(edge ?? {});
}

export function validateEventTransitionShape(edge) {
  const common = ['id', 'journeyId', 'fromStateId', 'toStateId', 'preserves', 'authoritativeReadback'];
  shape(edge, [...common, edge.trigger === undefined ? 'candidateActionId' : 'trigger'], [], 'transition');
  if (edge.trigger === undefined) return;
  const trigger = edge.trigger;
  switch (trigger?.kind) {
    case 'action-start':
      shape(trigger, ['kind', 'candidateActionId', 'bindingId']);
      id(trigger.candidateActionId); id(trigger.bindingId);
      break;
    case 'action-completion':
      shape(trigger, ['kind', 'startTransitionId', 'occurrenceRef', 'outcomeId'], ['publicationConditions', 'epochAdvances']);
      id(trigger.startTransitionId); id(trigger.occurrenceRef); id(trigger.outcomeId);
      break;
    case 'external-event':
      shape(trigger, ['kind', 'bindingId', 'outcomeId'], ['publicationConditions', 'epochAdvances']);
      id(trigger.bindingId); id(trigger.outcomeId);
      break;
    default: invalid('unknown transition trigger');
  }
}

export function acceptedTriggerStep(edge, transitions, contract, candidate) {
  const trigger = edge.trigger;
  if (!trigger) {
    return { kind: 'synchronous-action', actionContractId: candidate.actions.find(
      (item) => item.id === edge.candidateActionId,
    ).contractActionId };
  }
  if (trigger.kind === 'action-start') {
    return { kind: trigger.kind, asyncActionContractId: candidate.asyncBindings.find(
      (item) => item.id === trigger.bindingId,
    ).asyncActionContractId };
  }
  if (trigger.kind === 'action-completion') {
    return { kind: trigger.kind, startStepIndex: transitions.findIndex(
      (item) => item.id === trigger.startTransitionId,
    ), outcomeId: trigger.outcomeId };
  }
  return { kind: trigger.kind, eventContractId: candidate.eventBindings.find(
    (item) => item.id === trigger.bindingId,
  ).eventContractId, outcomeId: trigger.outcomeId };
}

export function validateEventCaseStructure(value) {
  if (!isEventAwareCase(value)) return;
  const { contract, candidate } = value;
  for (const [owner, keys] of [[contract, ['eventSources', 'asyncActions', 'externalEvents']],
    [candidate, ['asyncBindings', 'eventBindings']]]) {
    for (const key of keys) if (owner[key] !== undefined) list(owner[key], key);
  }
  const sourceContracts = index(contract.eventSources, 'event source contracts');
  if (!sourceContracts.size) invalid('event-aware Case requires accepted source contracts');
  for (const item of sourceContracts.values()) {
    shape(item, ['id', 'authority', 'source', 'clause', 'statement']);
    enumeration(item.authority, ['accepted-product', 'accepted-client'], 'event authority');
    source(item.source); text(item.clause, 'event source clause'); text(item.statement, 'event source statement');
  }
  const asyncContracts = index(contract.asyncActions, 'async action contracts');
  const eventContracts = index(contract.externalEvents, 'external event contracts');
  const actions = index(candidate.actions, 'candidate actions');
  const states = index(candidate.states, 'states');
  const transitions = index(candidate.transitions, 'transitions');
  const usedSources = new Set();
  const policies = new Map();
  for (const [collection, async] of [[asyncContracts, true], [eventContracts, false]]) {
    for (const item of collection.values()) {
      shape(item, async
        ? ['id', 'journeyId', 'actionContractId', 'sourceContractIds', 'completionOwner', 'identityKeys',
          'occurrenceKey', 'pendingProductStateId', 'outcomes']
        : ['id', 'journeyId', 'kind', 'sourceContractIds', 'producerOwner', 'eventName',
          'identityKeys', 'recurring', 'outcomes'], ['publicationPolicies', 'rawOutcomes']);
      if (!contract.productIntent.journeyIds.includes(item.journeyId)) invalid('event Journey is unowned');
      ids(item.identityKeys, 'event identity keys');
      ids(item.sourceContractIds, 'event source contracts');
      item.sourceContractIds.forEach((key) => { ref(sourceContracts, key, 'event source'); usedSources.add(key); });
      if (async) {
        if (!contract.actions.some((action) => action.id === item.actionContractId)
          || !contract.stateRequirements.find((r) => r.journeyId === item.journeyId)
            .productStateIds.includes(item.pendingProductStateId)) invalid('async action/pending product state is unowned');
        id(item.completionOwner); id(item.occurrenceKey); id(item.pendingProductStateId);
        if (item.identityKeys.includes(item.occurrenceKey)) invalid('occurrence key is not immutable request identity');
      } else {
        enumeration(item.kind, ['entry', 'lifecycle', 'publication'], 'external event kind');
        id(item.producerOwner); text(item.eventName, 'external event name');
        if (typeof item.recurring !== 'boolean') invalid('external event recurring must be boolean');
      }
      if (item.publicationPolicies !== undefined) {
        channels(item.publicationPolicies, 'publication policies');
        for (const declared of item.publicationPolicies) {
          policy(declared);
          const old = policies.get(declared.channelId);
          if (old && canonicalDigest(old) !== canonicalDigest(declared)) invalid('channel policies disagree');
          policies.set(declared.channelId, declared);
        }
      }
      if (item.rawOutcomes !== undefined) {
        list(item.rawOutcomes, 'raw outcomes');
        index(item.rawOutcomes, 'raw outcomes');
        for (const raw of item.rawOutcomes) {
          shape(raw, ['id', 'meaning', 'sourceRefs']);
          text(raw.meaning, 'raw outcome meaning'); sources(raw.sourceRefs);
        }
      }
      list(item.outcomes, 'event outcomes');
      index(item.outcomes, 'event outcomes');
      item.outcomes.forEach((entry) => outcome(entry, item));
      if (item.rawOutcomes && !equalStringSets([...new Set(item.outcomes.map((entry) => entry.rawOutcomeId))],
        item.rawOutcomes.map((entry) => entry.id))) invalid('orphan raw outcome');
    }
  }
  if (!equalStringSets([...usedSources], [...sourceContracts.keys()])) invalid('orphan event source contract');
  const asyncBindings = index(candidate.asyncBindings, 'async bindings');
  const eventBindings = index(candidate.eventBindings, 'external bindings');
  const currentRefs = new Map();
  for (const [collection, contracts, async] of [[asyncBindings, asyncContracts, true], [eventBindings, eventContracts, false]]) {
    const used = new Set();
    for (const item of collection.values()) {
      const owner = ref(contracts, item[async ? 'asyncActionContractId' : 'eventContractId'], 'binding owner');
      used.add(owner.id); binding(item, owner, async, currentRefs);
      if (async) for (const stateId of item.pendingStateIds) {
        const state = ref(states, stateId, 'pending state');
        if (state.kind !== 'pending' || state.journeyId !== owner.journeyId) invalid('pending state lineage disagrees');
      }
    }
    if (!equalStringSets([...used], [...contracts.keys()])) invalid('orphan event contract');
  }
  const usedBindings = new Set();
  const completedOutcomes = new Map();
  for (const edge of transitions.values()) {
    validateEventTransitionShape(edge);
    const trigger = edge.trigger;
    if (!trigger) {
      const action = ref(actions, edge.candidateActionId, 'synchronous action');
      if ([...asyncContracts.values()].some((owner) => owner.journeyId === edge.journeyId
        && owner.actionContractId === action.contractActionId)) invalid('synchronous arm bypasses async lifecycle');
      continue;
    }
    let bound; let owner;
    if (trigger.kind === 'action-start') {
      bound = ref(asyncBindings, trigger.bindingId, 'async binding');
      owner = ref(asyncContracts, bound.asyncActionContractId, 'async owner');
      if (ref(actions, trigger.candidateActionId, 'start action').contractActionId !== owner.actionContractId
        || !bound.pendingStateIds.includes(edge.toStateId)) invalid('start bypasses its pending/action binding');
    } else if (trigger.kind === 'action-completion') {
      const start = ref(transitions, trigger.startTransitionId, 'completion start');
      if (start.trigger?.kind !== 'action-start' || start.journeyId !== edge.journeyId) invalid('completion start lineage disagrees');
      bound = ref(asyncBindings, start.trigger.bindingId, 'completion binding');
      owner = ref(asyncContracts, bound.asyncActionContractId, 'completion owner');
      if (trigger.occurrenceRef !== bound.occurrenceRef
        || !bound.pendingStateIds.includes(edge.fromStateId)
        || trigger.publicationConditions?.some((condition) => condition.kind === 'foreign-generation')) invalid('completion occurrence/pending lineage disagrees');
    } else {
      bound = ref(eventBindings, trigger.bindingId, 'external binding');
      owner = ref(eventContracts, bound.eventContractId, 'external owner');
      if (edge.authoritativeReadback) invalid('external event cannot acknowledge an action');
    }
    usedBindings.add(bound.id);
    if (owner.journeyId !== edge.journeyId) invalid('event crosses Journey owner');
    if (trigger.kind !== 'action-start') {
      const declared = ref(index(owner.outcomes, 'outcomes'), trigger.outcomeId, 'event outcome');
      const target = ref(states, edge.toStateId, 'outcome target');
      if (target.kind !== declared.resultKind || target.visibleMeaning !== declared.meaning) invalid('outcome target kind/meaning disagrees');
      publication(trigger, declared, bound, owner, currentRefs);
      const key = trigger.kind === 'action-completion' ? trigger.startTransitionId : bound.id;
      const set = completedOutcomes.get(key) ?? new Set();
      set.add(declared.id); completedOutcomes.set(key, set);
    }
  }
  if (!equalStringSets([...usedBindings], [...asyncBindings.keys(), ...eventBindings.keys()])) invalid('orphan event binding');
  for (const edge of transitions.values()) if (edge.trigger?.kind === 'action-start') {
    const owner = asyncContracts.get(asyncBindings.get(edge.trigger.bindingId).asyncActionContractId);
    if (!equalStringSets([...(completedOutcomes.get(edge.id) ?? [])], owner.outcomes.map((item) => item.id))) {
      invalid('start lacks exhaustive completion outcomes', { transitionId: edge.id });
    }
  }
  for (const bound of eventBindings.values()) {
    const owner = eventContracts.get(bound.eventContractId);
    if (!equalStringSets([...(completedOutcomes.get(bound.id) ?? [])], owner.outcomes.map((item) => item.id))) {
      invalid('external binding lacks exhaustive outcomes');
    }
  }
  for (const journey of candidate.journeys) {
    const accepted = contract.acceptedTrace.find((item) => item.journeyId === journey.journeyId);
    const selected = journey.steps.map((step) => transitions.get(step.transitionId));
    const aware = candidate.transitions.some((edge) => edge.journeyId === journey.journeyId && edge.trigger);
    if (aware) {
      list(accepted.triggerTrace, 'accepted trigger trace');
      const expected = selected.map((edge) => acceptedTriggerStep(edge, selected, contract, candidate));
      if (canonicalDigest(expected) !== canonicalDigest(accepted.triggerTrace)) invalid('accepted trigger trace differs from selected lifecycle');
      if (expected.some((step, position) => step.kind === 'action-completion'
        && (step.startStepIndex < 0 || step.startStepIndex >= position))) invalid('accepted completion lacks earlier start');
    } else if (accepted.triggerTrace !== undefined) invalid('synchronous Journey forbids trigger trace');
    const projected = selected.map((edge) => activationActionId(edge)).filter(Boolean)
      .map((key) => actions.get(key).contractActionId);
    if (canonicalDigest(projected) !== canonicalDigest(accepted.requiredActionIds)) invalid('accepted actions differ from activation projection');
  }
}

function comparePair(left, right) {
  return left[0] - right[0] || left[1] - right[1];
}

// Shared finite traversal for the canonical Case and every mapped Reasoning edge.
export function analyzeEventGraph(value, {
  states = value.candidate.states,
  edges = value.candidate.transitions,
  roots = value.candidate.journeys.map((journey) => ({
    journeyId: journey.journeyId, entryStateId: journey.startStateId,
  })),
  canonicalStateIds = new Map(states.map((state) => [state.id, state.id])),
} = {}) {
  const starts = edges.filter((edge) => edge.trigger?.kind === 'action-start');
  for (const [size, limit, label] of [[states.length, EVENT_GRAPH_LIMITS.states, 'states'],
    [edges.length, EVENT_GRAPH_LIMITS.transitions, 'transitions'],
    [starts.length, EVENT_GRAPH_LIMITS.starts, 'start definitions']]) {
    if (size > limit) invalid(`event graph exceeds TOTAL ${label} bound`, { size, limit });
  }
  const canonicalStates = index(value.candidate.states, 'canonical states');
  const adjacency = new Map(states.map((state) => [state.id, []]));
  const asyncBindings = index(value.candidate.asyncBindings, 'async bindings');
  const eventBindings = index(value.candidate.eventBindings, 'event bindings');
  const eventContracts = index(value.contract.externalEvents, 'event contracts');
  const asyncContracts = index(value.contract.asyncActions, 'async contracts');
  const generations = new Map([...asyncContracts.values(), ...eventContracts.values()]
    .flatMap((owner) => (owner.publicationPolicies ?? []).map((declared) =>
      [declared.channelId, declared.generationKey])));
  const byEdge = index(edges, 'event graph edges');
  for (const edge of edges) {
    if (!adjacency.has(edge.fromStateId) || !adjacency.has(edge.toStateId)) invalid('event endpoint is missing');
    const from = canonicalStates.get(canonicalStateIds.get(edge.fromStateId));
    const to = canonicalStates.get(canonicalStateIds.get(edge.toStateId));
    if (!from || !to || from.journeyId !== to.journeyId || from.journeyId !== edge.journeyId) invalid('event crosses root ownership');
    adjacency.get(edge.fromStateId).push(edge);
  }
  for (const items of adjacency.values()) items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const configs = new Map();
  const arcs = new Map();
  const distances = new Map();
  const work = [];
  function add(config, distance) {
    const key = canonicalDigest(config);
    if (!configs.has(key)) {
      if (configs.size >= EVENT_GRAPH_LIMITS.configurations) invalid('event graph exceeds TOTAL configuration bound', {
        limit: EVENT_GRAPH_LIMITS.configurations, attemptedCount: configs.size + 1,
        journeyId: config.journeyId, stateId: config.stateId,
      });
      configs.set(key, config); arcs.set(key, []);
    }
    if (!distances.has(key) || comparePair(distance, distances.get(key)) < 0) {
      distances.set(key, distance); work.push(key);
    }
    return key;
  }
  function advance(config, channel) {
    for (const slot of Object.values(config.slots)) if (slot.channels[channel] === 'equal-current') {
      slot.channels[channel] = 'superseded';
    }
  }
  function capture(config, key, bound) {
    for (const declared of bound.epochAdvances ?? []) advance(config, declared.channelId);
    for (const declared of bound.publicationCaptures ?? []) {
      if (declared.currentEpochEffect === 'advance') advance(config, declared.channelId);
    }
    config.slots[key] = { channels: Object.fromEntries([...(bound.publicationCaptures ?? [])]
      .sort((a, b) => a.channelId < b.channelId ? -1 : 1)
      .map((declared) => [declared.channelId, config.ended.includes(declared.channelId)
        ? 'foreign-generation' : 'equal-current'])) };
  }
  function generationEnded(config, owner) {
    return (owner.publicationPolicies ?? []).some((declared) => config.ended.includes(declared.channelId));
  }
  function foreignObservation(edge) {
    return edge.trigger?.kind === 'external-event'
      && edge.trigger.publicationConditions?.some((condition) => condition.kind === 'foreign-generation');
  }
  function endGeneration(config, channelId) {
    const generation = ref(generations, channelId, 'publication generation');
    const endedChannels = new Set([...generations].filter(([, key]) => key === generation).map(([channel]) => channel));
    config.ended = [...new Set([...config.ended, ...endedChannels])].sort();
    for (const slot of Object.values(config.slots)) for (const channel of Object.keys(slot.channels)) {
      if (endedChannels.has(channel)) slot.channels[channel] = 'foreign-generation';
    }
  }
  function applicable(config, key, edge) {
    const trigger = edge.trigger;
    const owner = trigger.kind === 'action-completion'
      ? asyncContracts.get(asyncBindings.get(byEdge.get(trigger.startTransitionId).trigger.bindingId).asyncActionContractId)
      : eventContracts.get(eventBindings.get(trigger.bindingId).eventContractId);
    return (!generationEnded(config, owner) || foreignObservation(edge))
      && (trigger.publicationConditions ?? []).every((predicate) =>
        config.slots[key]?.channels[predicate.channelId] === (predicate.kind === 'foreign-generation'
          ? 'foreign-generation' : predicate.epochRelation));
  }
  function rawId(owner, edge) {
    return owner.outcomes.find((item) => item.id === edge.trigger.outcomeId)?.rawOutcomeId;
  }
  function rawProjections(config, slotId, owner, outgoing) {
    return owner.rawOutcomes.map((raw) => {
      const matching = outgoing.filter((edge) => rawId(owner, edge) === raw.id && applicable(config, slotId, edge));
      if (matching.length !== 1) invalid(matching.length ? 'ambiguous raw delivery presentation'
        : 'incomplete raw delivery presentation', { stateId: config.stateId, rawOutcomeId: raw.id,
        ownerId: owner.id, edgeIds: matching.map((edge) => edge.id) });
      return { rawOutcomeId: raw.id };
    });
  }
  function internal(config, distance, fromKey) {
    const target = add(config, distance);
    arcs.get(fromKey).push({ target, edgeId: null });
  }
  function deliveryMatches(config, edge) {
    if (!config.delivery) return true;
    const trigger = edge.trigger;
    if (config.delivery.startId) {
      if (trigger?.kind !== 'action-completion' || trigger.startTransitionId !== config.delivery.startId) return false;
      const bound = asyncBindings.get(byEdge.get(trigger.startTransitionId).trigger.bindingId);
      return rawId(asyncContracts.get(bound.asyncActionContractId), edge) === config.delivery.rawOutcomeId;
    }
    if (trigger?.kind !== 'external-event' || trigger.bindingId !== config.delivery.bindingId) return false;
    if (config.delivery.rawOutcomeId !== undefined) {
      const bound = eventBindings.get(trigger.bindingId);
      return rawId(eventContracts.get(bound.eventContractId), edge) === config.delivery.rawOutcomeId;
    }
    return trigger.outcomeId === config.delivery.outcomeId;
  }
  for (const root of [...roots].sort((a, b) => a.journeyId < b.journeyId ? -1 : 1)) {
    if (canonicalStates.get(canonicalStateIds.get(root.entryStateId))?.journeyId !== root.journeyId) invalid('root Journey identity disagrees');
    add({ stateId: root.entryStateId, journeyId: root.journeyId, live: [], slots: {}, ended: [], delivery: null }, [0, 0]);
  }
  const visitedEdges = new Set();
  for (let position = 0; position < work.length; position += 1) {
    const key = work[position];
    const config = configs.get(key);
    const distance = distances.get(key);
    const outgoing = adjacency.get(config.stateId);
    const state = canonicalStates.get(canonicalStateIds.get(config.stateId));
    if (state.kind === 'success' && config.live.length) invalid('success retains live action occurrences', { stateId: state.id });
    // Token absence is never hidden by a freshness predicate or absent capture.
    for (const edge of outgoing) if (edge.trigger?.kind === 'action-completion'
      && !config.live.includes(edge.trigger.startTransitionId)) {
      invalid('completion missing-start/replay on a reachable configuration', { edgeId: edge.id, stateId: config.stateId });
    }
    for (const startId of config.live) {
      const start = byEdge.get(startId);
      if (!asyncBindings.get(start.trigger.bindingId).pendingStateIds.includes(state.id)) {
        invalid('live occurrence escaped its declared pending states', { startId, stateId: state.id });
      }
    }
    if (!config.delivery) for (const bound of eventBindings.values()) {
      const owner = eventContracts.get(bound.eventContractId);
      if (owner.rawOutcomes && config.slots[`event:${bound.id}`]
        && (!generationEnded(config, owner) || outgoing.some((edge) =>
          edge.trigger?.bindingId === bound.id && foreignObservation(edge)))) {
        rawProjections(config, `event:${bound.id}`, owner, outgoing.filter(
          (edge) => edge.trigger?.kind === 'external-event' && edge.trigger.bindingId === bound.id,
        ));
      }
    }
    const sampledBindings = new Set();
    const sampledStarts = new Set();
    for (const edge of outgoing) {
      const trigger = edge.trigger;
      if (trigger?.kind === 'external-event' && config.delivery === null) {
        const bound = eventBindings.get(trigger.bindingId);
        const owner = eventContracts.get(bound.eventContractId);
        const slotId = `event:${bound.id}`;
        if (generationEnded(config, owner) && !foreignObservation(edge)) continue;
        const immediate = !bound.publicationCaptures && Boolean(bound.epochAdvances);
        if (!immediate && !config.slots[slotId]) {
          const captured = structuredClone(config);
          capture(captured, slotId, bound);
          internal(captured, distance, key);
          continue;
        }
        if (!immediate || owner.rawOutcomes) {
          if (sampledBindings.has(bound.id)) continue;
          sampledBindings.add(bound.id);
          const alternatives = outgoing.filter((item) => item.trigger?.kind === 'external-event'
            && item.trigger.bindingId === bound.id);
          // The complete raw domain is an incoming input, independent of outputs.
          const inputs = owner.rawOutcomes ? rawProjections(config, slotId, owner, alternatives)
            : alternatives.filter((item) => applicable(config, slotId, item))
              .map((item) => ({ outcomeId: item.trigger.outcomeId }));
          for (const input of inputs) {
            const delivered = structuredClone(config);
            delivered.delivery = { bindingId: bound.id, ...input };
            internal(delivered, distance, key);
          }
          for (const condition of alternatives.flatMap((item) => item.trigger.publicationConditions ?? [])) {
            if (condition.kind !== 'foreign-generation' || config.ended.includes(condition.channelId)) continue;
            const ended = structuredClone(config);
            endGeneration(ended, condition.channelId);
            internal(ended, distance, key);
          }
          continue;
        }
      }
      if (trigger?.kind === 'action-completion' && config.delivery === null) {
        const bound = asyncBindings.get(byEdge.get(trigger.startTransitionId).trigger.bindingId);
        const owner = asyncContracts.get(bound.asyncActionContractId);
        if (generationEnded(config, owner)) continue;
        if (owner.rawOutcomes) {
          if (sampledStarts.has(trigger.startTransitionId)) continue;
          sampledStarts.add(trigger.startTransitionId);
          const alternatives = outgoing.filter((item) => item.trigger?.kind === 'action-completion'
            && item.trigger.startTransitionId === trigger.startTransitionId);
          for (const input of rawProjections(config, trigger.startTransitionId, owner, alternatives)) {
            const delivered = structuredClone(config);
            delivered.delivery = { startId: trigger.startTransitionId, ...input };
            internal(delivered, distance, key);
          }
          continue;
        }
      }
      if (!deliveryMatches(config, edge)) continue;
      const next = structuredClone(config);
      const activation = activationActionId(edge) ? 1 : 0;
      if (trigger?.kind === 'action-start') {
        const bound = asyncBindings.get(trigger.bindingId);
        const owner = asyncContracts.get(bound.asyncActionContractId);
        if (generationEnded(config, owner)) continue;
        const identity = canonicalDigest(bound.identityBindings.map(({ key: k, valueRef }) => [k, valueRef]).sort());
        if (config.live.some((startId) => {
          const liveBound = asyncBindings.get(byEdge.get(startId).trigger.bindingId);
          const liveOwner = asyncContracts.get(liveBound.asyncActionContractId);
          return liveOwner.actionContractId === owner.actionContractId
            && identity === canonicalDigest(liveBound.identityBindings.map(({ key: k, valueRef }) => [k, valueRef]).sort());
        })) invalid('second activation while the same request is live', { edgeId: edge.id });
        if (next.live.length >= EVENT_GRAPH_LIMITS.live) invalid('event graph exceeds eight live starts', {
          edgeId: edge.id, stateId: config.stateId, limit: EVENT_GRAPH_LIMITS.live,
        });
        next.live.push(edge.id); next.live.sort(); capture(next, edge.id, bound);
      } else if (trigger?.kind === 'action-completion') {
        if (!applicable(config, trigger.startTransitionId, edge)) continue;
        next.live = next.live.filter((startId) => startId !== trigger.startTransitionId);
        delete next.slots[trigger.startTransitionId];
        next.delivery = null;
      } else if (trigger?.kind === 'external-event') {
        const bound = eventBindings.get(trigger.bindingId);
        if (!applicable(config, `event:${bound.id}`, edge)) continue;
        const owner = eventContracts.get(bound.eventContractId);
        if (!owner.recurring && config.slots[`used:${bound.id}`]) invalid('non-recurring external event replay');
        delete next.slots[`event:${bound.id}`];
        if (!owner.recurring) next.slots[`used:${bound.id}`] = { channels: {}, used: true };
        // A capture-free handler's initiation and accepted update cannot interleave.
        if (!bound.publicationCaptures) for (const declared of bound.epochAdvances ?? []) advance(next, declared.channelId);
        next.delivery = null;
      }
      for (const condition of trigger?.publicationConditions ?? []) {
        if (condition.currentEpochEffect === 'advance') advance(next, condition.channelId);
      }
      for (const declared of trigger?.epochAdvances ?? []) advance(next, declared.channelId);
      next.stateId = edge.toStateId;
      const target = add(next, [distance[0] + activation, distance[1] + 1]);
      arcs.get(key).push({ target, edgeId: edge.id });
      visitedEdges.add(edge.id);
    }
  }
  const unreachableEdge = edges.find((edge) => !visitedEdges.has(edge.id));
  if (unreachableEdge) invalid('event graph contains an inapplicable/unreachable behavior edge', {
    edgeId: unreachableEdge.id, journeyId: unreachableEdge.journeyId,
  });
  const stateDistances = new Map();
  for (const [key, config] of configs) {
    const pair = distances.get(key);
    if (!stateDistances.has(config.stateId) || comparePair(pair, stateDistances.get(config.stateId)) < 0) {
      stateDistances.set(config.stateId, pair);
    }
  }
  const unreachableState = states.find((state) => !stateDistances.has(state.id));
  if (unreachableState) invalid('event graph omits root-reachable state coverage', { stateId: unreachableState.id });
  const reverse = new Map([...configs.keys()].map((key) => [key, []]));
  for (const [key, links] of arcs) for (const link of links) reverse.get(link.target).push(key);
  for (const start of starts) {
    const completions = edges.filter((edge) => edge.trigger?.kind === 'action-completion'
      && edge.trigger.startTransitionId === start.id);
    const owner = asyncContracts.get(asyncBindings.get(start.trigger.bindingId).asyncActionContractId);
    const classes = owner.rawOutcomes ? owner.rawOutcomes.map((item) => item.id)
      : [...new Set(completions.map((edge) => edge.trigger.outcomeId))];
    const completionClass = (edge) => owner.rawOutcomes ? rawId(owner, edge) : edge.trigger.outcomeId;
    for (const outcomeId of classes) {
      const reachable = new Set();
      const queue = [];
      for (const [key, links] of arcs) if (links.some((link) => completions.some(
        (edge) => edge.id === link.edgeId && completionClass(edge) === outcomeId,
      ))) { reachable.add(key); queue.push(key); }
      for (let p = 0; p < queue.length; p += 1) for (const previous of reverse.get(queue[p])) {
        if (!configs.get(previous).live.includes(start.id) || reachable.has(previous)) continue;
        reachable.add(previous); queue.push(previous);
      }
      for (const [key, config] of configs) if (config.live.includes(start.id)) {
        // A sampled external delivery must take its visible edge first. Its
        // post-delivery configuration determines which completion is possible.
        const relevant = config.delivery === null && completions.some((edge) => completionClass(edge) === outcomeId
          && applicable(config, start.id, edge));
        if (relevant && !reachable.has(key)) invalid('pending configuration lacks a satisfiable completion route', { startId: start.id, outcomeId });
      }
    }
  }
  return { stateDistances, configs, arcs, configurationCount: configs.size };
}

export function validateEventCase(value, context) {
  requireVerifiedExperienceContext(context, { caseValue: value });
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  const transitions = index(value.candidate.transitions, 'recovery transitions');
  const states = index(value.candidate.states, 'recovery states');
  for (const branch of value.candidate.recoveryBranches) {
    const start = transitions.get(branch.recoveryTransitionId);
    if (start.trigger?.kind !== 'action-start') {
      if (branch.completionPaths !== undefined) invalid('synchronous recovery forbids completion paths');
      continue;
    }
    list(branch.completionPaths, 'async recovery completion paths');
    if (start.fromStateId !== branch.sourceStateId
      || start.trigger.candidateActionId !== branch.recoveryActionCandidateId) {
      invalid('recovery entry changes its original owner');
    }
    const bound = value.candidate.asyncBindings.find((item) => item.id === start.trigger.bindingId);
    const owner = value.contract.asyncActions.find((item) => item.id === bound.asyncActionContractId);
    const covered = new Set();
    const required = value.contract.stateRequirements.find((item) => item.journeyId === start.journeyId);
    for (const path of branch.completionPaths) {
      shape(path, ['outcomeId', 'transitionIds', 'returnStateId'], ['authorityAssertionId']);
      ref(index(owner.outcomes, 'recovery outcomes'), path.outcomeId, 'recovery outcome');
      ids(path.transitionIds, 'recovery chain');
      if (path.transitionIds[0] !== start.id) invalid('recovery chain lacks its initiating start');
      let current = branch.sourceStateId;
      let completions = 0;
      const seenStates = new Set([current]);
      for (const [position, edgeId] of path.transitionIds.entries()) {
        const edge = ref(transitions, edgeId, 'recovery chain edge');
        if (edge.fromStateId !== current || edge.journeyId !== start.journeyId
          || (position > 0 && activationActionId(edge))
          || required.preserveOnFailure.some((key) => !edge.preserves.includes(key))) {
          invalid('recovery chain is noncontiguous, loses identity or hides another activation');
        }
        if (edge.trigger?.kind === 'action-completion') {
          if (edge.trigger.startTransitionId !== start.id || edge.trigger.outcomeId !== path.outcomeId) invalid('recovery completion lineage disagrees');
          completions += 1;
        }
        current = edge.toStateId;
        if (seenStates.has(current) && !(position === path.transitionIds.length - 1 && current === branch.sourceStateId)) {
          invalid('recovery chain contains an intermediate cycle');
        }
        seenStates.add(current);
      }
      if (completions !== 1 || current !== path.returnStateId) invalid('recovery lacks exactly one completion and eventual return');
      const recovery = required.recoveryRequirements.find((item) => item.sourceKind === states.get(branch.sourceStateId).kind);
      if (recovery && !recovery.allowedReturnKinds.includes(states.get(current).kind)) {
        invalid('recovery outcome violates its actual eventual return kind');
      }
      if (states.get(current).kind === 'success' && current !== branch.returnStateId) invalid('successful recovery return disagrees');
      if (path.authorityAssertionId !== undefined) {
        const assertion = ref(index(value.candidate.authorityAssertions, 'authority assertions'), path.authorityAssertionId, 'recovery authority');
        if (!path.transitionIds.includes(assertion.transitionId) || path.authorityAssertionId !== branch.authorityAssertionId) invalid('recovery authority is not its completion');
      }
      // Internal source capture/delivery closure is invisible but must be satisfiable.
      let configurations = new Set([...analysis.configs].filter(([, config]) => config.stateId === branch.sourceStateId).map(([key]) => key));
      for (const edgeId of path.transitionIds) {
        const queue = [...configurations];
        for (let p = 0; p < queue.length; p += 1) for (const arc of analysis.arcs.get(queue[p])) {
          if (arc.edgeId === null && !configurations.has(arc.target)) { configurations.add(arc.target); queue.push(arc.target); }
        }
        configurations = new Set([...configurations].flatMap((key) => analysis.arcs.get(key)
          .filter((arc) => arc.edgeId === edgeId).map((arc) => arc.target)));
      }
      if (!configurations.size) invalid('recovery chain has contradictory publication guards');
      covered.add(path.outcomeId);
    }
    if (!equalStringSets([...covered], owner.outcomes.map((item) => item.id))) invalid('recovery omits conditional completion outcomes');
    validateRecoveryRegion(value, analysis, branch, start, bound, owner, required, transitions);
  }
  return analysis;
}

function validateRecoveryRegion(value, analysis, branch, start, bound, owner, required, transitions) {
  const preserved = new Set([...required.preserveOnFailure, ...branch.preserves]);
  const returns = new Map();
  for (const path of branch.completionPaths) {
    const targets = returns.get(path.outcomeId) ?? new Set();
    targets.add(path.returnStateId); returns.set(path.outcomeId, targets);
  }
  const region = new Map();
  const queue = [];
  const terminal = new Set();
  const reverse = new Map();
  function add(key, outcomeId) {
    const id = `${key}\0${outcomeId ?? ''}`;
    if (!region.has(id)) {
      region.set(id, { key, outcomeId }); reverse.set(id, []); queue.push(id);
    }
    return id;
  }
  function preserve(edge) {
    if ([...preserved].some((key) => !edge.preserves.includes(key))) {
      invalid('recovery region loses preserved input', { startId: start.id, edgeId: edge.id });
    }
  }
  preserve(start);
  for (const links of analysis.arcs.values()) for (const arc of links) {
    if (arc.edgeId === start.id) add(arc.target, null);
  }
  for (let p = 0; p < queue.length; p += 1) {
    const id = queue[p];
    const { key, outcomeId } = region.get(id);
    const config = analysis.configs.get(key);
    if (outcomeId !== null && returns.get(outcomeId)?.has(config.stateId)) {
      terminal.add(id); continue;
    }
    // Disposal is an unresolved lineage end, not a successful recovery return.
    if (config.live.includes(start.id)
      && owner.publicationPolicies?.some((item) => config.ended.includes(item.channelId))) terminal.add(id);
    for (const arc of analysis.arcs.get(key)) {
      const edge = arc.edgeId === null ? undefined : transitions.get(arc.edgeId);
      let delivered = outcomeId;
      if (edge) {
        preserve(edge);
        if (activationActionId(edge)) {
          invalid('recovery region hides another activation', { startId: start.id, edgeId: edge.id });
        }
        const trigger = edge.trigger;
        if (trigger.kind === 'action-completion') {
          if (delivered !== null || trigger.startTransitionId !== start.id) {
            invalid('recovery region consumes another occurrence', { startId: start.id, edgeId: edge.id });
          }
          delivered = trigger.outcomeId;
        } else if (trigger.kind === 'external-event') {
          const observation = value.candidate.eventBindings.find((item) => item.id === trigger.bindingId);
          const producer = value.contract.externalEvents.find((item) => item.id === observation.eventContractId);
          if (!producer.sourceContractIds.some((id) => owner.sourceContractIds.includes(id))
            || bound.identityBindings.some((identity) => !observation.identityBindings.some((item) =>
              item.key === identity.key && item.valueRef === identity.valueRef))) {
            invalid('recovery region changes original owner identity', { startId: start.id, edgeId: edge.id });
          }
        }
      }
      const target = add(arc.target, delivered);
      reverse.get(target).push(id);
    }
  }
  const returning = new Set(terminal);
  const back = [...returning];
  for (let p = 0; p < back.length; p += 1) for (const previous of reverse.get(back[p])) {
    if (!returning.has(previous)) { returning.add(previous); back.push(previous); }
  }
  for (const [id, config] of region) if (!returning.has(id)) {
    invalid('recovery region lacks its declared eventual return', {
      startId: start.id, stateId: analysis.configs.get(config.key).stateId, outcomeId: config.outcomeId,
    });
  }
}

export function validateMappedReasoningGraph(graph, context, facts, contracts) {
  requireVerifiedExperienceContext(context);
  if (context.caseInput.format !== 'experience-case-json') fail('EDX_BINDING_INVALID', 'Case-bound Reasoning requires a canonical JSON Case');
  const value = context.caseInput.value;
  if (isEventAwareCase(value)) validateEventCase(value, context);
  shape(graph, ['kind', 'roots', 'states', 'edges'], [], 'Case-bound graph');
  if (graph.kind !== 'case-journey-graph') invalid('invalid Case-bound graph kind');
  list(graph.roots, 'Journey roots');
  const journeys = new Map(value.candidate.journeys.map((journey) => [journey.journeyId, journey]));
  const rootIds = [];
  for (const root of graph.roots) {
    shape(root, ['journeyId', 'entryStateId']);
    ref(journeys, root.journeyId, 'root Journey'); rootIds.push(root.entryStateId);
  }
  if (!equalStringSets(graph.roots.map((root) => root.journeyId), [...journeys.keys()])
    || new Set(rootIds).size !== rootIds.length
    || !equalStringSets(rootIds, graph.states.filter((state) => state.origin === 'starting').map((state) => state.id))) {
    invalid('roots must exactly cover all canonical Journeys and distinct starting nodes');
  }
  const canonical = index(value.candidate.transitions, 'canonical transitions');
  const mapping = new Map();
  const used = new Set();
  function mapState(reasoningId, canonicalId) {
    if (mapping.has(reasoningId) && mapping.get(reasoningId) !== canonicalId) invalid('global canonical state mapping conflicts');
    mapping.set(reasoningId, canonicalId);
  }
  graph.roots.forEach((root) => mapState(root.entryStateId, journeys.get(root.journeyId).startStateId));
  const edgeById = index(graph.edges, 'Reasoning edges');
  const mapped = graph.edges.map((edge) => {
    const original = ref(canonical, edge.caseTransitionId, 'Case transition');
    used.add(original.id);
    mapState(edge.fromStateId, original.fromStateId); mapState(edge.toStateId, original.toStateId);
    if (edge.trigger?.kind !== original.trigger?.kind) invalid('Reasoning/Case closed edge arms disagree');
    let trigger = original.trigger;
    if (trigger?.kind === 'action-completion') {
      const start = ref(edgeById, edge.trigger.startEdgeId, 'completion start edge');
      if (start.caseTransitionId !== trigger.startTransitionId
        || edge.trigger.occurrenceRef !== trigger.occurrenceRef || edge.trigger.outcomeId !== trigger.outcomeId) {
        invalid('Reasoning completion lineage disagrees');
      }
      trigger = { ...trigger, startTransitionId: start.id };
    } else if (trigger?.kind === 'external-event') {
      const bound = value.candidate.eventBindings.find((item) => item.id === trigger.bindingId);
      const eventFact = facts.find((item) => item.id === edge.trigger.eventFactId);
      if (edge.trigger.eventContractId !== bound.eventContractId
        || edge.trigger.outcomeId !== trigger.outcomeId
        || eventFact?.eventContractId !== bound.eventContractId) invalid('Reasoning external event identity disagrees');
    }
    return { ...original, id: edge.id, fromStateId: edge.fromStateId, toStateId: edge.toStateId, ...(trigger ? { trigger } : {}) };
  });
  if (!equalStringSets([...used], [...canonical.keys()])) invalid('Reasoning omits canonical transitions');
  if (!equalStringSets([...new Set(mapping.values())], value.candidate.states.map((state) => state.id))) invalid('Reasoning omits canonical states');
  const canonicalStates = index(value.candidate.states, 'canonical states');
  for (const state of graph.states) {
    const original = ref(canonicalStates, mapping.get(state.id), 'Reasoning state');
    if (!state.inScope || state.visibleMeaning !== original.visibleMeaning) invalid('Reasoning state hides/changes canonical meaning');
  }
  for (const basis of value.contract.eventSources ?? []) {
    const projected = contracts.find((item) => item.id === basis.id);
    if (!projected || ['authority', 'clause', 'statement'].some((key) => projected[key] !== basis[key])
      || ['path', 'lineStart', 'lineEnd', 'symbol'].some((key) => projected.source[key] !== basis.source[key])) {
      invalid('Reasoning event source contract projection disagrees');
    }
  }
  const analysis = analyzeEventGraph(value, { states: graph.states, edges: mapped, roots: graph.roots, canonicalStateIds: mapping });
  const eventContractSources = new Map(mapped.filter((edge) => edge.trigger?.kind === 'external-event')
    .map((edge) => {
      const bound = value.candidate.eventBindings.find((item) => item.id === edge.trigger.bindingId);
      const owner = value.contract.externalEvents.find((item) => item.id === bound.eventContractId);
      return [edge.id, owner.sourceContractIds];
    }));
  return bindCausalGraph(graph, { ...analysis, mapping, mappedEdges: mapped, eventContractSources }, context, { facts, contracts });
}
