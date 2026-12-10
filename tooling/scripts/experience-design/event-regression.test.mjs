import assert from 'node:assert/strict';
import test from 'node:test';

import { analyzeEventGraph, validateEventCase, validateEventCaseStructure } from './event-model.mjs';
import { evaluateExperienceCase } from './evaluator.mjs';
import { validateExperienceCaseValue } from './schema.mjs';
import { eventCase, correctionCase, bindEventCase, sealEvidence, policy, capture, predicate, eventSource, appendSyncJourney } from './event-test-fixture.mjs';

function rejects(operation, message) {
  assert.throws(operation, (error) => error.code === 'ED-CONTRACT-001' && error.message.includes(message));
}

function external(value, { id, from, to, publication, captureEffect = 'retain', channelId = 'permission', recurring = true }) {
  const source = eventSource();
  const target = value.candidate.states.find((state) => state.id === to);
  value.contract.externalEvents ??= [];
  value.candidate.eventBindings ??= [];
  value.contract.externalEvents.push({ id: `contract.${id}`, journeyId: target.journeyId,
    kind: 'publication', sourceContractIds: ['basis.connect'], producerOwner: 'owner.read',
    eventName: id, identityKeys: ['request'], recurring, outcomes: [{ id: `outcome.${id}`,
      resultKind: target.kind, meaning: target.visibleMeaning, sourceRefs: [source],
      publicationEffects: publication ? [{ channelId, effect: publication.epochRelation === 'superseded'
        || publication.kind === 'foreign-generation' ? 'retain-current' : 'publish-current' }] : [] }],
    ...(publication ? { publicationPolicies: [policy(channelId)] } : {}) });
  value.candidate.eventBindings.push({ id: `binding.${id}`, eventContractId: `contract.${id}`,
    identityBindings: [{ key: 'request', valueRef: 'request.original', source }], sourceRefs: [source],
    ...(publication ? { publicationCaptures: [capture(captureEffect, channelId)] } : {}) });
  const edge = { id, journeyId: target.journeyId, fromStateId: from, toStateId: to, preserves: [],
    authoritativeReadback: false, trigger: { kind: 'external-event', bindingId: `binding.${id}`,
      outcomeId: `outcome.${id}`, ...(publication ? { publicationConditions: [publication] } : {}) } };
  value.candidate.transitions.push(edge);
  return edge;
}

function publishingCase() {
  const value = eventCase();
  value.contract.asyncActions[0].publicationPolicies = [policy()];
  value.contract.asyncActions[0].outcomes[0].publicationEffects = [{ channelId: 'permission', effect: 'publish-current' }];
  value.candidate.asyncBindings[0].publicationCaptures = [capture('advance')];
  value.candidate.transitions[1].trigger.publicationConditions = [predicate()];
  return value;
}

function sharedGenerationCase() {
  const value = publishingCase();
  value.contract.asyncActions[0].publicationPolicies.push(policy('task'));
  value.contract.asyncActions[0].outcomes[0].publicationEffects.push({ channelId: 'task', effect: 'none' });
  value.candidate.asyncBindings[0].epochAdvances = [{
    channelId: 'task', currentEpochRef: 'task.current', sourceRefs: [eventSource()],
  }];
  external(value, { id: 'disposal', from: 'state.pending', to: 'state.pending', channelId: 'task',
    publication: { kind: 'foreign-generation', channelId: 'task', sourceRefs: [eventSource()] } });
  return value;
}

test('EDX-R01: shared disposal fences every source channel without ending an independent generation', async (t) => {
  for (const raw of [false, true]) await t.test(raw ? 'raw completion' : 'direct completion', () => {
    const value = sharedGenerationCase();
    if (raw) {
      value.contract.asyncActions[0].rawOutcomes = [{
        id: 'raw.connected', meaning: 'Original callback returned', sourceRefs: [eventSource()],
      }];
      value.contract.asyncActions[0].outcomes[0].rawOutcomeId = 'raw.connected';
    }
    external(value, { id: 'permission.read', from: 'state.pending', to: 'state.pending', publication: predicate() });
    if (raw) {
      const owner = value.contract.externalEvents.at(-1);
      owner.rawOutcomes = [{
        id: 'raw.read', meaning: 'Original status read returned', sourceRefs: [eventSource()],
      }];
      owner.outcomes[0].rawOutcomeId = 'raw.read';
      const discarded = { ...structuredClone(owner.outcomes[0]), id: 'outcome.permission.discarded',
        publicationEffects: [{ channelId: 'permission', effect: 'retain-current' }] };
      owner.outcomes.push(discarded);
      value.candidate.transitions.push({ ...structuredClone(value.candidate.transitions.at(-1)),
        id: 'permission.discarded', trigger: { kind: 'external-event', bindingId: 'binding.permission.read',
          outcomeId: discarded.id, publicationConditions: [
            { kind: 'foreign-generation', channelId: 'permission', sourceRefs: [eventSource()] },
          ] } });
      const success = value.candidate.states.find((state) => state.id === 'state.success');
      for (const edge of value.candidate.transitions.slice(-2)) {
        const outcome = { ...structuredClone(owner.outcomes.find((item) => item.id === edge.trigger.outcomeId)),
          id: `${edge.trigger.outcomeId}.success`, resultKind: success.kind, meaning: success.visibleMeaning };
        owner.outcomes.push(outcome);
        value.candidate.transitions.push({ ...structuredClone(edge), id: `${edge.id}.success`,
          fromStateId: success.id, toStateId: success.id, trigger: { ...edge.trigger, outcomeId: outcome.id } });
      }
    }
    external(value, { id: 'telemetry.read', from: 'state.pending', to: 'state.pending', channelId: 'telemetry',
      publication: predicate('equal-current', 'retain', 'telemetry') });
    value.contract.externalEvents.at(-1).publicationPolicies[0].generationKey = 'telemetry.generation';
    validateEventCaseStructure(value);
    const analysis = analyzeEventGraph(value);
    const disposed = [...analysis.configs].filter(([, config]) => config.ended.includes('task'));
    assert.ok(disposed.length > 0);
    for (const [key, config] of disposed) {
      assert.deepEqual(config.ended, ['permission', 'task']);
      for (const slot of Object.values(config.slots)) {
        for (const channelId of ['permission', 'task']) if (Object.hasOwn(slot.channels, channelId)) {
          assert.equal(slot.channels[channelId], 'foreign-generation');
        }
        if (Object.hasOwn(slot.channels, 'telemetry')) assert.equal(slot.channels.telemetry, 'equal-current');
      }
      assert.equal(config.delivery?.startId, undefined);
      assert.ok(!analysis.arcs.get(key).some((arc) =>
        ['transition.complete', 'permission.read', 'permission.read.success'].includes(arc.edgeId)));
    }
    assert.ok(disposed.some(([, config]) => config.live.includes('transition.connect')));
    assert.ok(disposed.some(([key]) => analysis.arcs.get(key).some((arc) => arc.edgeId === 'disposal')));
    if (raw) assert.ok(disposed.some(([key]) =>
      analysis.arcs.get(key).some((arc) => arc.edgeId === 'permission.discarded')));
    assert.ok(disposed.some(([key]) => analysis.arcs.get(key).some((arc) => arc.edgeId === 'telemetry.read')));
    assert.ok([...analysis.arcs.values()].flat().some((arc) => arc.edgeId === 'transition.complete'));
  });
});

