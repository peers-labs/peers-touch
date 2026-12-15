"""MAT-T3 synthetic Suite warm-reuse and shared-cache checks.

Domain-neutral Infra tests: every scenario/resource identifier is synthetic.
These tests prove the framework contracts and pure decisions only; they never
run a real build, GUI Gate, Station or login.
"""

from __future__ import annotations

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tooling.acceptance.core.errors import SuiteRuntimeError
from tooling.acceptance.core.execution_budget import digest
from tooling.acceptance.core.execution_cost_ledger import (
    REUSE_DECISION_PROVISION,
    REUSE_DECISION_REUSE,
    REUSE_REASON_IDENTITY_CHANGED,
    REUSE_REASON_NO_WARM_SUITE,
    REUSE_REASON_REPORT_NOT_PROVEN,
    build_cost_ledger,
    build_suite_reuse_key,
    decide_suite_reuse,
    suite_reuse_keys_match,
    suite_reuse_summary,
)
from tooling.acceptance.core.material_executor import execute_plan
from tooling.acceptance.core.suite_runtime import (
    RuntimeReuseContract,
    SuiteRuntimeAction,
    SuiteRuntimeLedger,
    validate_suite_runtime_report,
)
from tooling.acceptance.provisioners.desktop_acceptance_build import (
    DesktopAcceptanceBuild,
)
from tooling.acceptance.provisioners.desktop_build_stages import (
    SHARED_COMPILE_CACHE_ENABLE_ENV,
    SharedCompileCacheConfigError,
    build_identity_environment,
    build_input_key,
    resolve_shared_compile_cache,
    validate_readonly_shared_target,
)


SYNTHETIC_SCENARIOS = ("synthetic-alpha", "synthetic-beta", "synthetic-gamma")
SOURCE_A = "a" * 40
SOURCE_B = "b" * 40

CONTRACT = RuntimeReuseContract.from_dict(
    {
        "scope": "suite",
        "entryCheckId": "synthetic-suite-entry",
        "scenarioIds": list(SYNTHETIC_SCENARIOS),
        "maxProvisioningRuns": 1,
        "maxClientLaunches": 2,
        "minWarmReuseRate": 0.66,
        "requireAttachOnlyScenarios": True,
        "requireReceiverVisibleProof": True,
        "allowClientReplacement": False,
    }
)


def build_valid_suite_report(
    *,
    source_digest: str = SOURCE_A,
    provision_resources: tuple[str, ...] = ("synthetic-runtime",),
) -> dict:
    """Construct a canonical PASS report with preparation fired once."""
    ledger = SuiteRuntimeLedger(
        CONTRACT,
        suite_runtime_id="synthetic-suite-1",
        source_digest=source_digest,
        fixture_epoch="synthetic-fixture-epoch",
    )
    for resource in provision_resources:
        ledger.record(
            SuiteRuntimeAction.PROVISION,
            resource_id=resource,
            duration_seconds=12.0,
        )
    for actor in ("actor-alice", "actor-bob"):
        ledger.record(
            SuiteRuntimeAction.ACCOUNT_PROVISION,
            resource_id=actor,
        )
        ledger.record(
            SuiteRuntimeAction.CLIENT_LAUNCH,
            resource_id=f"client-{actor}",
            duration_seconds=4.0,
        )
        ledger.record(
            SuiteRuntimeAction.LOGIN,
            resource_id=f"client-{actor}",
            duration_seconds=1.0,
        )
    for scenario_id in SYNTHETIC_SCENARIOS:
        ledger.record(
            SuiteRuntimeAction.SCENARIO_START,
            scenario_id=scenario_id,
        )
        ledger.record(
            SuiteRuntimeAction.FIXTURE_RESET,
            scenario_id=scenario_id,
        )
        ledger.record(
            SuiteRuntimeAction.UI_ACTION,
            scenario_id=scenario_id,
            resource_id="synthetic-sender",
        )
        ledger.record(
            SuiteRuntimeAction.RECEIVER_ASSERTION,
            scenario_id=scenario_id,
            resource_id="synthetic-receiver",
        )
        ledger.record(
            SuiteRuntimeAction.SCENARIO_END,
            scenario_id=scenario_id,
        )
    ledger.record(SuiteRuntimeAction.CLEANUP_COMPLETE)
    return ledger.require_valid()


def ready_readiness(_context):
    return {"ready": True, "blockers": [], "summary": "ready"}


