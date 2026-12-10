import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { canonicalDigest } from './canonical.mjs';
import { createFixtureBundle } from './test-fixture.mjs';
import { loadGrammar, loadRuleCatalog, loadExperienceCase, validateExperienceCaseValue } from './schema.mjs';
import { controlPlaneVersionDigest } from './source-version.mjs';
import { loadVerifiedExperienceContext } from './source-fence.mjs';
import { evaluateExperienceCase } from './evaluator.mjs';
import { analyzeEventGraph, validateMappedReasoningGraph } from './event-model.mjs';
import { orderJourneyStates } from './ranking.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sourcePath = 'docs/architecture/engineering/experience-design/data-model.md';
const bytes = fs.readFileSync(path.join(root, sourcePath));
const source = { path: sourcePath, blobDigest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  lineStart: 1, lineEnd: 3 };
const location = { path: sourcePath, lineStart: 1, lineEnd: 3 };
const rulesPath = path.join(root, 'docs/architecture/engineering/experience-design/rules.json');
const grammarPath = path.join(root, 'docs/client/common/ui-identity/grammar-bindings.json');
const inputs = { ruleCatalog: loadRuleCatalog(rulesPath), grammar: loadGrammar(grammarPath),
  evaluatorVersionDigest: controlPlaneVersionDigest(), repoRoot: root };

function fixture() {
  return createFixtureBundle({ mutate({ contract, candidate }) {
    contract.actions[0].mutation = 'external-reversible';
    contract.pathBudgets[0].max.commitments = 1;
    contract.productIntent.visibleStateIds.push('product-state.pending');
    contract.stateRequirements[0].productStateIds.push('product-state.pending');
    contract.stateRequirements[0].requiredKinds.push('pending');
    const trace = contract.acceptedTrace[0];
    trace.productStateIds.push('product-state.pending');
    trace.orderedStateKinds = ['entry', 'pending', 'success'];
    trace.triggerTrace = [{ kind: 'action-start', asyncActionContractId: 'async.connect' },
      { kind: 'action-completion', startStepIndex: 0, outcomeId: 'outcome.connected' }];
    contract.eventSources = [{ id: 'basis.connect', authority: 'accepted-client', source,
      clause: 'unit-fixture', statement: 'Synthetic source-identity fixture, not observed product evidence.' }];
    contract.asyncActions = [{ id: 'async.connect', journeyId: 'journey.connect',
      actionContractId: 'action.connect', sourceContractIds: ['basis.connect'], completionOwner: 'owner.callback',
      identityKeys: ['request'], occurrenceKey: 'execution', pendingProductStateId: 'product-state.pending',
      outcomes: [{ id: 'outcome.connected', resultKind: 'success', meaning: candidate.states[1].visibleMeaning,
        sourceRefs: [source], publicationEffects: [] }] }];
    candidate.asyncBindings = [{ id: 'binding.connect', asyncActionContractId: 'async.connect',
      identityBindings: [{ key: 'request', valueRef: 'request.original', source }], occurrenceRef: 'execution.original',
      occurrenceSource: source, pendingStateIds: ['state.pending'], sourceRefs: [source] }];
    candidate.states.push({ id: 'state.pending', journeyId: 'journey.connect', surfaceId: 'surface.connect',
      kind: 'pending', visibleMeaning: 'Connecting' });
    const original = candidate.transitions[0];
    delete original.candidateActionId;
    original.toStateId = 'state.pending';
    original.trigger = { kind: 'action-start', candidateActionId: 'candidate-action.connect', bindingId: 'binding.connect' };
    candidate.transitions.push({ ...original, id: 'transition.complete', fromStateId: 'state.pending',
      toStateId: 'state.success', trigger: { kind: 'action-completion', startTransitionId: original.id,
        occurrenceRef: 'execution.original', outcomeId: 'outcome.connected' } });
    candidate.journeys[0].steps.push({ id: 'step.complete', transitionId: 'transition.complete' });
    candidate.traces[0].stateIds.push('state.pending');
    candidate.traces[0].wireflowNodeIds.push('wireflow.pending');
  } }).experienceCase;
}

function bind(t, value) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'edx-event-unit-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const casePath = path.join(directory, 'case.json');
  fs.writeFileSync(casePath, JSON.stringify(value));
  const context = loadVerifiedExperienceContext({ kind: 'case', repoRoot: root, casePath,
    ruleCatalogPath: rulesPath, grammarPath, evaluatorVersionDigest: inputs.evaluatorVersionDigest });
  return { ...inputs, context, casePath };
}