test('EDX-R01: ended generation cannot settle without a predicate or run a capture-free handler', () => {
  const value = sharedGenerationCase();
  value.contract.asyncActions[0].outcomes[0].publicationEffects[0].effect = 'retain-current';
  delete value.candidate.transitions[1].trigger.publicationConditions;
  const immediate = external(value, { id: 'task.update', from: 'state.pending', to: 'state.pending',
    channelId: 'task', publication: predicate('equal-current', 'retain', 'task') });
  const bound = value.candidate.eventBindings.at(-1);
  delete bound.publicationCaptures;
  bound.epochAdvances = [{
    channelId: 'task', currentEpochRef: 'task.current', sourceRefs: [eventSource()],
  }];
  delete immediate.trigger.publicationConditions;
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  const disposed = [...analysis.configs].filter(([, config]) => config.ended.includes('task'));
  assert.ok(disposed.length > 0);
  assert.ok(disposed.every(([key, config]) => config.live.includes('transition.connect')
    && !analysis.arcs.get(key).some((arc) => ['transition.complete', 'task.update'].includes(arc.edgeId))));
  assert.ok([...analysis.configs.values()].every((config) => !config.slots['event:binding.task.update']));
  assert.ok([...analysis.arcs.values()].flat().some((arc) => arc.edgeId === 'task.update'));
});

test('EDX-R01: a successor binding cannot recapture or reactivate the ended source generation', () => {
  const value = sharedGenerationCase();
  const pending = value.candidate.states.find((state) => state.id === 'state.pending');
  const disposed = { ...pending, id: 'pending.disposed', visibleMeaning: 'Disposed original generation' };
  const successor = { ...pending, id: 'pending.successor', visibleMeaning: 'Successor request pending' };
  value.candidate.states.push(disposed, successor);
  value.candidate.asyncBindings[0].pendingStateIds.push(disposed.id, successor.id);
  value.candidate.transitions.find((edge) => edge.id === 'disposal').toStateId = disposed.id;
  value.contract.externalEvents[0].outcomes[0].meaning = disposed.visibleMeaning;
  const owner = structuredClone(value.contract.asyncActions[0]);
  owner.id = 'async.successor';
  owner.outcomes[0] = { ...owner.outcomes[0], id: 'outcome.successor',
    resultKind: disposed.kind, meaning: disposed.visibleMeaning };
  value.contract.asyncActions.push(owner);
  const bound = structuredClone(value.candidate.asyncBindings[0]);
  bound.id = 'binding.successor'; bound.asyncActionContractId = owner.id;
  bound.identityBindings[0].valueRef = 'request.successor'; bound.occurrenceRef = 'execution.successor';
  bound.pendingStateIds = [successor.id];
  value.candidate.asyncBindings.push(bound);
  value.candidate.transitions.push({ ...value.candidate.transitions[0], id: 'start.successor',
    fromStateId: disposed.id, toStateId: successor.id,
    trigger: { ...value.candidate.transitions[0].trigger, bindingId: bound.id } },
  { ...value.candidate.transitions[1], id: 'complete.successor', fromStateId: successor.id, toStateId: disposed.id,
    trigger: { ...value.candidate.transitions[1].trigger, startTransitionId: 'start.successor',
      occurrenceRef: bound.occurrenceRef, outcomeId: owner.outcomes[0].id } });
  external(value, { id: 'return.original', from: disposed.id, to: 'state.pending' });
  validateEventCaseStructure(value);
  assert.throws(() => analyzeEventGraph(value), (error) => error.code === 'ED-CONTRACT-001'
    && error.message.includes('inapplicable/unreachable') && error.details?.edgeId === 'start.successor');
});

test('EDX-R01: successor root starts empty and rejects an original-generation callback', () => {
  const value = appendSyncJourney(sharedGenerationCase());
  const journey = value.candidate.journeys[1];
  const pending = { ...value.candidate.states.find((state) => state.id === 'state.pending'),
    id: 'second.state.pending', journeyId: journey.journeyId, surfaceId: 'second.surface.connect' };
  value.candidate.states.push(pending);
  value.contract.stateRequirements[1].productStateIds.push('second.product-state.pending');
  const owner = structuredClone(value.contract.asyncActions[0]);
  owner.id = 'async.successor'; owner.journeyId = journey.journeyId;
  owner.actionContractId = 'second.action.connect'; owner.pendingProductStateId = 'second.product-state.pending';
  owner.outcomes[0].id = 'outcome.successor';
  value.contract.asyncActions.push(owner);
  const bound = structuredClone(value.candidate.asyncBindings[0]);
  bound.id = 'binding.successor'; bound.asyncActionContractId = owner.id;
  bound.identityBindings[0].valueRef = 'request.successor'; bound.occurrenceRef = 'execution.successor';
  bound.pendingStateIds = [pending.id];
  value.candidate.asyncBindings.push(bound);
  const start = value.candidate.transitions.find((edge) => edge.id === 'second.transition.connect');
  delete start.candidateActionId;
  start.toStateId = pending.id;
  start.trigger = { kind: 'action-start', candidateActionId: 'second.candidate-action.connect', bindingId: bound.id };
  const complete = { ...value.candidate.transitions[1], id: 'second.transition.complete', journeyId: journey.journeyId,
    fromStateId: pending.id, toStateId: 'second.state.success',
    trigger: { ...value.candidate.transitions[1].trigger, startTransitionId: start.id,
      occurrenceRef: bound.occurrenceRef, outcomeId: owner.outcomes[0].id } };
  value.candidate.transitions.push(complete);
  journey.steps.push({ id: 'second.step.complete', transitionId: complete.id });
  value.contract.acceptedTrace[1].triggerTrace = [
    { kind: 'action-start', asyncActionContractId: owner.id },
    { kind: 'action-completion', startStepIndex: 0, outcomeId: owner.outcomes[0].id },
  ];
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  assert.ok([...analysis.configs.values()].some((config) => config.ended.includes('task')));
  const successor = [...analysis.configs.values()].filter((config) => config.journeyId === journey.journeyId);
  assert.ok(successor.length > 0);
  assert.ok(successor.every((config) => config.ended.length === 0 && !config.live.includes('transition.connect')));
  const entry = successor.find((config) => config.stateId === journey.startStateId);
  assert.deepEqual(entry.live, []); assert.deepEqual(entry.slots, {}); assert.equal(entry.delivery, null);
  assert.ok(successor.some((config) => config.slots[start.id]?.channels.permission === 'equal-current'));
  const wrong = structuredClone(value);
  wrong.candidate.transitions.push({ ...complete, id: 'old.callback', trigger: {
    ...complete.trigger, startTransitionId: 'transition.connect', occurrenceRef: 'execution.original',
    outcomeId: 'outcome.connected',
  } });
  rejects(() => validateEventCaseStructure(wrong), 'completion start lineage');
  rejects(() => analyzeEventGraph(wrong), 'missing-start/replay');
});

