import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { canonicalDigest } from './canonical.mjs';
import * as canonicalApi from './canonical.mjs';
import * as sourceApi from './source-fence.mjs';
import * as eventApi from './event-model.mjs';
import { validateExperienceCaseValue, loadExperienceCase } from './schema.mjs';
import { evaluateExperienceCase } from './evaluator.mjs';
import { loadVerifiedExperienceContext, validateSourceFence } from './source-fence.mjs';
import { validateReviewResult, validateIndependentReviewDecision } from './validator.mjs';
import { validateMappedReasoningGraph } from './event-model.mjs';
import { orderJourneyStates, recomputeCandidateLedger } from './ranking.mjs';
import { validateReviewReceipt } from './review-receipt.mjs';
import { evaluatePrototypeAdmission } from './admission.mjs';
import { validateCurrentPeersBinding } from './comparative-review.mjs';
import { runCalibration } from './calibration.mjs';
import { validateHoldoutLedger } from './holdout.mjs';
import { runCli } from './experience-design.mjs';
import { eventCase, correctionCase, bindEventCase, bindEventReview, appendSyncJourney, repoRoot, currentInputs,
  eventSource, sealEvidence } from './event-test-fixture.mjs';

function bindingReject(operation) {
  assert.throws(operation, (error) => error.code === 'EDX_BINDING_INVALID');
}
function receipt(loadedCase, result) {
  return { kind: 'peers-touch-experience-review', schemaVersion: 1, caseId: loadedCase.case.id,
    caseDigest: loadedCase.digests.case, contractDigest: loadedCase.digests.contract,
    candidateDigest: loadedCase.digests.candidate, resultDigest: canonicalDigest(result),
    reviewerId: 'agent.independent-test', reviewedAt: '2026-12-09T16:00:00.000Z',
    decision: result.disposition === 'ready-for-independent-review' ? 'accepted' : result.disposition,
    findingIds: result.findings.map((f) => f.id), reviewerFindings: [] };
}
function decision(result) {
  return { resultDigest: canonicalDigest(result), reviewerId: 'agent.independent-test',
    decision: 'accepted', findingCandidateIds: [], reviewNotes: [] };
}
function reviewOptions(bound) {
  const input = bound.sourceInputs;
  return ['--repo-root', input.repoRoot, '--package-root', input.packageRoot,
    '--run-envelope', input.runEnvelopePath, '--case', input.casePath,
    '--manifest', input.manifestPath, '--rubric', input.rubricPath,
    '--rules', input.ruleCatalogPath, '--grammar', input.grammarPath];
}

test('I-03: caller registrars cannot mint a forged context or register invented causal distances', (t) => {
  const value = eventCase();
  const bound = bindEventCase(t, value);
  const forged = { ...bound.context, sourceHead: '0'.repeat(40), sourceIndex: [],
    caseInput: { ...bound.context.caseInput, value: structuredClone(value) } };
  forged.caseInput.value.contract.eventSources[0].source.blobDigest = `sha256:${'0'.repeat(64)}`;
  for (const api of [canonicalApi, sourceApi, eventApi]) {
    if (typeof api.mintVerifiedExperienceContext === 'function') {
      bindingReject(() => {
        const context = api.mintVerifiedExperienceContext(forged);
        validateExperienceCaseValue(forged.caseInput.value, { ...bound, context });
      });
    }
    const graph = { kind: 'case-journey-graph', roots: [], states: [
      { id: 'invented', origin: 'starting', inScope: true },
    ], edges: [] };
    if (typeof api.bindCausalGraph === 'function') {
      bindingReject(() => {
        api.bindCausalGraph(graph, { stateDistances: new Map([['invented', [0, 0]]]) });
        orderJourneyStates(graph);
      });
    }
    assert.equal(api.mintVerifiedExperienceContext, undefined);
    assert.equal(api.bindCausalGraph, undefined);
    bindingReject(() => orderJourneyStates(graph));
  }
  bindingReject(() => validateExperienceCaseValue(forged.caseInput.value, { ...bound, context: forged }));
  bindingReject(() => canonicalApi.requireVerifiedExperienceContext(forged));
  bindingReject(() => sourceApi.requireSourceContextIdentity(forged));
  bindingReject(() => eventApi.requireValidatedCausalGraph({
    kind: 'case-journey-graph', roots: [], states: [], edges: [], analysis: {},
  }));
});

