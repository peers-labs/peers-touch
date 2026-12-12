"""Actual Suite ownership and private production, separate from formal proof.

The enclosing business producer supplies prepare/actions/oracles/cleanup.
Only that producer's Runner may publish Gate proof. A failed Suite never calls
its sealing callback with partial successful observations.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

from .execution_budget import ExecutionBudgetError, digest
from .suite_runtime import RuntimeReuseContract, SuiteRuntimeAction, SuiteRuntimeLedger


IDENTITY_FIELDS = frozenset({
    "sourceDigest", "actor", "client", "station", "generation", "fixtureEpoch",
    "stateEpoch", "keyEpoch", "stepContract",
})


@dataclass(frozen=True)
class PrivateAssertion:
    assertion_id: str
    producer_key: str
    identity_digest: str
    evidence_class: str
    passed: bool
    artifact_refs: tuple[Any, ...]


class SuiteExecution:
    """Hold one runtime; dispatch each compatible Case producer once per attempt."""

    def __init__(
        self, contract: RuntimeReuseContract, *,
        suite_runtime_id: str, source_digest: str, fixture_epoch: str,
        attempt_id: str,
    ) -> None:
        if not isinstance(attempt_id, str) or not attempt_id:
            raise ExecutionBudgetError("Suite requires an explicit attempt identity")
        self.ledger = SuiteRuntimeLedger(
            contract, suite_runtime_id=suite_runtime_id,
            source_digest=source_digest, fixture_epoch=fixture_epoch,
        )
        self.attempt_id = attempt_id
        self._runtime: Any = None
        self._prepared = False
        self._closed = False
        self._failed = False
        self._produced: dict[str, tuple[PrivateAssertion, ...]] = {}
        self._consumers: dict[str, set[str]] = {}
        self._assertions: dict[str, PrivateAssertion] = {}
        self._case_keys: dict[str, str] = {}
        self._cleanup: Callable[[Any], None] | None = None
        self._cleanup_status = "not-run"
        self._sealed = False

    def prepare(self, prepare: Callable[[], Any], cleanup: Callable[[Any], None]) -> Any:
        if self._prepared or self._closed:
            raise ExecutionBudgetError("Suite runtime may be prepared exactly once")
        self._prepared = True
        self._cleanup = cleanup
        self.ledger.record(SuiteRuntimeAction.PROVISION, resource_id=self.ledger.suite_runtime_id)
        try:
            self._runtime = prepare()
        except BaseException:
            self._failed = True
            raise
        return self._runtime

    def _identity(self, identity: Mapping[str, str]) -> str:
        if (
            not isinstance(identity, Mapping) or set(identity) != IDENTITY_FIELDS
            or any(not isinstance(value, str) or not value for value in identity.values())
            or identity["sourceDigest"] != self.ledger.source_digest
            or identity["fixtureEpoch"] != self.ledger.fixture_epoch
        ):
            raise ExecutionBudgetError("private assertion runtime/security identity mismatch")
        return digest(dict(identity))

    def produce(
        self, scenario_id: str, *, consumer_id: str, identity: Mapping[str, str],
        inputs_digest: str, assertion_ids: Sequence[str],
        operation: Callable[[Any], Sequence[Mapping[str, Any]]],
        prerequisites: Sequence[tuple[PrivateAssertion, Mapping[str, str]]] = (),
        required_evidence_class: str = "UI",
    ) -> tuple[PrivateAssertion, ...]:
        if not self._prepared or self._runtime is None or self._closed or self._failed:
            raise ExecutionBudgetError("Case requires a live, qualified Suite runtime")
        if (
            scenario_id not in self.ledger.contract.scenario_ids
            or not consumer_id or not inputs_digest or not required_evidence_class
            or not assertion_ids or len(set(assertion_ids)) != len(assertion_ids)
            or any(not isinstance(value, str) or not value for value in assertion_ids)
        ):
            raise ExecutionBudgetError("Case requires declared scenario, consumer, inputs and assertions")
        identity_digest = self._identity(identity)
        for predecessor, expected_identity in prerequisites:
            # Private results are capabilities, not caller-authored dictionaries.
            # The successor explicitly names the predecessor's full identity;
            # distinct Step/state epochs must not be mistaken for identity drift.
            original = self._assertions.get(predecessor.assertion_id)
            if (
                original is not predecessor or not predecessor.passed
                or predecessor.identity_digest != self._identity(expected_identity)
            ):
                raise ExecutionBudgetError("private prerequisite is foreign, stale or failed")
        producer_key = digest({
            "suiteRuntimeId": self.ledger.suite_runtime_id, "attemptId": self.attempt_id,
            "scenarioId": scenario_id, "identityDigest": identity_digest,
            "inputsDigest": inputs_digest, "assertionIds": list(assertion_ids),
            "evidenceClass": required_evidence_class,
            "prerequisites": [
                {"assertionId": result.assertion_id, "producerKey": result.producer_key,
                 "identityDigest": result.identity_digest}
                for result, _expected in prerequisites
            ],
        })
        if producer_key in self._produced:
            self._consumers[producer_key].add(consumer_id)
            return self._produced[producer_key]
        if scenario_id in self._case_keys:
            raise ExecutionBudgetError("Case identity changed; a new Suite generation is required")
        self._case_keys[scenario_id] = producer_key
        self.ledger.record(SuiteRuntimeAction.SCENARIO_START, scenario_id=scenario_id)
        try:
            observations = operation(self._runtime)
            if (
                not isinstance(observations, (list, tuple))
                or any(not isinstance(value, Mapping) for value in observations)
                or {value.get("assertionId") for value in observations} != set(assertion_ids)
                or len(observations) != len(assertion_ids)
            ):
                raise ExecutionBudgetError("producer did not supply its complete assertion contract")
            results = []
            for observation in observations:
                if (
                    set(observation) != {"assertionId", "passed", "evidenceClass", "artifactRefs"}
                    or observation["passed"] is not True
                    or observation["evidenceClass"] != required_evidence_class
                    or not isinstance(observation["artifactRefs"], (list, tuple))
                    or not observation["artifactRefs"]
                    or observation["assertionId"] in self._assertions
                ):
                    raise ExecutionBudgetError("Case assertion failed or lacks required original evidence")
                results.append(PrivateAssertion(
                    observation["assertionId"], producer_key, identity_digest,
                    observation["evidenceClass"], True, tuple(observation["artifactRefs"]),
                ))
            if required_evidence_class == "UI":
                self.ledger.record(SuiteRuntimeAction.UI_ACTION, scenario_id=scenario_id)
                self.ledger.record(SuiteRuntimeAction.RECEIVER_ASSERTION, scenario_id=scenario_id)
            else:
                self.ledger.record(SuiteRuntimeAction.SUPPORTING_OBSERVATION, scenario_id=scenario_id)
            self.ledger.record(SuiteRuntimeAction.SCENARIO_END, scenario_id=scenario_id)
            produced = tuple(results)
            self._produced[producer_key] = produced
            self._consumers[producer_key] = {consumer_id}
            self._assertions.update({result.assertion_id: result for result in results})
            return produced
        except BaseException:
            self._failed = True
            raise

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if self._cleanup is not None:
                self._cleanup(self._runtime)
            self._cleanup_status = "passed"
            if not self._failed:
                self.ledger.record(SuiteRuntimeAction.CLEANUP_COMPLETE)
        except BaseException:
            self._cleanup_status = "failed"
            self._failed = True
            raise
        finally:
            self._runtime = None

    def seal(self, publish: Callable[[Mapping[str, Any], Sequence[PrivateAssertion]], Any]) -> Any:
        """Invoke the original producer's writer only after complete reverse cleanup."""
        if not self._closed or self._failed or self._cleanup_status != "passed" or self._sealed:
            raise ExecutionBudgetError("failed/incomplete Suite cannot seal successful child results")
        report = self.ledger.require_valid()
        self._sealed = True
        try:
            return publish(report, tuple(self._assertions.values()))
        except BaseException:
            self._failed = True
            raise

    def diagnostics(self) -> dict[str, Any]:
        return {
            "suiteRuntimeId": self.ledger.suite_runtime_id,
            "attemptId": self.attempt_id, "cleanupStatus": self._cleanup_status,
            "state": "FAILED" if self._failed else "CLOSED" if self._closed else "RUNNING",
            "uniqueProducerCount": len(self._produced),
            "consumerCount": sum(len(consumers) for consumers in self._consumers.values()),
            "privateAssertionCount": len(self._assertions),
            "proofStatus": "SUPPORTING" if self._closed and not self._failed else "UNPROVEN",
        }