def make_suite_plan() -> dict:
    return {
        "schemaVersion": "material-plan/1",
        "items": [
            {
                "requirementId": "req-synthetic-suite",
                "gateIds": ["synthetic-suite-gate"],
                "plannedExecution": True,
                "readiness": {"requestedCapabilities": []},
            }
        ],
    }


class SuiteReuseMetricsTests(unittest.TestCase):
    def test_contract_and_ledger_express_scope_budgets_and_warm_rate(self) -> None:
        report = build_valid_suite_report()
        # The existing validator is the single contract authority.
        validated = validate_suite_runtime_report(
            report, expected_contract=CONTRACT
        )
        self.assertEqual(validated["result"], "PASS")
        metrics = validated["metrics"]
        self.assertEqual(metrics["provisioningRuns"], 1)
        self.assertEqual(metrics["clientLaunches"], 2)
        self.assertEqual(metrics["completedScenarios"], 3)
        self.assertEqual(metrics["warmReuseRate"], 0.666667)

    def test_cost_ledger_reports_suite_reuse_count_and_warm_share(self) -> None:
        report = build_valid_suite_report()
        summary = suite_reuse_summary(report)
        # Three scenarios share one provisioning run -> two warm reuses.
        self.assertEqual(summary["reuseCount"], 2)
        self.assertEqual(summary["coldCount"], 1)
        self.assertEqual(summary["warmShare"], 0.666667)
        self.assertEqual(summary["derivation"], "contract-scenario-equivalent")
        # Every expensive resource is counted once (1 provision + 2 accounts +
        # 2 launches + 2 logins = 7) without inventing attachments.
        self.assertEqual(summary["expensiveResourceCount"], 7)
        self.assertEqual(
            summary["expensiveResourcesByAction"]["provision"], 1
        )

        ledger = build_cost_ledger([], suite_reuse_observations=report)
        section = ledger["suiteReuse"]
        self.assertIsNotNone(section)
        self.assertEqual(section["reuseCount"], 2)
        self.assertEqual(section["warmShare"], 0.666667)
        self.assertEqual(section["suiteCount"], 1)
        self.assertEqual(section["invalid"], [])
        self.assertEqual(section["suites"][0]["suiteRuntimeId"], "synthetic-suite-1")

    def test_row_carried_suite_report_is_aggregated(self) -> None:
        report = build_valid_suite_report()
        ledger = build_cost_ledger(
            [{"gateId": "synthetic-suite-gate", "suiteReuse": report}]
        )
        self.assertEqual(ledger["suiteReuse"]["reuseCount"], 2)

    def test_attachment_observation_counts_resource_level_reuse(self) -> None:
        observation = {
            "suiteRuntimeId": "synthetic-suite-1",
            "sourceDigest": SOURCE_A,
            "resources": [
                {
                    "action": "provision",
                    "resourceId": "synthetic-runtime",
                    "preparations": 1,
                    "attachments": 3,
                },
                {
                    "action": "login",
                    "resourceId": "client-actor-alice",
                    "preparations": 1,
                    "attachments": 3,
                },
            ],
        }
        summary = suite_reuse_summary(None, attachment_observation=observation)
        self.assertEqual(summary["reuseCount"], 4)
        self.assertEqual(summary["coldCount"], 2)
        self.assertEqual(summary["totalServings"], 6)
        self.assertEqual(summary["warmShare"], round(4 / 6, 6))
        self.assertEqual(summary["derivation"], "attachment-observed")

        report = build_valid_suite_report()
        # Matching identity cross-check succeeds.
        suite_reuse_summary(report, attachment_observation=observation)
        # A mismatched observation is rejected, never merged.
        foreign = dict(observation, sourceDigest=SOURCE_B)
        with self.assertRaisesRegex(SuiteRuntimeError, "MISMATCH"):
            suite_reuse_summary(report, attachment_observation=foreign)

    def test_invalid_observation_is_retained_as_typed_invalid(self) -> None:
        ledger = build_cost_ledger([], suite_reuse_observations=[
            {"unrecognized": True},
            "not-a-mapping",
        ])
        section = ledger["suiteReuse"]
        self.assertEqual(len(section["invalid"]), 2)
        self.assertTrue(
            all(item["code"] == "SUITE_REUSE_OBSERVATION_INVALID" for item in section["invalid"])
        )
        self.assertEqual(section["suites"], [])

    def test_no_observations_keeps_legacy_ledger_shape(self) -> None:
        ledger = build_cost_ledger([{"gateId": "g", "timings": {}}])
        self.assertIsNone(ledger["suiteReuse"])

    def test_malformed_report_raises_typed_error(self) -> None:
        with self.assertRaises(SuiteRuntimeError):
            suite_reuse_summary({"contract": {}, "metrics": {}})