test('EVT-E02: closed arms, accepted authority, external owner and exact identity/outcomes', () => {
  const value = eventCase(); validateEventCaseStructure(value);
  for (const mutate of [
    (v) => { v.candidate.transitions[1].trigger.candidateActionId = 'candidate-action.connect'; },
    (v) => { v.contract.eventSources[0].authority = 'rubric'; },
    (v) => { v.candidate.asyncBindings[0].identityBindings[0].key = 'conversation'; },
    (v) => { v.candidate.transitions[1].trigger.outcomeId = 'outcome.foreign'; },
    (v) => { v.candidate.transitions[1].trigger.occurrenceRef = 'execution.previous'; },
  ]) {
    const changed = structuredClone(value); mutate(changed);
    assert.throws(() => validateEventCaseStructure(changed), (error) => error.code === 'ED-CONTRACT-001');
  }
  external(value, { id: 'observe', from: 'state.entry', to: 'state.entry' });
  validateEventCaseStructure(value);
  value.contract.externalEvents[0].kind = 'permission-request';
  rejects(() => validateEventCaseStructure(value), 'unsupported');
});

test('EVT-P02: background equality publication supersedes Authorize but preserves its live token', () => {
  const value = publishingCase();
  const pending = value.candidate.states.find((s) => s.id === 'state.pending');
  value.candidate.states.push({ ...pending, id: 'pending.newer', visibleMeaning: 'Pending; newer facts retained' });
  value.candidate.asyncBindings[0].pendingStateIds.push('pending.newer');
  const staleOutcome = { ...value.contract.asyncActions[0].outcomes[0], id: 'outcome.retained',
    publicationEffects: [{ channelId: 'permission', effect: 'retain-current' }] };
  value.contract.asyncActions[0].outcomes.push(staleOutcome);
  value.candidate.transitions.push({ ...value.candidate.transitions[1], id: 'late', fromStateId: 'pending.newer',
    trigger: { ...value.candidate.transitions[1].trigger, outcomeId: staleOutcome.id,
      publicationConditions: [predicate('superseded')] } });
  external(value, { id: 'background', from: 'state.pending', to: 'pending.newer',
    publication: predicate('equal-current', 'advance') });
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  const newer = [...analysis.configs.values()].filter((c) => c.stateId === 'pending.newer');
  assert.ok(newer.length > 0);
  assert.ok(newer.every((c) => c.live.includes('transition.connect')
    && c.slots['transition.connect'].channels.permission === 'superseded'));
  assert.ok([...analysis.arcs.values()].flat().some((a) => a.edgeId === 'late'));
  const wrong = structuredClone(value);
  wrong.candidate.transitions.find((e) => e.id === 'late').trigger.publicationConditions = [predicate()];
  rejects(() => analyzeEventGraph(wrong), 'inapplicable/unreachable');
});

test('EVT-P03/P05: captures can become superseded or foreign; unrelated channels do not fence them', () => {
  const value = publishingCase();
  external(value, { id: 'other', from: 'state.pending', to: 'state.pending',
    publication: predicate('equal-current', 'advance', 'task'), channelId: 'task' });
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  assert.ok([...analysis.configs.values()].filter((c) => c.live.length)
    .every((c) => c.slots['transition.connect'].channels.permission === 'equal-current'));
  const reads = eventCase();
  reads.candidate.transitions = [];
  external(reads, { id: 'read', from: 'state.entry', to: 'state.entry', publication: predicate() });
  external(reads, { id: 'authorize', from: 'state.entry', to: 'state.entry',
    publication: predicate('equal-current', 'advance') });
  const stale = external(reads, { id: 'stale', from: 'state.entry', to: 'state.entry',
    publication: predicate('superseded') });
  // Same original read owner/capture, with a source-supported stale outcome.
  reads.candidate.eventBindings.pop();
  const staleContract = reads.contract.externalEvents.pop();
  reads.contract.externalEvents[0].outcomes.push(staleContract.outcomes[0]);
  stale.trigger.bindingId = 'binding.read';
  const foreign = { ...stale, id: 'foreign', trigger: { ...stale.trigger,
    publicationConditions: [{ kind: 'foreign-generation', channelId: 'permission', sourceRefs: [eventSource()] }] } };
  reads.candidate.transitions.push(foreign);
  const subset = { states: [reads.candidate.states[0]], edges: reads.candidate.transitions,
    roots: [{ journeyId: 'journey.connect', entryStateId: 'state.entry' }] };
  const readAnalysis = analyzeEventGraph(reads, subset);
  assert.ok([...readAnalysis.configs.values()].some((c) => c.slots['event:binding.read']?.channels.permission === 'superseded'));
  assert.ok([...readAnalysis.configs.values()].some((c) => c.ended.includes('permission')));
  assert.ok([...readAnalysis.arcs.values()].flat().some((a) => a.edgeId === 'foreign'));
});

test('EVT-C04/C07: independently bound requests consume only their own occurrence', () => {
  const value = eventCase();
  const pending = value.candidate.states.find((s) => s.id === 'state.pending');
  value.candidate.states.push({ ...pending, id: 'pending.both' }, { ...pending, id: 'pending.second' });
  const first = value.candidate.asyncBindings[0]; first.pendingStateIds.push('pending.both');
  value.candidate.asyncBindings.push({ ...structuredClone(first), id: 'binding.second',
    identityBindings: [{ ...first.identityBindings[0], valueRef: 'request.second' }],
    occurrenceRef: 'execution.second', pendingStateIds: ['pending.both', 'pending.second'] });
  const start = value.candidate.transitions[0];
  value.candidate.transitions.push({ ...start, id: 'start.second', fromStateId: 'state.pending', toStateId: 'pending.both',
    trigger: { ...start.trigger, bindingId: 'binding.second' } });
  const done = value.candidate.transitions[1];
  value.candidate.transitions.push({ ...done, id: 'done.first', fromStateId: 'pending.both', toStateId: 'pending.second' },
    { ...done, id: 'done.second', fromStateId: 'pending.second', trigger: { ...done.trigger,
      startTransitionId: 'start.second', occurrenceRef: 'execution.second' } });
  const analysis = analyzeEventGraph(value);
  assert.ok([...analysis.configs.values()].some((c) => c.stateId === 'pending.both' && c.live.length === 2));
  assert.ok([...analysis.configs.values()].filter((c) => c.stateId === 'pending.second')
    .every((c) => c.live.length === 1 && c.live[0] === 'start.second'));
  const changed = structuredClone(value);
  changed.candidate.transitions.find((e) => e.id === 'done.second').trigger.startTransitionId = start.id;
  rejects(() => analyzeEventGraph(changed), 'missing-start/replay');
});

