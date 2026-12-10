import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { createFixtureBundle } from './test-fixture.mjs';
import { canonicalDigest } from './canonical.mjs';
import { loadGrammar, loadRuleCatalog } from './schema.mjs';
import { controlPlaneVersionDigest } from './source-version.mjs';
import { loadVerifiedExperienceContext } from './source-fence.mjs';
import { sha256Bytes } from './validator.mjs';
import { eventSourceRefs } from './event-model.mjs';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const sourcePath = 'docs/architecture/engineering/experience-design/data-model.md';
export const sourceLocation = { path: sourcePath, lineStart: 1, lineEnd: 3 };
export function eventSource() {
  return { ...sourceLocation, blobDigest: sha256Bytes(fs.readFileSync(path.join(repoRoot, sourcePath))) };
}
export function currentInputs() {
  const ruleCatalogPath = path.join(repoRoot, 'docs/architecture/engineering/experience-design/rules.json');
  const grammarPath = path.join(repoRoot, 'docs/client/common/ui-identity/grammar-bindings.json');
  return { ruleCatalogPath, grammarPath, ruleCatalog: loadRuleCatalog(ruleCatalogPath),
    grammar: loadGrammar(grammarPath), evaluatorVersionDigest: controlPlaneVersionDigest(), repoRoot };
}

export function eventCase(mutate = () => {}) {
  const source = eventSource();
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
    const start = candidate.transitions[0];
    delete start.candidateActionId;
    start.toStateId = 'state.pending';
    start.trigger = { kind: 'action-start', candidateActionId: 'candidate-action.connect', bindingId: 'binding.connect' };
    candidate.transitions.push({ ...start, id: 'transition.complete', fromStateId: 'state.pending',
      toStateId: 'state.success', trigger: { kind: 'action-completion', startTransitionId: start.id,
        occurrenceRef: 'execution.original', outcomeId: 'outcome.connected' } });
    candidate.journeys[0].steps.push({ id: 'step.complete', transitionId: 'transition.complete' });
    candidate.traces[0].stateIds.push('state.pending');
    candidate.traces[0].wireflowNodeIds.push('wireflow.pending');
    mutate(contract, candidate);
  } }).experienceCase;
}

export function sealEvidence(value) {
  const candidate = { ...value.candidate };
  delete candidate.evidence;
  for (const record of value.candidate.evidence) record.sourceDigest = canonicalDigest(candidate);
  return value;
}

export function bindEventCase(t, value) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'edx-event-regression-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const casePath = path.join(directory, 'case.json');
  fs.writeFileSync(casePath, JSON.stringify(value));
  const inputs = currentInputs();
  const context = loadVerifiedExperienceContext({ ...inputs, kind: 'case', casePath });
  return { ...inputs, context, casePath, directory };
}

export function policy(channelId = 'permission') {
  return { channelId, generationKey: 'generation', capturedEpochKey: 'captured',
    currentEpochKey: 'current', freshness: 'captured-epoch-equality', sourceRefs: [eventSource()] };
}
export function capture(currentEpochEffect = 'retain', channelId = 'permission') {
  return { channelId, capturedEpochRef: `${channelId}.capture`, currentEpochRef: `${channelId}.current`,
    currentEpochEffect, sourceRefs: [eventSource()] };
}
export function predicate(epochRelation = 'equal-current', currentEpochEffect = 'retain', channelId = 'permission') {
  return { kind: 'captured-epoch-equality', channelId, capturedEpochRef: `${channelId}.capture`,
    currentEpochRef: `${channelId}.current`, generationRelation: 'same-generation',
    epochRelation, currentEpochEffect, sourceRefs: [eventSource()] };
}