test('I-03: valid context cannot register an unmapped graph or a copied proof', (t) => {
  const bound = bindEventReview(t);
  const graph = bound.result.journeyStateGraph;
  const proof = validateMappedReasoningGraph(graph, bound.context, bound.result.facts, bound.result.contracts);
  assert.equal(orderJourneyStates(graph).length, graph.states.length);
  const invented = { kind: 'case-journey-graph', roots: [], states: [], edges: [], analysis: proof };
  assert.throws(() => validateMappedReasoningGraph(invented, bound.context, bound.result.facts, bound.result.contracts),
    (error) => error.code === 'ED-CONTRACT-001');
  bindingReject(() => orderJourneyStates(invented));
  bindingReject(() => canonicalApi.requireCausalGraph(structuredClone(graph)));
  bindingReject(() => recomputeCandidateLedger({ graph: structuredClone(graph), ...bound.result,
    journeyStateGraph: undefined, candidates: [] }));
  bound.context.ruleCatalog.rules.delete(bound.context.ruleCatalog.rules.keys().next().value);
  bindingReject(() => orderJourneyStates(graph));
});

test('LIVE-01/02/17: live loader and nested evaluator require exact opaque Case/catalog context', (t) => {
  const value = eventCase(); const bound = bindEventCase(t, value);
  const loaded = loadExperienceCase(bound.casePath, bound);
  assert.equal(evaluateExperienceCase(loaded, bound).disposition, 'ready-for-independent-review');
  for (const context of [undefined, {}, { ...bound.context }, JSON.parse(JSON.stringify(bound.context))]) {
    bindingReject(() => loadExperienceCase(bound.casePath, { ...bound, context }));
    bindingReject(() => validateExperienceCaseValue(value, { ...bound, context }));
    bindingReject(() => evaluateExperienceCase(loaded, { ...bound, context }));
  }
  const wrong = structuredClone(value); wrong.title += ' different';
  bindingReject(() => validateExperienceCaseValue(wrong, bound));
  const alteredCatalog = { ...bound.ruleCatalog, rules: new Map(bound.ruleCatalog.rules) };
  alteredCatalog.rules.delete(alteredCatalog.rules.keys().next().value);
  bindingReject(() => evaluateExperienceCase(loaded, { ...bound, ruleCatalog: alteredCatalog }));
  // Object.freeze alone cannot protect Map entries.
  bound.context.ruleCatalog.rules.delete(bound.context.ruleCatalog.rules.keys().next().value);
  bindingReject(() => evaluateExperienceCase(loaded, bound));
});

test('LIVE-03/04/05: whole source-bound review, direct ranking and independent decision share context', (t) => {
  const bound = bindEventReview(t);
  assert.equal(validateReviewResult(bound.result, bound).ok, true);
  assert.equal(validateIndependentReviewDecision(bound.result, decision(bound.result), bound).ok, true);
  assert.equal(orderJourneyStates(bound.result.journeyStateGraph).length, 3);
  for (const context of [undefined, {}, { ...bound.context }, JSON.parse(JSON.stringify(bound.context))]) {
    bindingReject(() => validateReviewResult(bound.result, { context }));
    bindingReject(() => validateIndependentReviewDecision(bound.result, decision(bound.result), { context }));
  }
  const changed = structuredClone(bound.result); changed.authorId = 'agent.other';
  bindingReject(() => validateReviewResult(changed, bound));
  const raw = structuredClone(bound.result.journeyStateGraph);
  bindingReject(() => orderJourneyStates(raw));
  bindingReject(() => recomputeCandidateLedger({ graph: raw, ...bound.result, candidates: [] }));
  const proof = validateMappedReasoningGraph(bound.result.journeyStateGraph, bound.context, bound.result.facts, bound.result.contracts);
  proof.stateDistances.set('state.success', [0, 0]);
  bindingReject(() => orderJourneyStates(bound.result.journeyStateGraph));
});