test('EVT-C05: two settled genuine occurrences retain two activations and decisions', (t) => {
  const value = eventCase((contract, candidate) => {
    const middle = { ...candidate.states[0], id: 'state.middle', kind: 'restored', visibleMeaning: 'First settled' };
    const pending = { ...candidate.states[2], id: 'pending.second' };
    candidate.states.push(middle, pending);
    candidate.transitions[1].toStateId = middle.id;
    contract.asyncActions[0].outcomes[0].resultKind = 'restored';
    contract.asyncActions[0].outcomes[0].meaning = middle.visibleMeaning;
    const secondOwner = structuredClone(contract.asyncActions[0]); secondOwner.id = 'async.second';
    secondOwner.outcomes[0] = { ...secondOwner.outcomes[0], id: 'outcome.second',
      resultKind: 'success', meaning: candidate.states[1].visibleMeaning };
    contract.asyncActions.push(secondOwner);
    candidate.asyncBindings.push({ ...structuredClone(candidate.asyncBindings[0]), id: 'binding.second',
      asyncActionContractId: 'async.second', occurrenceRef: 'execution.second', pendingStateIds: [pending.id] });
    candidate.transitions.push({ ...candidate.transitions[0], id: 'start.second', fromStateId: middle.id,
      toStateId: pending.id, trigger: { ...candidate.transitions[0].trigger, bindingId: 'binding.second' } },
    { ...candidate.transitions[1], id: 'done.second', fromStateId: pending.id, toStateId: 'state.success',
      trigger: { ...candidate.transitions[1].trigger, startTransitionId: 'start.second',
        occurrenceRef: 'execution.second', outcomeId: 'outcome.second' } });
    candidate.journeys[0].steps.push({ id: 'step.second', transitionId: 'start.second' },
      { id: 'step.done.second', transitionId: 'done.second' });
    contract.acceptedTrace[0].requiredActionIds.push('action.connect');
    contract.acceptedTrace[0].orderedStateKinds = ['entry', 'pending', 'restored', 'pending', 'success'];
    contract.acceptedTrace[0].triggerTrace.push({ kind: 'action-start', asyncActionContractId: 'async.second' },
      { kind: 'action-completion', startStepIndex: 2, outcomeId: 'outcome.second' });
    candidate.traces[0].stateIds.push(middle.id, pending.id);
    candidate.traces[0].wireflowNodeIds.push('wireflow.middle', 'wireflow.pending.second');
    contract.pathBudgets[0].max.commitments = 2; contract.pathBudgets[0].max.decisionLoad = 2;
  });
  const bound = bindEventCase(t, value);
  const result = evaluateExperienceCase(validateExperienceCaseValue(value, bound), bound);
  assert.deepEqual(result.derivedPathCosts['journey.connect'], {
    commitments: 2, contextSwitches: 0, decisionLoad: 2, interruptions: 0, recoveryDebt: 0,
  });
});

test('EVT-O02: relaxation prefers three passive phases to one activation; passive cycles cannot improve it', () => {
  const value = eventCase();
  value.candidate.states.push({ ...value.candidate.states[0], id: 'passive.one' },
    { ...value.candidate.states[0], id: 'passive.two' });
  external(value, { id: 'one', from: 'state.entry', to: 'passive.one' });
  external(value, { id: 'two', from: 'passive.one', to: 'passive.two' });
  external(value, { id: 'three', from: 'passive.two', to: 'state.success' });
  external(value, { id: 'loop', from: 'passive.two', to: 'passive.two' });
  const first = analyzeEventGraph(value);
  assert.deepEqual(first.stateDistances.get('state.success'), [0, 3]);
  value.candidate.transitions.reverse(); value.candidate.states.reverse();
  assert.deepEqual(analyzeEventGraph(value).stateDistances.get('state.success'), [0, 3]);
});

function countGraph(counts) {
  const value = { contract: { externalEvents: [] }, candidate: { states: [], transitions: [], journeys: [], eventBindings: [] } };
  for (const [position, count] of counts.entries()) {
    const journeyId = `journey.${position}`; const stateId = `root.${position}`;
    value.candidate.states.push({ id: stateId, journeyId, kind: 'entry' });
    value.candidate.journeys.push({ journeyId, startStateId: stateId });
    for (let n = 0; n < count; n += 1) {
      const id = `event.${position}.${n}`;
      value.contract.externalEvents.push({ id, recurring: true });
      value.candidate.eventBindings.push({ id, eventContractId: id });
      value.candidate.transitions.push({ id, journeyId, fromStateId: stateId, toStateId: stateId,
        trigger: { kind: 'external-event', bindingId: id, outcomeId: 'observed' } });
    }
  }
  return value;
}

test('EVT-B01: actual finite capture/delivery configurations admit exactly 65536 and reject 65537', () => {
  // Independent combinatorics: capture subsets 2^N plus N * 2^(N-1)
  // delivery configurations; roots are disjoint, so component counts add.
  const count = (n) => 2 ** n + (n ? n * 2 ** (n - 1) : 0);
  assert.equal(count(13) + count(9) + count(8), 65536);
  const exact = countGraph([13, 9, 8]);
  assert.equal(analyzeEventGraph(exact).configurationCount, 65536);
  rejects(() => analyzeEventGraph(countGraph([13, 9, 8, 0])), 'TOTAL configuration bound');
});

test('EVT-B01: total state/transition caps are inclusive, even across independent roots', () => {
  const states = countGraph(Array(256).fill(0));
  assert.equal(analyzeEventGraph(states).stateDistances.size, 256);
  states.candidate.states.push({ id: 'extra', journeyId: 'journey.extra', kind: 'entry' });
  rejects(() => analyzeEventGraph(states), 'TOTAL states');
  const edges = countGraph([1]);
  for (let n = 1; n < 1024; n += 1) edges.candidate.transitions.push({
    ...edges.candidate.transitions[0], id: `edge.${n}`,
  });
  assert.equal(analyzeEventGraph(edges).configurationCount, 3);
  edges.candidate.transitions.push({ ...edges.candidate.transitions[0], id: 'edge.extra' });
  rejects(() => analyzeEventGraph(edges), 'TOTAL transitions');
});