// A source-bound design-time model of the reviewed hook, not a runtime observation.
export function correctionCase() {
  const value = eventCase();
  const controlPath = 'apps/desktop/src/services/computerUseControl.ts';
  const source = { path: controlPath, blobDigest: sha256Bytes(fs.readFileSync(path.join(repoRoot, controlPath))),
    lineStart: 138, lineEnd: 282 };
  const at = (lineStart, lineEnd) => ({ ...source, lineStart, lineEnd });
  value.contract.eventSources[0].source = source;
  value.contract.eventSources[0].statement = 'Original hook capture, current diagnostics and matched status updates; design-time challenge only.';
  const policies = ['task', 'permission'].map((channelId) => ({ ...policy(channelId), sourceRefs: [source] }));
  const effects = (task, permission) => [{ channelId: 'task', effect: task }, { channelId: 'permission', effect: permission }];
  const raw = (id, meaning, range) => ({ id, meaning, sourceRefs: [range] });
  const advance = (channelId, range) => ({ channelId, currentEpochRef: `${channelId}.current`, sourceRefs: [range] });
  const condition = (channelId, relation, update = 'retain') => ({
    ...predicate(relation, update, channelId), sourceRefs: [source],
  });
  const settled = value.candidate.states[1];
  for (const [id, meaning] of [['state.error', 'Request settled; current read error, last facts retained'],
    ['state.retained', 'Request settled; newer facts retained']]) {
    const state = { ...settled, id, kind: 'restored', visibleMeaning: meaning };
    value.candidate.states.push(state);
    value.candidate.traces[0].stateIds.push(id);
    value.candidate.traces[0].wireflowNodeIds.push(`wireflow.${id}`);
    value.contract.productIntent.visibleStateIds.push(`product.${id}`);
    value.contract.stateRequirements[0].productStateIds.push(`product.${id}`);
    value.contract.acceptedTrace[0].productStateIds.push(`product.${id}`);
  }
  value.contract.stateRequirements[0].requiredKinds.push('restored');
  const action = value.contract.asyncActions[0];
  action.publicationPolicies = structuredClone(policies);
  action.rawOutcomes = [raw('raw.result', 'Permission request returned', at(267, 270)),
    raw('raw.error', 'Permission request threw', at(272, 276))];
  action.outcomes = [];
  const bound = value.candidate.asyncBindings[0];
  bound.publicationCaptures = [{ ...capture('advance'), sourceRefs: [at(254, 263)] }];
  bound.epochAdvances = [advance('task', at(254, 254))];
  const done = value.candidate.transitions[1];
  value.candidate.transitions.splice(1);
  for (const [id, rawOutcomeId, targetId, relation, publicationEffects, epochAdvances] of [
    ['outcome.connected', 'raw.result', 'state.success', 'equal-current', effects('publish-current', 'publish-current'),
      [advance('task', at(267, 270))]],
    ['outcome.error', 'raw.error', 'state.error', 'equal-current', effects('none', 'none'), undefined],
    ['outcome.retained.result', 'raw.result', 'state.retained', 'superseded', effects('retain-current', 'retain-current'), undefined],
    ['outcome.retained.error', 'raw.error', 'state.retained', 'superseded', effects('retain-current', 'retain-current'), undefined],
  ]) {
    const target = value.candidate.states.find((state) => state.id === targetId);
    action.outcomes.push({ id, rawOutcomeId, resultKind: target.kind, meaning: target.visibleMeaning,
      sourceRefs: [source], publicationEffects });
    value.candidate.transitions.push({ ...done, id: id === 'outcome.connected' ? done.id : `complete.${id}`,
      toStateId: targetId, trigger: { ...done.trigger, outcomeId: id,
        publicationConditions: [condition('permission', relation)], ...(epochAdvances ? { epochAdvances } : {}) } });
  }
  value.contract.externalEvents = [{
    id: 'read.status', journeyId: 'journey.connect', kind: 'publication',
    sourceContractIds: ['basis.connect'], producerOwner: 'owner.singleton-read', eventName: 'reconcile',
    identityKeys: ['request'], recurring: true, publicationPolicies: structuredClone(policies),
    rawOutcomes: [raw('raw.status', 'Status read returned', at(145, 157)),
      raw('raw.read-error', 'Status read threw', at(158, 161))], outcomes: [],
  }, {
    id: 'event.task-status', journeyId: 'journey.connect', kind: 'publication',
    sourceContractIds: ['basis.connect'], producerOwner: 'owner.matched-status', eventName: 'computer-use:status',
    identityKeys: ['request'], recurring: true, publicationPolicies: [structuredClone(policies[0])], outcomes: [],
  }];
  value.candidate.eventBindings = [{
    id: 'binding.read', eventContractId: 'read.status', identityBindings: structuredClone(bound.identityBindings),
    sourceRefs: [at(135, 165)], publicationCaptures: policies.map(({ channelId }) => ({
      ...capture('retain', channelId), sourceRefs: [at(141, 142)],
    })),
  }, {
    id: 'binding.task-status', eventContractId: 'event.task-status', identityBindings: [{
      key: 'request', valueRef: 'request.original', source: at(135, 172),
    }], sourceRefs: [at(167, 172)], epochAdvances: [advance('task', at(169, 171))],
  }];
  for (const state of value.candidate.states) {
    const add = (owner, id, rawOutcomeId, publicationEffects, publicationConditions) => {
      const outcome = { id, ...(rawOutcomeId ? { rawOutcomeId } : {}), resultKind: state.kind,
        meaning: state.visibleMeaning, sourceRefs: [source], publicationEffects };
      owner.outcomes.push(outcome);
      value.candidate.transitions.push({ id: `edge.${id}`, journeyId: state.journeyId,
        fromStateId: state.id, toStateId: state.id, preserves: [], authoritativeReadback: false,
        trigger: { kind: 'external-event', bindingId: owner.id === 'read.status' ? 'binding.read' : 'binding.task-status',
          outcomeId: id, ...(publicationConditions ? { publicationConditions } : {}) } });
    };
    for (const [task, permission] of [['equal-current', 'equal-current'], ['superseded', 'equal-current'],
      ['superseded', 'superseded']]) {
      if (permission === 'superseded' && ['state.entry', 'state.retained'].includes(state.id)) continue;
      add(value.contract.externalEvents[0], `read.${state.id}.${task}.${permission}`, 'raw.status',
        effects(task === 'equal-current' ? 'publish-current' : 'retain-current',
          permission === 'equal-current' ? 'publish-current' : 'retain-current'),
        [condition('task', task), condition('permission', permission, permission === 'equal-current' ? 'advance' : 'retain')]);
    }
    for (const task of ['equal-current', 'superseded']) {
      add(value.contract.externalEvents[0], `read.error.${state.id}.${task}`, 'raw.read-error',
        effects(task === 'equal-current' ? 'none' : 'retain-current', task === 'equal-current' ? 'none' : 'retain-current'),
        [condition('task', task)]);
    }
    add(value.contract.externalEvents[1], `task.${state.id}`, undefined, [{ channelId: 'task', effect: 'publish-current' }]);
  }
  return sealEvidence(value);
}