test('EVT-M01/M02/M03/M04: exact roots, synchronous map and endpoint lineage are global', (t) => {
  const value = appendSyncJourney(eventCase());
  const bound = bindEventReview(t, value);
  assert.equal(validateReviewResult(bound.result, bound).reachableStateCount, 5);
  const baseline = bound.result.journeyStateGraph;
  assert.equal(baseline.roots.length, 2);
  for (const [mutate, fragment] of [
    [(g) => { g.roots.pop(); }, 'roots'],
    [(g) => { g.roots[1] = { ...g.roots[0] }; }, 'roots'],
    [(g) => { g.states.find((s) => s.id === 'second.state.entry').inScope = false; }, 'hides'],
    [(g) => { g.edges.find((e) => e.id === 'second.transition.connect').caseTransitionId = 'transition.connect'; }, 'conflicts'],
    [(g) => { g.edges[1].fromStateId = 'second.state.entry'; }, 'conflicts'],
    [(g) => { g.edges.pop(); }, 'omits'],
  ]) {
    const graph = structuredClone(baseline); mutate(graph);
    assert.throws(() => validateMappedReasoningGraph(graph, bound.context, bound.result.facts, bound.result.contracts),
      (error) => error.code === 'ED-CONTRACT-001' && error.message.includes(fragment));
  }
  const order = orderJourneyStates(baseline);
  baseline.roots.reverse(); baseline.states.reverse(); baseline.edges.reverse();
  validateMappedReasoningGraph(baseline, bound.context, bound.result.facts, bound.result.contracts);
  assert.deepEqual(orderJourneyStates(baseline), order);
});

test('EVT-O01/O03: own-root passive distances and event eligibility retain the original primary tuple', (t) => {
  const value = appendSyncJourney(eventCase());
  const second = value.candidate.transitions.at(-1); delete second.candidateActionId;
  second.trigger = { kind: 'external-event', bindingId: 'binding.second.read', outcomeId: 'outcome.second.current' };
  value.contract.externalEvents = [{ id: 'event.second.read', journeyId: second.journeyId,
    kind: 'entry', sourceContractIds: ['basis.connect'], producerOwner: 'owner.entry', eventName: 'read-entry',
    identityKeys: ['request'], recurring: true, outcomes: [{ id: 'outcome.second.current', resultKind: 'success',
      meaning: value.candidate.states.find((s) => s.id === second.toStateId).visibleMeaning,
      sourceRefs: [eventSource()], publicationEffects: [] }] }];
  value.candidate.eventBindings = [{ id: 'binding.second.read', eventContractId: 'event.second.read',
    identityBindings: [{ key: 'request', valueRef: 'request.second', source: eventSource() }], sourceRefs: [eventSource()] }];
  const trace = value.contract.acceptedTrace[1]; trace.requiredActionIds = [];
  trace.triggerTrace = [{ kind: 'external-event', eventContractId: 'event.second.read', outcomeId: 'outcome.second.current' }];
  sealEvidence(value);
  const bound = bindEventReview(t, value);
  assert.equal(validateReviewResult(bound.result, bound).ok, true);
  const graph = bound.result.journeyStateGraph;
  const names = new Map([['state.entry', 'r.a'], ['state.pending', 'a.pending'], ['state.success', 'a.done'],
    ['second.state.entry', 'r.b'], ['second.state.success', 'b.current']]);
  for (const state of graph.states) {
    state.id = names.get(state.id);
    if (state.origin === 'starting') state.source = { ...state.source, path: state.id === 'r.a' ? 'z-source' : 'a-source' };
  }
  graph.roots.forEach((r) => { r.entryStateId = names.get(r.entryStateId); });
  graph.edges.forEach((e) => { e.fromStateId = names.get(e.fromStateId); e.toStateId = names.get(e.toStateId); });
  const facts = bound.result.facts.map((f) => ({ ...f, stateId: names.get(f.stateId) }));
  const proof = validateMappedReasoningGraph(graph, bound.context, facts, bound.result.contracts);
  assert.deepEqual([...proof.stateDistances].sort(), [
    ['a.done', [1, 2]], ['a.pending', [1, 1]], ['b.current', [0, 1]], ['r.a', [0, 0]], ['r.b', [0, 0]],
  ]);
  const expected = ['r.b', 'r.a', 'b.current', 'a.pending', 'a.done'];
  assert.deepEqual(orderJourneyStates(graph).map((s) => s.stateId), expected);
  graph.roots.reverse(); graph.states.reverse(); graph.edges.reverse();
  validateMappedReasoningGraph(graph, bound.context, facts, bound.result.contracts);
  assert.deepEqual(orderJourneyStates(graph).map((s) => s.stateId), expected);
  const candidates = [
    { id: 'finding.e', stateId: 'b.current', factIds: ['event:second.transition.connect', 'response:second.transition.connect'],
      contractIds: ['basis.connect'], inferenceIds: [], severity: 'major', impact: 'outcome-blocked', confidence: 'high' },
    { id: 'finding.d', stateId: 'a.done', factIds: ['action:transition.connect', 'response:transition.complete'],
      contractIds: ['basis.connect'], inferenceIds: [], severity: 'blocking', impact: 'outcome-blocked', confidence: 'high' },
  ];
  const inputs = { graph, facts, contracts: bound.result.contracts, inferences: [], candidates };
  const ledger = recomputeCandidateLedger(inputs);
  assert.ok(ledger.every((entry) => entry.eligible));
  assert.ok(ledger[0].priorityTuple[2] < ledger[1].priorityTuple[2]);
  for (const factIds of [['response:second.transition.connect'], ['event:second.transition.connect']]) {
    assert.equal(recomputeCandidateLedger({ ...inputs, candidates: [{ ...candidates[0], factIds }] })[0].eligible, false);
  }
  bindingReject(() => recomputeCandidateLedger({ ...inputs, facts: facts.slice(1) }));
});