test('EVT-B01: sixteen total starts and eight live independent occurrences are inclusive', () => {
  const totals = countGraph([]);
  totals.candidate.asyncBindings = [];
  for (let n = 0; n < 16; n += 1) {
    const part = eventCase();
    const prefix = `p${n}.`;
    const states = part.candidate.states.map((s) => ({ ...s, id: prefix + s.id, journeyId: prefix + s.journeyId }));
    totals.candidate.states.push(...states);
    totals.candidate.journeys.push({ journeyId: prefix + 'journey.connect', startStateId: prefix + 'state.entry' });
    totals.candidate.asyncBindings.push({ ...part.candidate.asyncBindings[0], id: prefix + 'binding.connect',
      asyncActionContractId: 'async.connect', pendingStateIds: [prefix + 'state.pending'] });
    totals.candidate.transitions.push(...part.candidate.transitions.map((e) => ({ ...e, id: prefix + e.id,
      journeyId: prefix + e.journeyId, fromStateId: prefix + e.fromStateId, toStateId: prefix + e.toStateId,
      trigger: e.trigger.kind === 'action-start' ? { ...e.trigger, bindingId: prefix + 'binding.connect' }
        : { ...e.trigger, startTransitionId: prefix + e.trigger.startTransitionId } })));
  }
  totals.contract.asyncActions = eventCase().contract.asyncActions;
  assert.equal(analyzeEventGraph(totals).stateDistances.size, 48);
  totals.candidate.transitions.push({ ...totals.candidate.transitions[0], id: 'seventeenth' });
  rejects(() => analyzeEventGraph(totals), 'TOTAL start definitions');
  function simultaneous(n) {
    const value = eventCase();
    value.candidate.transitions = []; value.candidate.states = []; value.candidate.asyncBindings = [];
    for (let position = 0; position <= n * 2; position += 1) {
      value.candidate.states.push({ id: `state.${position}`, journeyId: 'journey.connect',
        kind: position === 0 ? 'entry' : position === n * 2 ? 'success' : 'pending' });
    }
    value.candidate.journeys = [{ journeyId: 'journey.connect', startStateId: 'state.0' }];
    for (let i = 0; i < n; i += 1) {
      value.candidate.asyncBindings.push({ id: `binding.${i}`, asyncActionContractId: 'async.connect',
        identityBindings: [{ key: 'request', valueRef: `request.${i}` }],
        pendingStateIds: value.candidate.states.slice(i + 1, n + i + 1).map((s) => s.id) });
      value.candidate.transitions.push({ id: `start.${i}`, journeyId: 'journey.connect',
        fromStateId: `state.${i}`, toStateId: `state.${i + 1}`,
        trigger: { kind: 'action-start', candidateActionId: 'candidate-action.connect', bindingId: `binding.${i}` } },
      { id: `done.${i}`, journeyId: 'journey.connect', fromStateId: `state.${n + i}`, toStateId: `state.${n + i + 1}`,
        trigger: { kind: 'action-completion', startTransitionId: `start.${i}`, outcomeId: 'outcome.connected' } });
    }
    return value;
  }
  assert.ok([...analyzeEventGraph(simultaneous(8)).configs.values()].some((c) => c.live.length === 8));
  rejects(() => analyzeEventGraph(simultaneous(9)), 'eight live starts');
});

test('EVT-P04: source-declared decline/missing and read-error/unknown remain distinct outcomes', () => {
  const value = eventCase();
  const pending = value.candidate.states.find((s) => s.id === 'state.pending');
  const missing = { ...pending, id: 'state.missing', kind: 'degraded', visibleMeaning: 'Known missing grant' };
  const unknown = { ...pending, id: 'state.unknown', kind: 'unknown-outcome', visibleMeaning: 'Last facts retained; current result unknown' };
  value.candidate.states.push(missing, unknown);
  for (const [id, state] of [['declined', missing], ['read-error', unknown]]) {
    value.contract.asyncActions[0].outcomes.push({ id: `outcome.${id}`, resultKind: state.kind,
      meaning: state.visibleMeaning, publicationEffects: [], sourceRefs: [eventSource()] });
    value.candidate.transitions.push({ ...value.candidate.transitions[1], id, toStateId: state.id,
      trigger: { ...value.candidate.transitions[1].trigger, outcomeId: `outcome.${id}` } });
  }
  validateEventCaseStructure(value); analyzeEventGraph(value);
  const wrong = structuredClone(value);
  wrong.candidate.transitions.find((e) => e.id === 'read-error').toStateId = 'state.missing';
  rejects(() => validateEventCaseStructure(wrong), 'outcome target');
  const absent = structuredClone(value);
  absent.candidate.transitions = absent.candidate.transitions.filter((e) => e.id !== 'read-error');
  rejects(() => validateEventCaseStructure(absent), 'exhaustive completion');
});

test('EVT-R02: impossible publication guard cannot stand in for a conditional completion branch', () => {
  const value = publishingCase(); validateEventCaseStructure(value); analyzeEventGraph(value);
  const impossible = structuredClone(value);
  impossible.contract.asyncActions[0].outcomes[0].publicationEffects = [{ channelId: 'permission', effect: 'retain-current' }];
  impossible.candidate.transitions[1].trigger.publicationConditions = [predicate('superseded')];
  validateEventCaseStructure(impossible);
  rejects(() => analyzeEventGraph(impossible), 'inapplicable/unreachable');
});

test('EVT-R01/R03/R04: causal recovery includes every intermediate edge and outcome', (t) => {
  const value = eventCase((contract, candidate) => {
    contract.stateRequirements[0].preserveOnFailure = ['original-request'];
    candidate.transitions.forEach((edge) => { edge.preserves = ['original-request']; });
    candidate.recoveryBranches = [{
      sourceStateId: 'state.entry', recoveryTransitionId: 'transition.connect', returnStateId: 'state.success',
      recoveryActionCandidateId: 'candidate-action.connect', focusTargetId: 'focus.retry',
      preserves: ['original-request'], completionPaths: [{ outcomeId: 'outcome.connected',
        transitionIds: ['transition.connect', 'transition.complete'], returnStateId: 'state.success' }] }];
  });
  const bound = bindEventCase(t, value);
  validateEventCase(value, bound.context);
  for (const [mutate, message] of [
    [(v) => { v.candidate.recoveryBranches[0].completionPaths = []; }, 'incomplete'],
    [(v) => { v.candidate.transitions[1].preserves = []; }, 'loses identity'],
    [(v) => { v.candidate.recoveryBranches[0].completionPaths[0].returnStateId = 'state.entry'; }, 'eventual return'],
    [(v) => { v.candidate.recoveryBranches[0].completionPaths[0].transitionIds = ['transition.complete']; }, 'initiating start'],
  ]) {
    const changed = sealEvidence(structuredClone(value)); mutate(changed);
    const changedBound = bindEventCase(t, changed);
    rejects(() => validateEventCase(changed, changedBound.context), message);
  }
});