export function appendSyncJourney(value) {
  const other = createFixtureBundle().experienceCase;
  function rename(item) {
    if (Array.isArray(item)) return item.map(rename);
    if (item && typeof item === 'object') return Object.fromEntries(
      Object.entries(item).map(([key, child]) => [key, rename(child)]),
    );
    return typeof item === 'string' && /^[a-zA-Z0-9._:-]+$/.test(item) && item.includes('.')
      ? `second.${item}` : item;
  }
  const b = rename(other);
  for (const key of ['capabilityIds', 'journeyIds', 'visibleStateIds', 'acceptanceIds']) {
    value.contract.productIntent[key].push(...b.contract.productIntent[key]);
  }
  value.contract.semantics.concepts.push(...b.contract.semantics.concepts);
  value.contract.informationArchitecture.surfaces.push(...b.contract.informationArchitecture.surfaces);
  for (const key of ['actions', 'pathBudgets', 'stateRequirements', 'acceptedTrace', 'requiredEvidence']) {
    value.contract[key].push(...b.contract[key]);
  }
  for (const key of ['copyNodes', 'surfaces', 'actions', 'states', 'transitions', 'journeys', 'traces', 'evidence']) {
    value.candidate[key].push(...b.candidate[key]);
  }
  return sealEvidence(value);
}

export function reasoningGraph(value) {
  const starts = new Set(value.candidate.journeys.map((j) => j.startStateId));
  return { kind: 'case-journey-graph',
    roots: value.candidate.journeys.map((j) => ({ journeyId: j.journeyId, entryStateId: j.startStateId })),
    states: value.candidate.states.map((s, position) => ({ id: s.id, origin: starts.has(s.id) ? 'starting' : 'explicit',
      ...(starts.has(s.id) ? {} : { explicitOrder: position }), inScope: true,
      source: sourceLocation, visibleMeaning: s.visibleMeaning })),
    edges: value.candidate.transitions.map((edge) => {
      const trigger = edge.trigger;
      return { id: edge.id, fromStateId: edge.fromStateId, toStateId: edge.toStateId,
        caseTransitionId: edge.id, responseFactId: `response:${edge.id}`, sourceRefs: [sourceLocation],
        ...(!trigger ? { actionFactId: `action:${edge.id}` }
          : trigger.kind === 'action-start' ? { trigger: { kind: trigger.kind, actionFactId: `action:${edge.id}` } }
            : trigger.kind === 'action-completion' ? { trigger: { kind: trigger.kind,
              startEdgeId: trigger.startTransitionId, occurrenceRef: trigger.occurrenceRef, outcomeId: trigger.outcomeId } }
              : { trigger: { kind: trigger.kind, eventFactId: `event:${edge.id}`,
                eventContractId: value.candidate.eventBindings.find((b) => b.id === trigger.bindingId).eventContractId,
                outcomeId: trigger.outcomeId } }) };
    }) };
}