function reject(operation, code = 'ED-CONTRACT-001', fragment) {
  assert.throws(operation, (error) => error.code === code
    && (!fragment || error.message.includes(fragment)));
}

test('EVT-C01: one activation retains pending and charges exactly one commitment', (t) => {
  const value = fixture(); const bound = bind(t, value);
  const loaded = loadExperienceCase(bound.casePath, bound);
  const result = evaluateExperienceCase(loaded, bound);
  assert.deepEqual(result.derivedPathCosts['journey.connect'], {
    commitments: 1, contextSwitches: 0, decisionLoad: 1, interruptions: 0, recoveryDebt: 0,
  });
  assert.equal(result.disposition, 'ready-for-independent-review');
  assert.deepEqual(value.contract.acceptedTrace[0].orderedStateKinds, ['entry', 'pending', 'success']);
});

test('LIVE-01/02: forged, serialized, missing and wrong-input contexts fail closed', (t) => {
  const value = fixture(); const bound = bind(t, value);
  const loaded = loadExperienceCase(bound.casePath, bound);
  for (const context of [undefined, { ...bound.context }, JSON.parse(JSON.stringify(bound.context))]) {
    reject(() => validateExperienceCaseValue(value, { ...inputs, context }), 'EDX_BINDING_INVALID');
    reject(() => evaluateExperienceCase(loaded, { ...inputs, context }), 'EDX_BINDING_INVALID');
  }
  const changed = structuredClone(value); changed.title += ' changed';
  reject(() => validateExperienceCaseValue(changed, bound), 'EDX_BINDING_INVALID');
  reject(() => evaluateExperienceCase(loaded, { ...bound, evaluatorVersionDigest: canonicalDigest('stale') }), 'EDX_BINDING_INVALID');
});

test('EVT-E02: trigger arm cannot carry a second activation', (t) => {
  const value = fixture(); bind(t, value);
  value.candidate.transitions[1].candidateActionId = 'candidate-action.connect';
  reject(() => validateExperienceCaseValue(value, inputs), 'ED-CONTRACT-001', 'field set');
});

test('EVT-C02: missing-start is rejected before a superseded predicate', () => {
  const value = fixture();
  assert.equal(analyzeEventGraph(value).stateDistances.get('state.success')[0], 1);
  const bypass = { ...value.candidate.transitions[0], id: 'bypass', candidateActionId: 'candidate-action.connect' };
  delete bypass.trigger;
  value.candidate.transitions.push(bypass);
  value.candidate.transitions[1].trigger.publicationConditions = [{ kind: 'captured-epoch-equality', epochRelation: 'superseded' }];
  reject(() => analyzeEventGraph(value), 'ED-CONTRACT-001', 'missing-start/replay');
});

test('EVT-C03/C06: alias start, replay and a live success are independently rejected', () => {
  const value = fixture(); analyzeEventGraph(value);
  const alias = structuredClone(value);
  alias.candidate.transitions.push({ ...alias.candidate.transitions[0], id: 'start.alias', fromStateId: 'state.pending' });
  reject(() => analyzeEventGraph(alias), 'ED-CONTRACT-001', 'second activation');
  const replay = structuredClone(value);
  replay.candidate.transitions.push({ ...replay.candidate.transitions[1], id: 'completion.replay', fromStateId: 'state.success' });
  reject(() => analyzeEventGraph(replay), 'ED-CONTRACT-001', 'missing-start/replay');
  const live = structuredClone(value);
  live.candidate.transitions.push({ ...live.candidate.transitions[0], id: 'shortcut', fromStateId: 'state.pending',
    toStateId: 'state.success', candidateActionId: 'candidate-action.connect' });
  delete live.candidate.transitions.at(-1).trigger;
  reject(() => analyzeEventGraph(live), 'ED-CONTRACT-001', 'success retains');
});