function recoveryCase() {
  const value = eventCase();
  const source = eventSource();
  const unknown = { ...value.candidate.states[0], id: 'state.unknown', kind: 'unknown-outcome',
    visibleMeaning: 'Original request remains unknown; Retry is available' };
  value.candidate.states.push(unknown);
  value.candidate.transitions[0].fromStateId = unknown.id;
  value.candidate.transitions.forEach((e) => { e.preserves = ['original-request']; });
  const failed = { ...value.candidate.transitions[1], id: 'completion.lost', toStateId: unknown.id,
    trigger: { ...value.candidate.transitions[1].trigger, outcomeId: 'outcome.lost' } };
  value.candidate.transitions.push(failed);
  value.contract.asyncActions[0].outcomes.push({ id: 'outcome.lost', resultKind: unknown.kind,
    meaning: unknown.visibleMeaning, sourceRefs: [source], publicationEffects: [] });
  external(value, { id: 'unknown.entry', from: 'state.entry', to: unknown.id });
  value.candidate.transitions.at(-1).preserves = ['original-request'];
  const requirement = value.contract.stateRequirements[0];
  requirement.requiredKinds.push(unknown.kind); requirement.preserveOnFailure = ['original-request'];
  requirement.productStateIds.push('product-state.unknown');
  requirement.recoveryRequirements = [{ sourceKind: unknown.kind,
    allowedRecoveryActionContractIds: ['action.connect'], requiredFocusTargetId: 'focus.original-retry',
    allowedReturnKinds: ['success', unknown.kind], requiresAuthorityReconciliation: false }];
  value.contract.productIntent.visibleStateIds.push('product-state.unknown');
  const trace = value.contract.acceptedTrace[0]; trace.productStateIds.push('product-state.unknown');
  trace.orderedStateKinds = ['entry', unknown.kind, 'pending', 'success'];
  trace.triggerTrace = [{ kind: 'external-event', eventContractId: 'contract.unknown.entry', outcomeId: 'outcome.unknown.entry' },
    { kind: 'action-start', asyncActionContractId: 'async.connect' },
    { kind: 'action-completion', startStepIndex: 1, outcomeId: 'outcome.connected' }];
  value.candidate.journeys[0].steps.unshift({ id: 'step.unknown', transitionId: 'unknown.entry' });
  value.candidate.traces[0].stateIds.push(unknown.id);
  value.candidate.traces[0].wireflowNodeIds.push('wireflow.unknown');
  value.candidate.recoveryBranches = [{ sourceStateId: unknown.id, recoveryTransitionId: 'transition.connect',
    recoveryActionCandidateId: 'candidate-action.connect', preserves: ['original-request'],
    focusTargetId: 'focus.original-retry', returnStateId: 'state.success',
    completionPaths: [{ outcomeId: 'outcome.connected', transitionIds: ['transition.connect', 'transition.complete'], returnStateId: 'state.success' },
      { outcomeId: 'outcome.lost', transitionIds: ['transition.connect', failed.id], returnStateId: unknown.id }] }];
  return sealEvidence(value);
}

test('EVT-R01/R03: unknown Retry covers success and lost-reply return without inventing focus or acknowledgement', (t) => {
  const value = recoveryCase();
  const unknown = value.candidate.states.find((state) => state.id === 'state.unknown');
  const bound = bindEventCase(t, value);
  const result = evaluateExperienceCase(validateExperienceCaseValue(value, bound), bound);
  assert.equal(result.disposition, 'ready-for-independent-review');
  assert.equal(value.candidate.authorityAssertions.length, 0);
  const analysis = validateEventCase(value, bound.context);
  assert.ok([...analysis.configs.values()].some((c) => c.stateId === unknown.id && c.live.length === 0));
  const missing = structuredClone(value); missing.candidate.recoveryBranches[0].completionPaths.pop();
  const missingBound = bindEventCase(t, missing);
  rejects(() => validateEventCase(missing, missingBound.context), 'omits conditional');
  const wrongFocus = structuredClone(value); wrongFocus.candidate.recoveryBranches[0].focusTargetId = 'focus.capture-draft';
  const wrongBound = bindEventCase(t, wrongFocus);
  assert.ok(evaluateExperienceCase(validateExperienceCaseValue(wrongFocus, wrongBound), wrongBound)
    .findings.some((f) => f.ruleId === 'ED-STATE-001'));
  const wrongReturn = structuredClone(value);
  wrongReturn.contract.stateRequirements[0].recoveryRequirements[0].allowedReturnKinds = ['success'];
  const returnBound = bindEventCase(t, wrongReturn);
  rejects(() => validateEventCase(wrongReturn, returnBound.context), 'eventual return kind');
});

test('I-01: unlisted recovery loops preserve the original input and owner identity', (t) => {
  const value = recoveryCase();
  external(value, { id: 'pending.observe', from: 'state.pending', to: 'state.pending' });
  value.candidate.transitions.at(-1).preserves = ['original-request'];
  const bound = bindEventCase(t, sealEvidence(value));
  validateEventCase(value, bound.context);
  assert.equal(evaluateExperienceCase(validateExperienceCaseValue(value, bound), bound).disposition,
    'ready-for-independent-review');
  for (const [mutate, message] of [
    [(v) => { v.candidate.transitions.at(-1).preserves = []; }, 'recovery region loses preserved input'],
    [(v) => { v.candidate.eventBindings.at(-1).identityBindings[0].valueRef = 'request.foreign'; },
      'recovery region changes original owner identity'],
    [(v) => { v.candidate.eventBindings.at(-1).identityBindings[0].key = 'other';
      v.contract.externalEvents.at(-1).identityKeys = ['other']; }, 'recovery region changes original owner identity'],
    [(v) => { v.contract.eventSources.push({ ...structuredClone(v.contract.eventSources[0]), id: 'basis.foreign' });
      v.contract.externalEvents.at(-1).sourceContractIds = ['basis.foreign']; },
    'recovery region changes original owner identity'],
  ]) {
    const changed = structuredClone(value); mutate(changed);
    const changedBound = bindEventCase(t, sealEvidence(changed));
    rejects(() => validateEventCase(changed, changedBound.context), message);
  }
});