export function bindEventReview(t, value = eventCase(), algorithm = 'sha256') {
  const inputs = bindEventCase(t, value);
  const graph = reasoningGraph(value);
  const contracts = value.contract.eventSources.map(({ source, ...basis }) => ({
    ...basis, source: { path: source.path, lineStart: source.lineStart, lineEnd: source.lineEnd,
      ...(source.symbol ? { symbol: source.symbol } : {}) }, caseCoverage: 'explicit',
  }));
  const facts = graph.edges.flatMap((edge) => [
    ...(edge.actionFactId || edge.trigger?.actionFactId ? [{ id: edge.actionFactId ?? edge.trigger.actionFactId,
      stateId: edge.fromStateId, source: sourceLocation, statement: 'Synthetic activation fixture',
      visibleAction: 'Connect account' }] : []),
    ...(edge.trigger?.kind === 'external-event' ? [{ id: edge.trigger.eventFactId, stateId: edge.fromStateId,
      source: sourceLocation, statement: 'Synthetic external signal fixture', visibleEvent: 'Read delivered',
      eventContractId: edge.trigger.eventContractId }] : []),
    { id: edge.responseFactId, stateId: edge.toStateId, source: sourceLocation,
      statement: 'Synthetic visible response fixture', visibleResponse: value.candidate.states.find((s) => s.id === edge.toStateId).visibleMeaning },
  ]);
  const sourceHead = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).stdout.trim();
  const sourceBlobs = [...new Set([sourcePath, ...eventSourceRefs(value).map((item) => item.path)])].sort()
    .map((relative) => {
      const bytes = fs.readFileSync(path.join(repoRoot, relative));
      return { path: relative, digest: algorithm === 'sha256' ? sha256Bytes(bytes).slice(7)
        : createHash('sha1').update(Buffer.from(`blob ${bytes.length}\0`)).update(bytes).digest('hex') };
    });
  const binding = { packageId: 'EDX-EVENT-UNIT', caseDigest: sha256Bytes(fs.readFileSync(inputs.casePath)),
    sourceHead, sourceBlobAlgorithm: algorithm, sourceBlobs };
  const packagePaths = { runEnvelopePath: 'envelope.json', casePath: 'case.json', manifestPath: 'manifest.json', rubricPath: 'rubric.md' };
  function write(relative, content) {
    const bytes = typeof content === 'string' ? content : JSON.stringify(content);
    fs.writeFileSync(path.join(inputs.directory, relative), bytes);
    return sha256Bytes(Buffer.from(bytes));
  }
  binding.rubricDigest = write(packagePaths.rubricPath, 'Synthetic independent-review fixture, not observed product evidence.');
  const candidate = { ...value.candidate }; delete candidate.evidence;
  const canonicalDigests = { case: canonicalDigest(value), contract: canonicalDigest(value.contract),
    candidate: canonicalDigest(candidate) };
  binding.manifestDigest = write(packagePaths.manifestPath, {
    kind: 'peers-touch-experience-review-manifest', schemaVersion: 1, packageId: binding.packageId,
    sourceHead, sourceBlobAlgorithm: algorithm, cases: [{ id: value.id, path: 'case.json',
      format: 'experience-case-json', digest: binding.caseDigest, sourceBlobs, canonicalDigests }],
  });
  binding.runEnvelopeDigest = write(packagePaths.runEnvelopePath, {
    kind: 'peers-touch-experience-review-envelope', schemaVersion: 1, packageId: binding.packageId, sourceHead,
    manifest: { path: packagePaths.manifestPath, digest: binding.manifestDigest },
    rubric: { path: packagePaths.rubricPath, digest: binding.rubricDigest },
    cases: [{ id: value.id, path: 'case.json', digest: binding.caseDigest }],
  });
  const result = { kind: 'peers-touch-experience-review-result', schemaVersion: 1,
    authorId: 'agent.event-fixture', verdict: 'NO_BLOCKING_FINDING', evaluationBinding: binding,
    contracts, facts, inferences: [], journeyStateGraph: graph, trustBoundaryChecks: [], recoveryPaths: [],
    candidateLedger: [], primaryFinding: null, secondaryFindings: [], minorObservations: [],
    statesChecked: graph.states.map((s) => s.id), exitAndRetryPaths: [], unproven: [] };
  const sourceInputs = { ...currentInputs(), ...packagePaths, packageRoot: inputs.directory };
  const context = loadVerifiedExperienceContext({ ...sourceInputs, kind: 'review', parsedResult: result });
  const resultPath = path.join(inputs.directory, 'review-result.json');
  fs.writeFileSync(resultPath, JSON.stringify(result));
  return { ...inputs, result, context, sourceInputs, resultPath };
}