function mapped(value) {
  return { kind: 'case-journey-graph',
    roots: value.candidate.journeys.map((journey) => ({ journeyId: journey.journeyId, entryStateId: journey.startStateId })),
    states: value.candidate.states.map((state, position) => ({ id: state.id, origin: position === 0 ? 'starting' : 'explicit',
      ...(position ? { explicitOrder: position } : {}), inScope: true, source: location, visibleMeaning: state.visibleMeaning })),
    edges: value.candidate.transitions.map((edge) => ({ id: edge.id, fromStateId: edge.fromStateId,
      toStateId: edge.toStateId, caseTransitionId: edge.id, responseFactId: `response:${edge.id}`, sourceRefs: [location],
      ...(edge.trigger?.kind === 'action-start' ? { trigger: { kind: 'action-start', actionFactId: 'fact.start' } }
        : edge.trigger?.kind === 'action-completion' ? { trigger: { kind: 'action-completion',
          startEdgeId: edge.trigger.startTransitionId, occurrenceRef: edge.trigger.occurrenceRef, outcomeId: edge.trigger.outcomeId } }
          : { actionFactId: 'fact.start' }) })) };
}

test('LIVE-04/EVT-M01/M03: ranking needs causal provenance and roots/mapping are total', (t) => {
  const value = fixture(); const bound = bind(t, value); const graph = mapped(value);
  const contracts = value.contract.eventSources.map(({ source: basisSource, ...basis }) => ({
    ...basis, source: location, caseCoverage: 'explicit',
  }));
  reject(() => orderJourneyStates(graph), 'EDX_BINDING_INVALID');
  validateMappedReasoningGraph(graph, bound.context, [], contracts);
  assert.deepEqual(orderJourneyStates(graph), [
    { stateId: 'state.entry', distance: 0, ordinal: 0 },
    { stateId: 'state.pending', distance: 1, ordinal: 1 },
    { stateId: 'state.success', distance: 1, ordinal: 2 },
  ]);
  const missing = structuredClone(graph); missing.edges[1].caseTransitionId = 'not-a-transition';
  reject(() => validateMappedReasoningGraph(missing, bound.context, [], contracts));
  const omitted = structuredClone(graph); omitted.roots = [];
  reject(() => validateMappedReasoningGraph(omitted, bound.context, [], contracts));
  const conflict = structuredClone(graph); conflict.edges[1].fromStateId = 'state.entry';
  reject(() => validateMappedReasoningGraph(conflict, bound.context, [], contracts), 'ED-CONTRACT-001', 'mapping conflicts');
  graph.edges.reverse(); graph.states.reverse();
  reject(() => orderJourneyStates(graph), 'EDX_BINDING_INVALID');
  validateMappedReasoningGraph(graph, bound.context, [], contracts);
  assert.equal(orderJourneyStates(graph).at(-1).stateId, 'state.success');
});

test('EVT-P01: captured/current equality publishes without a fictional newer reply', (t) => {
  const value = fixture();
  const owner = value.contract.asyncActions[0];
  owner.publicationPolicies = [{ channelId: 'permission', generationKey: 'generation',
    capturedEpochKey: 'captured', currentEpochKey: 'current', freshness: 'captured-epoch-equality', sourceRefs: [source] }];
  owner.outcomes[0].publicationEffects = [{ channelId: 'permission', effect: 'publish-current' }];
  value.candidate.asyncBindings[0].publicationCaptures = [{ channelId: 'permission',
    capturedEpochRef: 'permission.capture', currentEpochRef: 'permission.current',
    currentEpochEffect: 'advance', sourceRefs: [source] }];
  value.candidate.transitions[1].trigger.publicationConditions = [{ channelId: 'permission', kind: 'captured-epoch-equality',
    capturedEpochRef: 'permission.capture', currentEpochRef: 'permission.current', generationRelation: 'same-generation',
    epochRelation: 'equal-current', currentEpochEffect: 'retain', sourceRefs: [source] }];
  const bound = bind(t, value);
  validateExperienceCaseValue(value, bound);
  const wrong = structuredClone(value); wrong.candidate.transitions[1].trigger.publicationConditions[0].epochRelation = 'superseded';
  reject(() => validateExperienceCaseValue(wrong, inputs), 'ED-CONTRACT-001', 'contradicts');
});

test('EVT-S01: source range, blob digest and evaluator expectations are checked against actual bytes', (t) => {
  const value = fixture(); const bound = bind(t, value);
  fs.writeFileSync(bound.casePath, JSON.stringify({ ...value, title: 'different bytes' }));
  reject(() => loadExperienceCase(bound.casePath, bound), 'EDX_BINDING_INVALID');
  const bad = fixture(); bad.contract.eventSources[0].source = { ...source, lineEnd: 100000 };
  reject(() => bind(t, bad), 'EDX_BINDING_INVALID');
});