test('LIVE-06: receipt rejects missing/forged context and stale current result', (t) => {
  const value = eventCase(); const bound = bindEventCase(t, value);
  const loadedCase = loadExperienceCase(bound.casePath, bound);
  const result = evaluateExperienceCase(loadedCase, bound);
  const review = receipt(loadedCase, result);
  assert.equal(validateReviewReceipt(review, { loadedCase, result, context: bound.context }).valid, true);
  for (const context of [undefined, {}, { ...bound.context }]) {
    bindingReject(() => validateReviewReceipt(review, { loadedCase, result, context }));
  }
  const stale = { ...result, evaluatorVersionDigest: canonicalDigest('old') };
  bindingReject(() => validateReviewReceipt(review, { loadedCase, result: stale, context: bound.context }));
});

test('LIVE-07/10: SourceFence checks real sha256/git blobs and links before semantic review', (t) => {
  for (const algorithm of ['sha256', 'git-sha1']) {
    const bound = bindEventReview(t, eventCase(), algorithm);
    assert.equal(validateSourceFence(bound.result, bound.sourceInputs).ok, true);
    assert.equal(runCli(['review-verify', bound.resultPath, ...reviewOptions(bound)]).ok, true);
    bindingReject(() => validateSourceFence(bound.result, {}));
    const changed = structuredClone(bound.result);
    changed.evaluationBinding.sourceBlobs[0].digest = 'f'.repeat(algorithm === 'sha256' ? 64 : 40);
    bindingReject(() => loadVerifiedExperienceContext({ ...bound.sourceInputs, kind: 'review', parsedResult: changed }));
    const unrelated = { ...bound.sourceInputs, casePath: 'rubric.md' };
    bindingReject(() => validateSourceFence(bound.result, unrelated));
  }
});