class SuiteReuseIdentityTests(unittest.TestCase):
    def test_same_source_identity_allows_warm_reuse(self) -> None:
        identity = {
            "commit": SOURCE_A,
            "workspaceDigest": "sha256:whole",
            "closureDigest": "clean",
            "tools": {"cargo": {"version": "1.90"}},
        }
        input_key = build_input_key(identity)
        key = build_suite_reuse_key(
            source_digest=SOURCE_A,
            fixture_epoch="epoch-1",
            closure_digest="clean",
            build_input_key=input_key,
            entry_check_id="synthetic-suite-entry",
        )
        decision = decide_suite_reuse(current_key=key, recorded_key=dict(key))
        self.assertEqual(decision["decision"], REUSE_DECISION_REUSE)

    def test_source_commit_change_invalidates_reuse(self) -> None:
        key_a = build_suite_reuse_key(
            source_digest=SOURCE_A, fixture_epoch="epoch-1", closure_digest="clean"
        )
        key_b = build_suite_reuse_key(
            source_digest=SOURCE_B, fixture_epoch="epoch-1", closure_digest="clean"
        )
        self.assertFalse(suite_reuse_keys_match(key_a, key_b))
        decision = decide_suite_reuse(current_key=key_b, recorded_key=key_a)
        self.assertEqual(decision["decision"], REUSE_DECISION_PROVISION)
        self.assertEqual(decision["reason"], REUSE_REASON_IDENTITY_CHANGED)

    def test_closure_digest_change_invalidates_reuse(self) -> None:
        key_a = build_suite_reuse_key(
            source_digest=SOURCE_A, fixture_epoch="epoch-1", closure_digest="clean"
        )
        key_b = build_suite_reuse_key(
            source_digest=SOURCE_A,
            fixture_epoch="epoch-1",
            closure_digest="sha256:" + "c" * 64,
        )
        decision = decide_suite_reuse(current_key=key_b, recorded_key=key_a)
        self.assertEqual(decision["reason"], REUSE_REASON_IDENTITY_CHANGED)

    def test_build_input_key_change_invalidates_reuse(self) -> None:
        identity_a = {"commit": SOURCE_A, "tools": {"cargo": {"version": "1.90"}}}
        identity_b = {"commit": SOURCE_A, "tools": {"cargo": {"version": "1.91"}}}
        key_a = build_suite_reuse_key(
            source_digest=SOURCE_A,
            fixture_epoch="epoch-1",
            build_input_key=build_input_key(identity_a),
        )
        key_b = build_suite_reuse_key(
            source_digest=SOURCE_A,
            fixture_epoch="epoch-1",
            build_input_key=build_input_key(identity_b),
        )
        self.assertNotEqual(key_a["buildInputKeyDigest"], key_b["buildInputKeyDigest"])
        decision = decide_suite_reuse(current_key=key_b, recorded_key=key_a)
        self.assertEqual(decision["decision"], REUSE_DECISION_PROVISION)

    def test_workspace_digest_noise_does_not_invalidate_closure_key(self) -> None:
        identity = {"commit": SOURCE_A, "closureDigest": "clean"}
        self.assertEqual(
            build_input_key({**identity, "workspaceDigest": "sha256:one"}),
            build_input_key({**identity, "workspaceDigest": "sha256:two"}),
        )

    def test_missing_record_and_unproven_report_fail_closed(self) -> None:
        key = build_suite_reuse_key(source_digest=SOURCE_A, fixture_epoch="e")
        self.assertEqual(
            decide_suite_reuse(current_key=key)["reason"],
            REUSE_REASON_NO_WARM_SUITE,
        )
        report = build_valid_suite_report()
        matching_key = build_suite_reuse_key(
            source_digest=report["sourceDigest"],
            fixture_epoch=report["fixtureEpoch"],
            entry_check_id=report["contract"]["entryCheckId"],
        )
        report["result"] = "FAIL"
        decision = decide_suite_reuse(
            current_key=matching_key, recorded_report=report
        )
        self.assertEqual(decision["reason"], REUSE_REASON_REPORT_NOT_PROVEN)

    def test_invalid_source_digest_rejected(self) -> None:
        with self.assertRaisesRegex(SuiteRuntimeError, "SUITE_REUSE_IDENTITY_INVALID"):
            build_suite_reuse_key(source_digest="not-a-sha", fixture_epoch="e")