test('I-01: a reachable unlisted second activation cannot hide inside recovery', (t) => {
  const value = recoveryCase();
  const pending = value.candidate.states.find((state) => state.id === 'state.pending');
  value.candidate.states.push({ ...pending, id: 'pending.extra' });
  value.candidate.traces[0].stateIds.push('pending.extra');
  value.candidate.traces[0].wireflowNodeIds.push('wireflow.extra');
  value.candidate.asyncBindings[0].pendingStateIds.push('pending.extra');
  const owner = structuredClone(value.contract.asyncActions[0]);
  owner.id = 'async.extra'; owner.outcomes = [{ ...owner.outcomes[0], id: 'outcome.extra',
    resultKind: pending.kind, meaning: pending.visibleMeaning }];
  value.contract.asyncActions.push(owner);
  const bound = structuredClone(value.candidate.asyncBindings[0]);
  bound.id = 'binding.extra'; bound.asyncActionContractId = owner.id;
  bound.identityBindings[0].valueRef = 'request.extra'; bound.occurrenceRef = 'execution.extra';
  bound.pendingStateIds = ['pending.extra'];
  value.candidate.asyncBindings.push(bound);
  value.candidate.transitions.push({ ...value.candidate.transitions[0], id: 'extra.start',
    fromStateId: pending.id, toStateId: 'pending.extra',
    trigger: { ...value.candidate.transitions[0].trigger, bindingId: bound.id } },
  { ...value.candidate.transitions[1], id: 'extra.complete', fromStateId: 'pending.extra', toStateId: pending.id,
    trigger: { ...value.candidate.transitions[1].trigger, startTransitionId: 'extra.start',
      occurrenceRef: bound.occurrenceRef, outcomeId: 'outcome.extra' } });
  const context = bindEventCase(t, sealEvidence(value)).context;
  analyzeEventGraph(value);
  rejects(() => validateEventCase(value, context), 'recovery region hides another activation');
});

test('I-01: optional edges after completion remain in the recovery region until exact return', (t) => {
  const value = recoveryCase();
  const success = value.candidate.states.find((state) => state.id === 'state.success');
  const middle = { ...success, id: 'state.settled', kind: 'restored', visibleMeaning: 'Request settled; returning' };
  value.candidate.states.push(middle);
  value.candidate.traces[0].stateIds.push(middle.id);
  value.candidate.traces[0].wireflowNodeIds.push('wireflow.settled');
  value.contract.stateRequirements[0].requiredKinds.push('restored');
  value.candidate.transitions[1].toStateId = middle.id;
  value.contract.asyncActions[0].outcomes[0].resultKind = middle.kind;
  value.contract.asyncActions[0].outcomes[0].meaning = middle.visibleMeaning;
  external(value, { id: 'return', from: middle.id, to: success.id });
  value.candidate.transitions.at(-1).preserves = ['original-request'];
  external(value, { id: 'settled.observe', from: middle.id, to: middle.id });
  value.candidate.transitions.at(-1).preserves = ['original-request'];
  value.candidate.recoveryBranches[0].completionPaths[0].transitionIds.push('return');
  value.candidate.journeys[0].steps.push({ id: 'step.return', transitionId: 'return' });
  value.contract.acceptedTrace[0].triggerTrace.push({
    kind: 'external-event', eventContractId: 'contract.return', outcomeId: 'outcome.return',
  });
  const context = bindEventCase(t, sealEvidence(value)).context;
  validateEventCase(value, context);
  value.candidate.transitions.at(-1).preserves = [];
  const changedContext = bindEventCase(t, sealEvidence(value)).context;
  rejects(() => validateEventCase(value, changedContext), 'recovery region loses preserved input');
});
test('CORR-SOURCE: the singleton has exactly three incoming pairs; its own permission update is not resampled', (t) => {
  const value = correctionCase();
  const bound = bindEventCase(t, value);
  validateExperienceCaseValue(value, bound);
  const analysis = validateEventCase(value, bound.context);
  const pairs = new Set([...analysis.configs.values()].flatMap((config) => {
    const read = config.slots['event:binding.read'];
    return read ? [`${read.channels.task}/${read.channels.permission}`] : [];
  }));
  assert.deepEqual([...pairs].sort(), ['equal-current/equal-current', 'superseded/equal-current', 'superseded/superseded']);
  assert.ok([...analysis.arcs.values()].flat().some((arc) => arc.edgeId === 'edge.read.state.pending.superseded.equal-current'));
  assert.ok([...analysis.configs.values()].some((config) => config.stateId === 'state.success'
    && config.delivery?.rawOutcomeId === 'raw.status' && config.slots['event:binding.read']));
  assert.ok([...analysis.configs.values()].filter((config) => config.delivery?.rawOutcomeId === 'raw.status')
    .every((config) => config.delivery.outcomeId === undefined));
  for (const [key, config] of analysis.configs) for (const arc of analysis.arcs.get(key)) {
    if (!arc.edgeId?.startsWith('edge.read.')) continue;
    const after = analysis.configs.get(arc.target);
    assert.equal(after.slots['event:binding.read'], undefined);
    assert.equal(after.delivery, null);
    assert.deepEqual(after.live, config.live);
  }
  const fourth = structuredClone(value);
  const owner = fourth.contract.externalEvents[0];
  const original = fourth.candidate.transitions.find((edge) => edge.id === 'edge.read.state.entry.equal-current.equal-current');
  const outcome = { ...owner.outcomes.find((item) => item.id === original.trigger.outcomeId), id: 'unattested.fourth',
    publicationEffects: [{ channelId: 'task', effect: 'publish-current' }, { channelId: 'permission', effect: 'retain-current' }] };
  owner.outcomes.push(outcome);
  fourth.candidate.transitions.push({ ...original, id: 'unattested.fourth', trigger: { ...original.trigger,
    outcomeId: outcome.id, publicationConditions: [original.trigger.publicationConditions[0], predicate('superseded')] } });
  validateEventCaseStructure(fourth);
  rejects(() => analyzeEventGraph(fourth), 'inapplicable/unreachable');
});