test('LIVE-08/09: every event CLI path accepts explicit sources and rejects ambient-root fallback', (t) => {
  const bound = bindEventCase(t, eventCase());
  for (const command of ['validate', 'evaluate']) {
    bindingReject(() => runCli([command, bound.casePath]));
    const result = runCli([command, bound.casePath, '--repo-root', repoRoot]);
    assert.ok(result.ok === true || result.disposition === 'ready-for-independent-review');
  }
  const loaded = loadExperienceCase(bound.casePath, bound);
  const evaluated = evaluateExperienceCase(loaded, bound);
  const evaluatedPath = path.join(bound.directory, 'evaluated.json'); fs.writeFileSync(evaluatedPath, JSON.stringify(evaluated));
  const receiptPath = path.join(bound.directory, 'receipt.json'); fs.writeFileSync(receiptPath, JSON.stringify(receipt(loaded, evaluated)));
  bindingReject(() => runCli(['validate-review', bound.casePath, evaluatedPath, receiptPath]));
  assert.equal(runCli(['validate-review', bound.casePath, evaluatedPath, receiptPath, '--repo-root', repoRoot]).ok, true);
  const review = bindEventReview(t);
  bindingReject(() => runCli(['review-validate', review.resultPath]));
  assert.equal(runCli(['review-validate', review.resultPath, ...reviewOptions(review)]).ok, true);
});

test('LIVE-11/EVT-S03/A01: admission reloads bytes; causal model cannot remove original requiredFor', (t) => {
  const bound = bindEventReview(t);
  const review = decision(bound.result);
  assert.equal(evaluatePrototypeAdmission(bound.result, review, bound.sourceInputs).admitted, true);
  const decisionPath = path.join(bound.directory, 'decision.json'); fs.writeFileSync(decisionPath, JSON.stringify(review));
  assert.equal(runCli(['review-admission', bound.resultPath, decisionPath, ...reviewOptions(bound)]).admitted, true);
  fs.appendFileSync(bound.casePath, ' ');
  bindingReject(() => evaluatePrototypeAdmission(bound.result, review, { ...bound.sourceInputs, context: bound.context }));
  fs.writeFileSync(bound.casePath, JSON.stringify(bound.context.caseInput.value));
  const blocked = structuredClone(bound.result);
  blocked.unproven.push({ id: 'unproven.runtime', contractIds: ['basis.connect'], requirement: 'Exact observed authority',
    reason: 'No runtime observation in this synthetic unit test', requiredEvidenceLevel: 'L3_DYNAMIC',
    requiredFor: ['review', 'high-fidelity', 'production'] });
  fs.writeFileSync(bound.resultPath, JSON.stringify(blocked));
  const blockedContext = loadVerifiedExperienceContext({ ...bound.sourceInputs, kind: 'review', parsedResult: blocked });
  assert.equal(validateReviewResult(blocked, { context: blockedContext }).unprovenCount, 1);
  assert.throws(() => evaluatePrototypeAdmission(blocked, decision(blocked), bound.sourceInputs),
    (error) => error.code === 'EDX_RESULT_INVALID');
  assert.deepEqual(blocked.unproven[0].requiredFor, ['review', 'high-fidelity', 'production']);
  const changedRules = structuredClone(bound.ruleCatalog.value);
  changedRules.rules[0].condition += ' Changed source.';
  const changedRulesPath = path.join(bound.directory, 'changed-rules.json');
  fs.writeFileSync(changedRulesPath, JSON.stringify(changedRules));
  bindingReject(() => evaluatePrototypeAdmission(bound.result, review, {
    ...bound.sourceInputs, ruleCatalogPath: changedRulesPath,
  }));
});