class AttachOnlyEnforcementTests(unittest.TestCase):
    def test_attach_only_scenario_cannot_start_expensive_preparation(self) -> None:
        for action in (
            SuiteRuntimeAction.PROVISION,
            SuiteRuntimeAction.ACCOUNT_PROVISION,
            SuiteRuntimeAction.CLIENT_LAUNCH,
            SuiteRuntimeAction.LOGIN,
        ):
            with self.subTest(action=action.value):
                ledger = SuiteRuntimeLedger(
                    CONTRACT,
                    suite_runtime_id="synthetic-attach",
                    source_digest=SOURCE_A,
                    fixture_epoch="epoch",
                )
                ledger.record(
                    SuiteRuntimeAction.PROVISION,
                    resource_id="synthetic-runtime",
                )
                ledger.record(
                    SuiteRuntimeAction.SCENARIO_START,
                    scenario_id="synthetic-alpha",
                )
                with self.assertRaisesRegex(
                    SuiteRuntimeError, "SCENARIO_OWNED_PROVISIONING"
                ):
                    ledger.record(action, resource_id="late-resource")

    def test_duplicate_expensive_resource_fails_closed(self) -> None:
        ledger = SuiteRuntimeLedger(
            CONTRACT,
            suite_runtime_id="synthetic-dup",
            source_digest=SOURCE_A,
            fixture_epoch="epoch",
        )
        ledger.record(
            SuiteRuntimeAction.CLIENT_LAUNCH, resource_id="client-alice"
        )
        with self.assertRaisesRegex(SuiteRuntimeError, "DUPLICATE_SUITE_RESOURCE"):
            ledger.record(
                SuiteRuntimeAction.CLIENT_LAUNCH, resource_id="client-alice"
            )

    def test_provisioning_budget_exceeded_fails_closed(self) -> None:
        ledger = SuiteRuntimeLedger(
            CONTRACT,
            suite_runtime_id="synthetic-budget",
            source_digest=SOURCE_A,
            fixture_epoch="epoch",
        )
        ledger.record(SuiteRuntimeAction.PROVISION, resource_id="runtime-1")
        ledger.record(SuiteRuntimeAction.PROVISION, resource_id="runtime-2")
        findings = {item["code"] for item in ledger.report()["findings"]}
        self.assertIn("PROVISIONING_BUDGET_EXCEEDED", findings)
        with self.assertRaisesRegex(SuiteRuntimeError, "PROVISIONING_BUDGET_EXCEEDED"):
            ledger.require_valid()

    def test_client_launch_budget_exceeded_fails_closed(self) -> None:
        tight_contract = RuntimeReuseContract.from_dict(
            {**CONTRACT.to_dict(), "maxClientLaunches": 1}
        )
        ledger = SuiteRuntimeLedger(
            tight_contract,
            suite_runtime_id="synthetic-launch-budget",
            source_digest=SOURCE_A,
            fixture_epoch="epoch",
        )
        ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id="client-1")
        ledger.record(SuiteRuntimeAction.CLIENT_LAUNCH, resource_id="client-2")
        findings = {item["code"] for item in ledger.report()["findings"]}
        self.assertIn("CLIENT_LAUNCH_BUDGET_EXCEEDED", findings)


class SharedCompileCacheConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "repo"
        self.root.mkdir()
        self.cache_dir = Path(self.temporary.name) / "shared-sccache"
        self.cache_dir.mkdir()
        self.tools = Path(self.temporary.name) / "tools"
        self.tools.mkdir()
        self.sccache = self.tools / "sccache"
        self.sccache.write_text("#!/bin/sh\nexit 0\n")
        self.sccache.chmod(0o755)

    def test_disabled_by_default_returns_none(self) -> None:
        self.assertIsNone(resolve_shared_compile_cache({}))
        self.assertIsNone(
            resolve_shared_compile_cache({SHARED_COMPILE_CACHE_ENABLE_ENV: "0"})
        )

    def test_sccache_happy_path_builds_concurrent_safe_environment(self) -> None:
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
            "PATH": str(self.tools),
        }
        config = resolve_shared_compile_cache(env, root=self.root)
        self.assertEqual(config["backend"], "sccache")
        self.assertEqual(
            config["environment"]["RUSTC_WRAPPER"], str(self.sccache.resolve())
        )
        self.assertEqual(
            config["environment"]["SCCACHE_DIR"], str(self.cache_dir.resolve())
        )

    def test_missing_sccache_binary_is_typed_failure(self) -> None:
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
            "PATH": str(self.tools),
        }
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_SCCACHE_UNAVAILABLE",
        ):
            resolve_shared_compile_cache(
                env, root=self.root, which=lambda _name: None
            )

    def test_unsupported_backend_is_typed_failure(self) -> None:
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_BACKEND_UNSUPPORTED",
        ):
            resolve_shared_compile_cache(
                {
                    SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
                    "PT_ACCEPTANCE_SHARED_COMPILE_CACHE_BACKEND": "remote-server",
                },
                which=lambda _name: str(self.sccache),
            )

    def test_readonly_target_backend_is_blocked_with_typed_reason(self) -> None:
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_BACKEND_BLOCKED",
        ):
            resolve_shared_compile_cache(
                {
                    SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
                    "PT_ACCEPTANCE_SHARED_COMPILE_CACHE_BACKEND": "readonly-cargo-target",
                },
                which=lambda _name: str(self.sccache),
            )

    def test_unwritable_sccache_dir_is_typed_failure(self) -> None:
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
        }
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_DIR_NOT_WRITABLE",
        ):
            resolve_shared_compile_cache(
                env,
                which=lambda _name: str(self.sccache),
                writable_probe=lambda _path: False,
            )

    def test_cache_path_that_is_a_file_is_typed_failure(self) -> None:
        file_path = self.root / "not-a-dir"
        file_path.write_text("x")
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(file_path),
        }
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_DIR_INVALID",
        ):
            resolve_shared_compile_cache(
                env, which=lambda _name: str(self.sccache)
            )

    def test_rustc_wrapper_conflict_is_typed_failure(self) -> None:
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
            "RUSTC_WRAPPER": "/usr/bin/ccache",
        }
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_COMPILE_CACHE_WRAPPER_CONFLICT",
        ):
            resolve_shared_compile_cache(
                env, which=lambda _name: str(self.sccache)
            )

    def test_writable_shared_cargo_target_is_rejected(self) -> None:
        target = self.root / "shared-target"
        target.mkdir()
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_CARGO_TARGET_WRITABLE_UNSAFE",
        ):
            validate_readonly_shared_target(
                target, writable_probe=lambda _path: True
            )
        # A strict read-only descriptor passes the validator.
        descriptor = validate_readonly_shared_target(
            target, writable_probe=lambda _path: False
        )
        self.assertTrue(descriptor["readOnly"])

    def test_missing_shared_cargo_target_is_invalid(self) -> None:
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_CARGO_TARGET_DIR_INVALID",
        ):
            validate_readonly_shared_target(self.root / "missing-target")

    @unittest.skipIf(os.geteuid() == 0, "read-only bits are not enforced for root")
    def test_real_readonly_directory_is_detected(self) -> None:
        target = self.root / "ro-target"
        target.mkdir()
        target.chmod(0o555)
        try:
            descriptor = validate_readonly_shared_target(target)
            self.assertTrue(descriptor["readOnly"])
        finally:
            target.chmod(0o755)

    def test_shared_target_knob_fails_closed_in_resolver(self) -> None:
        target = self.root / "shared-target"
        target.mkdir()
        env = {
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SHARED_CARGO_TARGET_DIR": str(target),
        }
        with self.assertRaisesRegex(
            SharedCompileCacheConfigError,
            "SHARED_CARGO_TARGET_WRITABLE_UNSAFE",
        ):
            resolve_shared_compile_cache(
                env, writable_probe=lambda _path: True
            )

    def test_cache_env_enters_build_identity_digest(self) -> None:
        base = {
            "PATH": "/usr/bin",
            "RUSTC_WRAPPER": str(self.sccache),
            "SCCACHE_DIR": str(self.cache_dir),
        }
        selected = build_identity_environment(base)
        self.assertIn("RUSTC_WRAPPER", selected)
        self.assertIn("SCCACHE_DIR", selected)
        changed = build_identity_environment(
            {**base, "SCCACHE_DIR": str(self.cache_dir / "other")}
        )
        self.assertNotEqual(digest(selected), digest(changed))

    def test_default_environment_has_no_cache_identity_dimension(self) -> None:
        selected = build_identity_environment({"PATH": "/usr/bin"})
        self.assertNotIn("RUSTC_WRAPPER", selected)
        self.assertNotIn("SCCACHE_DIR", selected)


class DesktopBuildCacheWiringTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "repo"
        self.root.mkdir()
        self.tools = Path(self.temporary.name) / "tools"
        self.tools.mkdir()
        self.sccache = self.tools / "sccache"
        self.sccache.write_text("#!/bin/sh\nexit 0\n")
        self.sccache.chmod(0o755)
        self.cache_dir = Path(self.temporary.name) / "cache"
        self.cache_dir.mkdir()

    def test_default_off_does_not_mutate_build_environment(self) -> None:
        with patch.dict(os.environ, {"PATH": "/usr/bin:/bin"}, clear=True):
            build = DesktopAcceptanceBuild(self.root)
        self.assertIsNone(build.shared_compile_cache)
        self.assertNotIn("RUSTC_WRAPPER", build.environment)
        self.assertNotIn("SCCACHE_DIR", build.environment)

    def test_opt_in_merges_cache_environment(self) -> None:
        environment = {
            "PATH": f"{self.tools}:/usr/bin:/bin",
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
        }
        with patch.dict(os.environ, environment, clear=True):
            build = DesktopAcceptanceBuild(self.root)
        self.assertEqual(build.shared_compile_cache["backend"], "sccache")
        self.assertEqual(
            build.environment["RUSTC_WRAPPER"], str(self.sccache.resolve())
        )
        self.assertEqual(
            build.environment["SCCACHE_DIR"], str(self.cache_dir.resolve())
        )

    def test_misconfiguration_raises_core_typed_error(self) -> None:
        environment = {
            "PATH": "/usr/bin:/bin",
            SHARED_COMPILE_CACHE_ENABLE_ENV: "1",
            "PT_ACCEPTANCE_SCCACHE_DIR": str(self.cache_dir),
        }
        with patch.dict(os.environ, environment, clear=True):
            with self.assertRaisesRegex(
                SuiteRuntimeError,
                "SHARED_COMPILE_CACHE_SCCACHE_UNAVAILABLE",
            ):
                DesktopAcceptanceBuild(self.root)


class MaterialExecutorSuiteReuseTests(unittest.TestCase):
    def test_runner_carried_report_flows_into_cost_ledger(self) -> None:
        report = build_valid_suite_report()

        def runner(_gate_id, _context):
            return {"status": "passed", "suiteReuse": report}

        result = execute_plan(
            make_suite_plan(),
            execute=True,
            runner=runner,
            readiness_runner=ready_readiness,
            clock=lambda: "2026-12-12T00:00:00+00:00",
        )
        row = result["results"][0]
        self.assertEqual(row["suiteReuse"]["suiteRuntimeId"], "synthetic-suite-1")
        section = result["costLedger"]["suiteReuse"]
        self.assertEqual(section["reuseCount"], 2)
        self.assertEqual(section["warmShare"], 0.666667)

    def test_explicit_observations_are_included(self) -> None:
        report = build_valid_suite_report()
        result = execute_plan(
            make_suite_plan(),
            execute=True,
            runner=lambda _g, _c: {"status": "passed"},
            readiness_runner=ready_readiness,
            clock=lambda: "2026-12-12T00:00:00+00:00",
            suite_reuse_observations=[report],
        )
        self.assertEqual(
            result["costLedger"]["suiteReuse"]["suites"][0]["reuseCount"], 2
        )

    def test_invalid_carried_observation_is_a_soft_finding(self) -> None:
        def runner(_gate_id, _context):
            return {"status": "passed", "suiteReuse": {"bogus": True}}

        result = execute_plan(
            make_suite_plan(),
            execute=True,
            runner=runner,
            readiness_runner=ready_readiness,
            clock=lambda: "2026-12-12T00:00:00+00:00",
        )
        self.assertTrue(
            any(
                finding["code"] == "SUITE_REUSE_OBSERVATION_INVALID"
                for finding in result["findings"]
            )
        )
        self.assertIn("SUITE_REUSE_OBSERVATION_INVALID",
                      result["costLedger"]["suiteReuse"]["invalid"][0]["code"])

    def test_dry_run_without_observations_stays_compatible(self) -> None:
        result = execute_plan(
            make_suite_plan(),
            execute=False,
            readiness_runner=ready_readiness,
        )
        self.assertIsNone(result["costLedger"]["suiteReuse"])
        self.assertEqual(result["totals"]["skipped"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