test('CORR-RAW: domain sampling rejects omitted/ambiguous contextual results and preserves literal presentation', () => {
  const value = correctionCase();
  validateEventCaseStructure(value); analyzeEventGraph(value);
  const missing = structuredClone(value);
  missing.candidate.transitions = missing.candidate.transitions.filter((edge) => edge.id !== 'edge.read.state.success.equal-current.equal-current');
  rejects(() => analyzeEventGraph(missing), 'incomplete raw delivery');
  const duplicate = structuredClone(value);
  duplicate.candidate.transitions.push({ ...duplicate.candidate.transitions.find((edge) =>
    edge.id === 'edge.read.state.success.equal-current.equal-current'), id: 'raw.duplicate' });
  rejects(() => analyzeEventGraph(duplicate), 'ambiguous raw delivery');
  const undeclared = structuredClone(value);
  undeclared.contract.externalEvents[0].outcomes[0].rawOutcomeId = 'raw.fictional';
  rejects(() => validateEventCaseStructure(undeclared), 'raw outcome');
  const forcedPending = structuredClone(value);
  forcedPending.candidate.transitions.find((edge) => edge.id === 'edge.read.state.success.equal-current.equal-current').toStateId = 'state.pending';
  rejects(() => validateEventCaseStructure(forcedPending), 'outcome target kind/meaning');
});

test('CORR-DIAGNOSTIC: current Authorize errors are guarded none; stale errors only retain and settle their own token', () => {
  const value = correctionCase();
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  for (const [key, config] of analysis.configs) for (const arc of analysis.arcs.get(key)) {
    if (arc.edgeId !== 'complete.outcome.error') continue;
    assert.equal(config.slots['transition.connect'].channels.permission, 'equal-current');
    const after = analysis.configs.get(arc.target);
    assert.equal(after.live.length, 0);
    assert.deepEqual(after.slots, Object.fromEntries(Object.entries(config.slots).filter(([id]) => id !== 'transition.connect')));
  }
  assert.ok([...analysis.arcs.values()].flat().some((arc) => arc.edgeId === 'complete.outcome.retained.error'));
  const wrongGuard = structuredClone(value);
  wrongGuard.candidate.transitions.find((edge) => edge.id === 'complete.outcome.error')
    .trigger.publicationConditions[0].epochRelation = 'superseded';
  rejects(() => validateEventCaseStructure(wrongGuard), 'contradicts');
  const noGuard = structuredClone(value);
  delete noGuard.candidate.transitions.find((edge) => edge.id === 'complete.outcome.error').trigger.publicationConditions;
  rejects(() => analyzeEventGraph(noGuard), 'ambiguous raw delivery');
  const errorAdvance = structuredClone(value);
  errorAdvance.candidate.transitions.find((edge) => edge.id === 'complete.outcome.error').trigger.epochAdvances = [{
    channelId: 'task', currentEpochRef: 'task.current', sourceRefs: [eventSource()],
  }];
  rejects(() => validateEventCaseStructure(errorAdvance), 'non-publication epoch advance');
});

test('CORR-IMMEDIATE: capture-free task update is atomic, scope-bound and cannot retire a reader or Authorize', () => {
  const value = correctionCase();
  validateEventCaseStructure(value);
  const analysis = analyzeEventGraph(value);
  assert.ok([...analysis.configs.values()].every((config) => !config.slots['event:binding.task-status']));
  for (const [key, config] of analysis.configs) for (const arc of analysis.arcs.get(key)) {
    if (!arc.edgeId?.startsWith('edge.task.')) continue;
    const after = analysis.configs.get(arc.target);
    assert.deepEqual(after.live, config.live);
    assert.equal(after.delivery, null);
    for (const [id, slot] of Object.entries(config.slots)) {
      assert.equal(after.slots[id].channels.permission, slot.channels.permission);
      if (slot.channels.task) assert.equal(after.slots[id].channels.task, 'superseded');
    }
  }
  for (const [mutate, message] of [
    [(v) => { v.candidate.eventBindings[1].publicationCaptures = [capture('retain', 'task')]; }, 'duplicate capture/advance'],
    [(v) => { v.candidate.eventBindings[1].epochAdvances[0].currentEpochRef = 'task.foreign'; }, 'current epoch references'],
    [(v) => { v.candidate.eventBindings[1].identityBindings[0].key = 'unmatched'; }, 'identity bindings'],
    [(v) => { v.candidate.eventBindings[1].epochAdvances[0].channelId = 'permission'; }, 'advance policy'],
    [(v) => { v.candidate.transitions.find((e) => e.id === 'transition.complete').trigger.epochAdvances.push({
      channelId: 'permission', currentEpochRef: 'permission.current', sourceRefs: [eventSource()],
    }); }, 'duplicate condition/advance'],
  ]) {
    const changed = structuredClone(value); mutate(changed);
    rejects(() => validateEventCaseStructure(changed), message);
  }
});

test('CORR-SHAPE: singular fields are rejected, not decoded; plural channels and effects are exact', () => {
  const value = correctionCase();
  for (const mutate of [
    (v) => { v.contract.asyncActions[0].publicationPolicy = policy(); },
    (v) => { v.candidate.asyncBindings[0].publicationCapture = capture(); },
    (v) => { v.contract.asyncActions[0].outcomes[0].publicationEffect = 'publish-current'; },
    (v) => { v.candidate.transitions[1].trigger.publication = predicate(); },
    (v) => { v.candidate.eventBindings[0].publicationCaptures.push(capture()); },
    (v) => { v.contract.asyncActions[0].outcomes[0].publicationEffects.pop(); },
    (v) => { v.candidate.eventBindings[0].publicationCaptures[0].capturedEpochRef = 'task.current'; },
    (v) => { v.contract.externalEvents[0].rawOutcomes = null; },
    (v) => { v.contract.externalEvents[0].publicationPolicies = null; },
    (v) => { v.contract.externalEvents[0].publicationPolicies = [null]; },
    (v) => { v.contract.externalEvents[1].outcomes[0].publicationEffects[0].effect = 'none'; },
  ]) {
    const changed = structuredClone(value); mutate(changed);
    assert.throws(() => validateEventCaseStructure(changed), (error) => error.code === 'ED-CONTRACT-001');
  }
});

test('CORR-ORDER: source-backed plural channels and raw classes preserve counts and minimum distances under permutations', () => {
  const value = correctionCase();
  const first = analyzeEventGraph(value);
  value.candidate.states.reverse();
  value.candidate.transitions.reverse();
  value.contract.asyncActions[0].publicationPolicies.reverse();
  value.contract.asyncActions[0].outcomes.reverse();
  value.contract.asyncActions[0].rawOutcomes.reverse();
  value.contract.externalEvents[0].publicationPolicies.reverse();
  value.contract.externalEvents[0].rawOutcomes.reverse();
  value.contract.externalEvents[0].outcomes.reverse();
  value.candidate.eventBindings[0].publicationCaptures.reverse();
  for (const edge of value.candidate.transitions) edge.trigger.publicationConditions?.reverse();
  validateEventCaseStructure(value);
  const second = analyzeEventGraph(value);
  assert.equal(second.configurationCount, first.configurationCount);
  assert.deepEqual([...second.stateDistances].sort(), [...first.stateDistances].sort());
});