test('LIVE-12/13: original calibration threads context for generated event/error fixtures', (t) => {
  const bound = bindEventCase(t, eventCase());
  const fixturesRoot = path.join(bound.directory, 'fixtures');
  fs.cpSync(path.join(repoRoot, 'tooling/scripts/experience-design/fixtures'), fixturesRoot, { recursive: true });
  const manifestPath = path.join(fixturesRoot, 'calibration-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const value = eventCase(); value.id = 'fixture.event.public-challenge';
  const invalid = structuredClone(value); invalid.candidate.transitions[1].candidateActionId = 'candidate-action.connect';
  fs.writeFileSync(path.join(fixturesRoot, 'positive/event-unit.json'), JSON.stringify(value));
  fs.writeFileSync(path.join(fixturesRoot, 'negative/event-invalid-unit.json'), JSON.stringify(invalid));
  manifest.cases.push({ path: 'positive/event-unit.json', class: 'positive', mode: 'evaluation' },
    { path: 'negative/event-invalid-unit.json', class: 'negative', mode: 'validation-error', expectedErrorCode: 'ED-CONTRACT-001' });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const result = runCalibration({ ...bound, fixturesRoot });
  assert.equal(result.results.find((r) => r.path === 'positive/event-unit.json').disposition, 'ready-for-independent-review');
  assert.equal(result.results.find((r) => r.path === 'negative/event-invalid-unit.json').errorCode, 'ED-CONTRACT-001');
  assert.throws(() => runCalibration({ ...bound, repoRoot: undefined, fixturesRoot }),
    (error) => error.code === 'EDX_BINDING_INVALID');
});

test('LIVE-14/EVT-H01: sealed synthetic historical event chain survives separate current-source failure', (t) => {
  const value = eventCase(); value.calibration = 'blind'; delete value.expected; delete value.authorship.expectationAuthorId;
  const bound = bindEventCase(t, value);
  const loaded = loadExperienceCase(bound.casePath, bound); const result = evaluateExperienceCase(loaded, bound);
  const fixturesRoot = path.join(bound.directory, 'sealed');
  function addressed(directory, item) {
    const digest = canonicalDigest(item); const dir = path.join(fixturesRoot, directory);
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${digest.slice(7)}.json`), JSON.stringify(item));
    return digest;
  }
  const record = { kind: 'peers-touch-experience-holdout-record', schemaVersion: 1, holdoutId: value.id,
    caseDigest: addressed('holdout', value), firstResultDigest: addressed('holdout-results', result),
    reviewReceiptDigest: addressed('reviews', receipt(loaded, result)),
    evaluatorSnapshotDigest: addressed('evaluator-snapshots', { kind: 'peers-touch-experience-evaluator-snapshot',
      schemaVersion: 1, sourceDigest: bound.evaluatorVersionDigest, rules: bound.ruleCatalog.value, grammar: bound.grammar.value }) };
  addressed('holdout-ledger', record);
  assert.equal(validateHoldoutLedger({ ...bound, fixturesRoot }).records[0].currentEvaluationStatus, 'evaluated');
  const failed = validateHoldoutLedger({ ...bound, fixturesRoot, repoRoot: path.join(bound.directory, 'absent') });
  assert.equal(failed.records[0].currentEvaluationStatus, 'unproven');
  assert.equal(failed.records[0].currentEvaluationError.code, 'EDX_BINDING_INVALID');
  assert.equal(failed.records[0].firstResultDigest, record.firstResultDigest);
  assert.equal(failed.records[0].reviewReceiptDigest, record.reviewReceiptDigest);
});

test('LIVE-15: comparative current Peers binding reuses current owner and same-context receipt', (t) => {
  const bound = bindEventCase(t, eventCase());
  const loaded = loadExperienceCase(bound.casePath, bound); const result = evaluateExperienceCase(loaded, bound);
  const review = receipt(loaded, result);
  fs.writeFileSync(path.join(bound.directory, 'evaluation.json'), JSON.stringify(result));
  fs.writeFileSync(path.join(bound.directory, 'receipt.json'), JSON.stringify(review));
  const identity = { peersBinding: { legAlias: 'A',
    experienceCase: { path: 'case.json', digest: canonicalDigest(loaded.case) },
    evaluationResult: { path: 'evaluation.json', digest: canonicalDigest(result) },
    reviewReceipt: { path: 'receipt.json', digest: canonicalDigest(review) } } };
  const inputs = { ...currentInputs(), packageRoot: bound.directory };
  assert.equal(validateCurrentPeersBinding(identity, inputs).legAlias, 'A');
  bindingReject(() => validateCurrentPeersBinding(identity, { ...inputs, repoRoot: undefined }));
  fs.appendFileSync(bound.casePath, ' ');
  // Addressed comparative JSON uses canonical identities, then current IO still binds original bytes.
  assert.equal(validateCurrentPeersBinding(identity, inputs).legAlias, 'A');
  const wrong = structuredClone(result); wrong.evaluatorVersionDigest = canonicalDigest('stale');
  fs.writeFileSync(path.join(bound.directory, 'evaluation.json'), JSON.stringify(wrong));
  identity.peersBinding.evaluationResult.digest = canonicalDigest(wrong);
  assert.throws(() => validateCurrentPeersBinding(identity, inputs), (error) => error.code === 'EDX_COMPARE_PAIR_STALE');
});

test('CORR-LIVE-01..11/17: plural/raw/immediate model crosses original Case, Reasoning, ranking, CLI, receipt and admission boundaries', (t) => {
  const value = correctionCase();
  const bound = bindEventCase(t, value);
  const loaded = loadExperienceCase(bound.casePath, bound);
  const result = evaluateExperienceCase(loaded, bound);
  assert.equal(result.disposition, 'ready-for-independent-review');
  const reviewReceipt = receipt(loaded, result);
  assert.equal(validateReviewReceipt(reviewReceipt, { loadedCase: loaded, result, context: bound.context }).valid, true);
  for (const command of ['validate', 'evaluate']) {
    bindingReject(() => runCli([command, bound.casePath]));
    const output = runCli([command, bound.casePath, '--repo-root', repoRoot]);
    assert.ok(output.ok === true || output.disposition === 'ready-for-independent-review');
  }
  const resultPath = path.join(bound.directory, 'evaluation.json');
  const receiptPath = path.join(bound.directory, 'receipt.json');
  fs.writeFileSync(resultPath, JSON.stringify(result));
  fs.writeFileSync(receiptPath, JSON.stringify(reviewReceipt));
  assert.equal(runCli(['validate-review', bound.casePath, resultPath, receiptPath, '--repo-root', repoRoot]).ok, true);

  const review = bindEventReview(t, value);
  const validation = validateReviewResult(review.result, review);
  assert.equal(validation.ok, true);
  const graph = review.result.journeyStateGraph;
  assert.equal(orderJourneyStates(graph).length, value.candidate.states.length);
  assert.deepEqual(recomputeCandidateLedger({ ...review.result, graph, candidates: [] }), []);
  assert.equal(validateIndependentReviewDecision(review.result, decision(review.result), review).ok, true);
  assert.equal(validateSourceFence(review.result, review.sourceInputs).ok, true);
  assert.equal(runCli(['review-validate', review.resultPath, ...reviewOptions(review)]).ok, true);
  assert.equal(runCli(['review-verify', review.resultPath, ...reviewOptions(review)]).ok, true);
  // Synthetic unit package only, never the parent Case or observed product evidence.
  assert.equal(evaluatePrototypeAdmission(review.result, decision(review.result), review.sourceInputs).admitted, true);
  for (const context of [undefined, {}, { ...review.context }]) {
    bindingReject(() => validateReviewResult(review.result, { context }));
    bindingReject(() => validateIndependentReviewDecision(review.result, decision(review.result), { context }));
  }
  const wrong = structuredClone(graph);
  wrong.edges.find((edge) => edge.trigger?.kind === 'external-event').trigger.outcomeId = 'raw.status';
  assert.throws(() => validateMappedReasoningGraph(wrong, review.context, review.result.facts, review.result.contracts),
    (error) => error.code === 'ED-CONTRACT-001');
  fs.appendFileSync(review.casePath, ' ');
  bindingReject(() => evaluatePrototypeAdmission(review.result, decision(review.result), review.sourceInputs));
  const invalid = correctionCase();
  invalid.candidate.eventBindings[0].publicationCaptures[0].sourceRefs[0].blobDigest = `sha256:${'0'.repeat(64)}`;
  bindingReject(() => bindEventCase(t, invalid));
});

test('CORR-LIVE-12..15: calibration, historical integrity/current holdout and comparative current binding use the same corrected schema', (t) => {
  const value = correctionCase();
  const bound = bindEventCase(t, value);
  const fixturesRoot = path.join(bound.directory, 'fixtures');
  fs.cpSync(path.join(repoRoot, 'tooling/scripts/experience-design/fixtures'), fixturesRoot, { recursive: true });
  const manifestPath = path.join(fixturesRoot, 'calibration-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath));
  value.id = 'fixture.correction.source-model';
  fs.writeFileSync(path.join(fixturesRoot, 'positive/correction.json'), JSON.stringify(value));
  const invalid = structuredClone(value);
  invalid.candidate.eventBindings[1].publicationCapture = {};
  fs.writeFileSync(path.join(fixturesRoot, 'negative/correction-singular.json'), JSON.stringify(invalid));
  manifest.cases.push({ path: 'positive/correction.json', class: 'positive', mode: 'evaluation' },
    { path: 'negative/correction-singular.json', class: 'negative', mode: 'validation-error', expectedErrorCode: 'ED-CONTRACT-001' });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const calibration = runCalibration({ ...bound, fixturesRoot });
  assert.equal(calibration.results.find((item) => item.path === 'positive/correction.json').disposition, 'ready-for-independent-review');
  assert.equal(calibration.results.find((item) => item.path === 'negative/correction-singular.json').errorCode, 'ED-CONTRACT-001');

  const blind = correctionCase();
  blind.calibration = 'blind'; delete blind.expected; delete blind.authorship.expectationAuthorId;
  const blindBound = bindEventCase(t, blind);
  const loaded = loadExperienceCase(blindBound.casePath, blindBound);
  const result = evaluateExperienceCase(loaded, blindBound);
  const reviewReceipt = receipt(loaded, result);
  const sealedRoot = path.join(blindBound.directory, 'sealed');
  function addressed(directory, item) {
    const digest = canonicalDigest(item);
    const dir = path.join(sealedRoot, directory);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${digest.slice(7)}.json`), JSON.stringify(item));
    return digest;
  }
  const record = { kind: 'peers-touch-experience-holdout-record', schemaVersion: 1, holdoutId: blind.id,
    caseDigest: addressed('holdout', blind), firstResultDigest: addressed('holdout-results', result),
    reviewReceiptDigest: addressed('reviews', reviewReceipt), evaluatorSnapshotDigest: addressed('evaluator-snapshots', {
      kind: 'peers-touch-experience-evaluator-snapshot', schemaVersion: 1, sourceDigest: blindBound.evaluatorVersionDigest,
      rules: blindBound.ruleCatalog.value, grammar: blindBound.grammar.value,
    }) };
  addressed('holdout-ledger', record);
  const options = { ...blindBound, fixturesRoot: sealedRoot };
  assert.equal(validateHoldoutLedger(options).records[0].currentEvaluationStatus, 'evaluated');
  const unavailable = validateHoldoutLedger({ ...options, repoRoot: path.join(blindBound.directory, 'absent') });
  assert.equal(unavailable.records[0].currentEvaluationStatus, 'unproven');
  assert.equal(unavailable.records[0].firstResultDigest, record.firstResultDigest);
  assert.equal(unavailable.records[0].reviewReceiptDigest, record.reviewReceiptDigest);

  fs.writeFileSync(path.join(blindBound.directory, 'evaluation.json'), JSON.stringify(result));
  fs.writeFileSync(path.join(blindBound.directory, 'receipt.json'), JSON.stringify(reviewReceipt));
  const identity = { peersBinding: { legAlias: 'A',
    experienceCase: { path: 'case.json', digest: canonicalDigest(blind) },
    evaluationResult: { path: 'evaluation.json', digest: canonicalDigest(result) },
    reviewReceipt: { path: 'receipt.json', digest: canonicalDigest(reviewReceipt) } } };
  assert.equal(validateCurrentPeersBinding(identity, { ...currentInputs(), packageRoot: blindBound.directory }).legAlias, 'A');
  bindingReject(() => validateCurrentPeersBinding(identity, { ...currentInputs(), repoRoot: undefined, packageRoot: blindBound.directory }));
});
