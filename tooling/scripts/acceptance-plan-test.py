#!/usr/bin/env python3

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from dataclasses import dataclass
from pathlib import Path
from unittest.mock import patch


SCRIPT = Path(__file__).with_name("acceptance-plan.py")
ROOT = SCRIPT.parents[2]
sys.path.insert(0, str(ROOT))

from tooling.acceptance.core import (
    RUN_GATE_ENV,
    RUN_ID_ENV,
    RUN_WORKSPACE_ENV,
    EvidenceStore,
)
from tooling.acceptance.tests.synthetic_git import synthetic_git_environment
SPEC = importlib.util.spec_from_file_location("acceptance_plan", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"failed to load {SCRIPT}")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
FRAMEWORK_PREREQUISITES = {
    "architecture-module-governance", "architecture-registry-self",
    "architecture-host-contract-self", "agent-integration-framework-self",
    "acceptance-run-static-gate", "acceptance-planner-framework-self",
    "acceptance-validator-framework-self", "acceptance-boundary-framework-self",
    "development-workflow-control-plane",
}


class ChangedPathsTests(unittest.TestCase):
    def test_cli_renders_structural_judgment_without_launch_fields(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "registry.yaml").write_text(json.dumps({"rules": [{
                "id": "synthetic", "when": {"paths": ["synthetic/**"]},
                "require": ["consumer"],
            }]}))
            (root / "gates.yaml").write_text(json.dumps({"gates": {
                "producer": {"command": "false", "tier": "ci-structure"},
                "consumer": {"judgment": "all-prerequisites", "dependsOn": ["producer"],
                             "tier": "ci-structure"},
            }}))
            completed = subprocess.run(
                [sys.executable, str(SCRIPT), "--root", str(root),
                 "--changed-file", "synthetic/example", "--output", str(root / "plan.json")],
                cwd=ROOT, capture_output=True, text=True, timeout=15,
            )
            self.assertEqual(completed.returncode, 0, completed.stdout + completed.stderr)
            self.assertIn("judge immutable prerequisite proofs", completed.stdout)
            projection = json.loads((root / "plan.json").read_text())
            self.assertEqual([gate["id"] for gate in projection["selected_gates"]],
                             ["producer", "consumer"])

    def test_make_entrypoints_default_to_external_evidence_store(self) -> None:
        makefile = (
            ROOT / "tooling" / "make" / "acceptance.mk"
        ).read_text(encoding="utf-8")

        self.assertNotIn(
            "tooling/acceptance/reports/latest-plan.json",
            makefile,
        )
        self.assertIn(
            'ACCEPTANCE_PLAN_OUTPUT_ARG = $(if $(ACCEPTANCE_PLAN),--output "$(ACCEPTANCE_PLAN)",)',
            makefile,
        )
        self.assertIn(
            'acceptance-plan.py --root tooling/acceptance $(ACCEPTANCE_RANGE_ARG)',
            makefile,
        )
        self.assertNotIn("--active-plan", makefile)
        self.assertIn(
            'ACCEPTANCE_RUN_PLAN_ARG = $(if $(PLAN),--plan "$(PLAN)",$(if $(ACCEPTANCE_PLAN),--plan "$(ACCEPTANCE_PLAN)",))',
            makefile,
        )

    def test_formal_plan_schedules_closure_without_running_full_candidates(
        self,
    ) -> None:
        with (
            patch.dict(os.environ, synthetic_git_environment(), clear=True),
            tempfile.TemporaryDirectory() as tmp,
        ):
            root = Path(tmp)
            subprocess.run(["git", "init"], cwd=root, check=True, capture_output=True)
            (root / "src").mkdir()
            (root / "src/example.py").write_text("original\n")
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run([
                "git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
                "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
                "commit", "-m", "fixture",
            ], cwd=root, check=True, capture_output=True)
            baseline = subprocess.run(
                ["git", "rev-parse", "HEAD"], cwd=root, check=True, capture_output=True, text=True,
            ).stdout.strip()
            acceptance = root / "acceptance"
            acceptance.mkdir()
            (acceptance / "registry.yaml").write_text(
                json.dumps(
                    {
                        "rules": [
                            {
                                "id": "feature",
                                "features": ["feature"],
                                "when": {"paths": ["src/**"]},
                                "require": ["cheap-gate", "runtime-gate"],
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (acceptance / "gates.yaml").write_text(
                json.dumps(
                    {
                        "gates": {
                            "cheap-gate": {
                                "command": "cheap",
                                "tier": "ci-cheap",
                            },
                            "runtime-gate": {
                                "command": "runtime",
                                "tier": "env-evidence",
                            },
                        }
                    }
                ),
                encoding="utf-8",
            )
            subprocess.run(["git", "add", "."], cwd=root, check=True)
            subprocess.run([
                "git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
                "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
                "commit", "-m", "catalog",
            ], cwd=root, check=True, capture_output=True)
            baseline = subprocess.run(
                ["git", "rev-parse", "HEAD"], cwd=root, check=True, capture_output=True, text=True,
            ).stdout.strip()
            (root / ".gitignore").write_text("plan.md\nprojection.json\n.gitignore\n")
            execution_plan = root / "plan.md"
            execution_plan.write_text(
                f"""# Plan

> **Status**: active, approved for execution
> **Branch**: `feat/example`
> **Workspace ID**: `{'1' * 16}`
> **Initial HEAD**: `{baseline}`

## Acceptance Execution

```json
{{
  "closures": {{"C1": ["cheap-gate"]}},
  "completion": ["cheap-gate"],
  "full": ["cheap-gate", "runtime-gate"]
}}
```

## Implementation Status

| Closure | Status |
|---|---|
| C1 | in progress |
""",
                encoding="utf-8",
            )
            output = root / "projection.json"
            (root / "src/example.py").write_text("changed\n")
            with patch.object(MODULE, "REPO_ROOT", root), patch.object(
                sys, "argv", [str(SCRIPT), "--root", str(acceptance),
                              "--execution-plan", str(execution_plan), "--output", str(output)],
            ):
                result_code = MODULE.main()
            self.assertEqual(result_code, 0)
            projection = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(projection["candidate_gates"], ["cheap-gate", "runtime-gate"])
            self.assertEqual(
                [gate["id"] for gate in projection["selected_gates"]], ["cheap-gate"],
            )
            self.assertEqual(projection["execution"]["mode"], "closure")

    def test_modes_require_explicit_formal_plan(self) -> None:
        for mode in ("--full", "--completion"):
            result = subprocess.run(
                [
                    sys.executable, str(SCRIPT), mode,
                ],
                cwd=ROOT,
                capture_output=True,
                text=True,
            )

            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertIn("EXECUTION_PLAN_INPUT_REQUIRED", result.stderr)

    def test_head_includes_untracked_files(self) -> None:
        responses = [
            subprocess.CompletedProcess(
                args=["git", "diff"],
                returncode=0,
                stdout="tracked.py\n",
                stderr="",
            ),
            subprocess.CompletedProcess(
                args=["git", "ls-files"],
                returncode=0,
                stdout="new.py\n",
                stderr="",
            ),
        ]
        with patch.object(MODULE.subprocess, "run", side_effect=responses):
            self.assertEqual(
                MODULE.changed_paths("HEAD"),
                ["new.py", "tracked.py"],
            )

    def test_explicit_range_excludes_worktree_untracked_files(self) -> None:
        response = subprocess.CompletedProcess(
            args=["git", "diff"],
            returncode=0,
            stdout="committed.py\n",
            stderr="",
        )
        with patch.object(MODULE.subprocess, "run", return_value=response) as run:
            self.assertEqual(
                MODULE.changed_paths("main...HEAD"),
                ["committed.py"],
            )
            run.assert_called_once()

    def test_gate_catalog_diff_returns_only_changed_gate_ids(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            acceptance = Path(tmp) / "acceptance"
            acceptance.mkdir()
            (acceptance / "gates.yaml").write_text(
                json.dumps(
                    {
                        "gates": {
                            "changed-gate": {"command": "new"},
                            "stable-gate": {"command": "stable"},
                        }
                    }
                ),
                encoding="utf-8",
            )
            baseline = subprocess.CompletedProcess(
                args=["git", "show"],
                returncode=0,
                stdout=json.dumps(
                    {
                        "gates": {
                            "changed-gate": {"command": "old"},
                            "stable-gate": {"command": "stable"},
                        }
                    }
                ),
                stderr="",
            )
            with patch.object(
                MODULE.subprocess,
                "run",
                return_value=baseline,
            ):
                self.assertEqual(
                    MODULE.changed_gate_ids(acceptance, "a" * 40),
                    ["changed-gate"],
                )

    def test_gate_catalog_change_does_not_expand_exact_file_rules(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            acceptance = Path(tmp) / "acceptance"
            acceptance.mkdir()
            (acceptance / "registry.yaml").write_text(
                json.dumps(
                    {
                        "rules": [
                            {
                                "id": "business-domain",
                                "features": ["business"],
                                "when": {"paths": ["acceptance/gates.yaml"]},
                                "require": ["unrelated-business-gate"],
                            },
                            {
                                "id": "acceptance-infra",
                                "features": ["acceptance-infra"],
                                "when": {"paths": ["acceptance/**"]},
                                "require": ["infra-self-validation"],
                            },
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (acceptance / "gates.yaml").write_text(
                json.dumps(
                    {
                        "gates": {
                            "changed-gate": {"command": "changed"},
                            "infra-self-validation": {"command": "infra"},
                            "unrelated-business-gate": {"command": "business"},
                        }
                    }
                ),
                encoding="utf-8",
            )

            result = MODULE.plan(
                acceptance,
                ["acceptance/gates.yaml"],
                catalog_changed_gate_ids=["changed-gate"],
            )

            self.assertEqual(
                {gate["id"] for gate in result["selected_gates"]},
                {"changed-gate", "infra-self-validation"},
            )
            self.assertNotIn(
                "unrelated-business-gate",
                {gate["id"] for gate in result["selected_gates"]},
            )

    def test_self_check_uses_dedicated_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = EvidenceStore(Path(tmp) / "artifacts", worktree=ROOT)
            self_run = store.begin_run("acceptance-plan-self", source={})
            with patch.dict(os.environ, self_run.subprocess_environment({}), clear=False):
                self.assertEqual(
                    MODULE.default_output_path(True),
                    self_run.run_dir / "reports" / "acceptance-plan-self.json",
                )
            self_run.close()

            plan_run = store.begin_run("acceptance-plan", source={})
            with patch.dict(os.environ, plan_run.subprocess_environment({}), clear=False):
                self.assertEqual(
                    MODULE.default_output_path(False),
                    plan_run.run_dir / "reports" / "plan.json",
                )
            plan_run.close()

    def test_self_check_does_not_overwrite_latest_plan(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            acceptance = root / "acceptance"
            acceptance.mkdir()
            (acceptance / "registry.yaml").write_text(
                '{"version": 1, "rules": []}',
                encoding="utf-8",
            )
            (acceptance / "gates.yaml").write_text(
                '{"version": 1, "gates": {}}',
                encoding="utf-8",
            )
            artifacts = root / "artifacts"
            environment = os.environ.copy()
            for variable in (
                RUN_WORKSPACE_ENV,
                RUN_GATE_ENV,
                RUN_ID_ENV,
            ):
                environment.pop(variable, None)
            environment["PT_ACCEPTANCE_ARTIFACT_ROOT"] = str(artifacts)
            for extra in ([], ["--self-check"]):
                subprocess.run(
                    [
                        sys.executable,
                        str(SCRIPT),
                        "--root",
                        str(acceptance),
                        *extra,
                        "--changed-file",
                        "example.py",
                    ],
                    cwd=ROOT,
                    env=environment,
                    check=True,
                    capture_output=True,
                    text=True,
                )
            store = EvidenceStore(artifacts, worktree=ROOT)
            normal = store.latest("acceptance-plan")
            self_check = store.latest("acceptance-plan-self")
            self.assertNotEqual(normal["runId"], self_check["runId"])
            self.assertEqual(
                set(normal["artifacts"]),
                {"plan"},
            )
            self.assertEqual(
                set(self_check["artifacts"]),
                {"plan"},
            )


class BehaviorRuleTests(unittest.TestCase):
    def test_split_mobile_chat_components_retain_product_mapping(self) -> None:
        for name in ("MobileChatComposer.tsx", "ChatOverlayHost.tsx"):
            projection = MODULE.plan(
                ROOT / "tooling/acceptance", [f"apps/mobile/src/pages/chat/{name}"],
            )
            self.assertIn(
                "mobile-simulator-chat-contacts-e2e",
                {gate["id"] for gate in projection["selected_gates"]},
            )
            self.assertEqual(projection["unmapped_product_paths"], [])

    def test_swift_resource_script_has_only_packaging_scope(self) -> None:
        projection = MODULE.plan(ROOT / "tooling/acceptance", [
            "apps/mobile/src-tauri/gen/apple/scripts/copy-swift-resources.mjs",
        ])
        self.assertEqual(
            [gate["id"] for gate in projection["selected_gates"]],
            ["mobile-swift-resource-packaging-source"],
        )
        self.assertEqual(projection["impacted_features"], ["mobile-swift-resource-packaging"])
        self.assertEqual(projection["unmapped_product_paths"], [])
        capability = MODULE.load_json_yaml(
            ROOT / "tooling/acceptance/capabilities/mobile-swift-resource-packaging.yaml",
        )["capabilities"][0]
        feature = MODULE.load_json_yaml(
            ROOT / "tooling/acceptance/features/mobile-swift-resource-packaging.yaml",
        )
        self.assertEqual(capability["required_gates"], feature["required_gates"])
        self.assertEqual(capability["evidence"]["proven_by"], feature["required_gates"])
        self.assertEqual(capability["features"], [feature["id"]])
        for path in (
            "apps/mobile/src-tauri/gen/apple/Sources/peers-touch-mobile/main.mm",
            "apps/mobile/src-tauri/gen/apple/peers-touch-mobile.xcodeproj/project.pbxproj",
            "apps/mobile/src-tauri/gen/apple/peers-touch-mobile_iOS/Info.plist",
        ):
            projection = MODULE.plan(ROOT / "tooling/acceptance", [path])
            self.assertIn(
                "mobile-simulator-platform-e2e",
                {gate["id"] for gate in projection["selected_gates"]},
            )

    def selected_ids(self, path: str) -> set[str]:
        result = MODULE.plan(ROOT / "tooling" / "acceptance", [path])
        return {gate["id"] for gate in result["selected_gates"]}

    def test_oauth_sources_select_business_and_governance_gates(self) -> None:
        expected = {
            "oauth-login-broker-durable-login",
            "oauth-login-broker-refresh-idempotency",
            "oauth-login-broker-key-rotation",
            "oauth-login-broker-operator",
            "oauth-login-broker-architecture",
            "oauth-login-broker-contract",
        }
        for path in (
            "apps/oauth2-client/internal/bootstrap/container.go",
            "docs/architecture/domains/identity/oauth-login-broker/design.md",
        ):
            with self.subTest(path=path):
                self.assertTrue(expected.issubset(self.selected_ids(path)))

    def test_acceptance_tooling_selects_all_self_validation_gates(self) -> None:
        expected = FRAMEWORK_PREREQUISITES | {
            "acceptance-plan-self",
            "acceptance-infra-validation",
            "acceptance-workflow-contract",
            "acceptance-runtime-provisioning-self",
        }
        self.assertTrue(
            expected.issubset(
                self.selected_ids(
                    "tooling/acceptance/provisioners/oauth2_client_local.py"
                )
            )
        )
        self.assertEqual(
            expected,
            self.selected_ids(
                "tooling/acceptance/provisioners/__init__.py"
            ),
        )

    def test_gate_catalog_path_does_not_select_oauth_product_gates(self) -> None:
        oauth_gates = {
            "oauth-login-broker-handoff-contract",
            "oauth-login-broker-provider-identity",
            "oauth-login-broker-architecture",
            "oauth-login-broker-contract",
        }
        selected = self.selected_ids("tooling/acceptance/gates.yaml")
        self.assertTrue(oauth_gates.isdisjoint(selected))

    def test_message_publishing_change_range_selects_only_bounded_closure(
        self,
    ) -> None:
        paths = [
            "model/domain/chat/publishing.proto",
            "apps/station/app/subserver/conversation/application/publishing/service_test.go",
            "apps/station/app/subserver/conversation/production_publishing_test.go",
            "apps/station/app/subserver/bot/application/registry/service_test.go",
            "packages/messaging-core/tests/service_plaintext_processor_test.rs",
            "apps/desktop/src/components/chat/message/serviceEventAggregation.test.ts",
            "apps/desktop/src/store/socialChat.conversationProjection.test.ts",
            "apps/desktop/src/acceptance/message_publishing/harness.ts",
            "tooling/acceptance/features/chat-message-publishing.yaml",
            "tooling/acceptance/gates/chat/message_publishing_contract_test.py",
            "tooling/acceptance/gates/chat/message_publishing_native_e2e.py",
            "tooling/acceptance/provisioners/home_station.py",
            "tooling/acceptance/tests/test_provisioner_runtime.py",
            "tooling/scripts/acceptance-plan-test.py",
            "tooling/acceptance/capabilities/chat.yaml",
            "tooling/acceptance/domains/chat.yaml",
            "tooling/acceptance/registry.yaml",
        ]
        projection = MODULE.plan(ROOT / "tooling" / "acceptance", paths)
        self.assertEqual(
            {gate["id"] for gate in projection["selected_gates"]},
            {
                "acceptance-plan-self",
                "acceptance-infra-validation",
                "acceptance-runtime-provisioning-self",
                "acceptance-workflow-contract",
                "proto-build",
                "station-api-ownership",
                "station-messaging-unit",
                "messaging-platform-contract",
                "desktop-check",
                "chat-message-publishing-native-e2e",
                "unified-client-messaging-core-contract",
                "messaging-owner-hard-cut-zero",
                "unified-client-messaging-e2e",
            } | FRAMEWORK_PREREQUISITES,
        )

    def test_message_publishing_narrowing_preserves_existing_chat_owners(
        self,
    ) -> None:
        cases = {
            "apps/station/app/subserver/conversation/application/command/service.go": {
                "chat-lifecycle-tree-zero-reference-e2e",
                "chat-lifecycle-direct-e2e",
                "chat-native-interactions-e2e",
            },
            "apps/desktop/src/components/chat/message/ChatMessageRow.tsx": {
                "chat-lifecycle-tree-zero-reference-e2e",
                "chat-native-interactions-e2e",
                "chat-native-two-client-e2e",
            },
            "packages/messaging-core/src/inbox/direct.rs": {
                "chat-lifecycle-tree-zero-reference-e2e",
            },
            "tooling/acceptance/gates/chat/native_two_client_runner.py": {
                "chat-lifecycle-tree-zero-reference-e2e",
                "chat-native-two-client-e2e",
            },
            "model/domain/chat/storage.proto": {
                "chat-storage-delete-reclaim-e2e",
                "chat-storage-dead-contract-zero-e2e",
            },
            "tooling/acceptance/features/chat-mixed-client-convergence.yaml": {
                "chat-lifecycle-mixed-client-same-station-e2e",
                "chat-lifecycle-mixed-client-cross-station-e2e",
            },
            "tooling/acceptance/gates/agent/native_agent_runner_test.py": {
                "agent-minimum-usable-chat-native-e2e",
                "agent-core-lifecycle-native-e2e",
            },
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                self.assertTrue(expected.issubset(self.selected_ids(path)))

    def test_rejects_duplicate_behavior_rule_authority_keys(self) -> None:
        cases = (
            '"when":{"paths":["src/**"]},"when":{"paths":[]}',
            '"features":["feature"],"features":[]',
            '"require":["must-run"],"require":[]',
        )
        for duplicate_fields in cases:
            with self.subTest(duplicate_fields=duplicate_fields):
                with tempfile.TemporaryDirectory() as temp_dir:
                    root = Path(temp_dir)
                    behavior_dir = root / "behavior-rules"
                    behavior_dir.mkdir()
                    (behavior_dir / "rule.yaml").write_text(
                        '{"rules":[{"id":"rule",'
                        f"{duplicate_fields}"
                        "}]}",
                        encoding="utf-8",
                    )
                    with self.assertRaisesRegex(ValueError, "duplicate key"):
                        MODULE.load_behavior_rules(root)

    def test_portable_direct_receipt_owner_selects_native_two_client(self) -> None:
        selected = self.selected_ids(
            "packages/messaging-core/src/inbox/direct.rs"
        )
        self.assertIn("chat-native-two-client-e2e", selected)

    def test_prekey_owner_selects_native_two_client(self) -> None:
        selected = self.selected_ids(
            "apps/desktop/src-tauri/src/messaging/prekeys.rs"
        )
        self.assertIn("chat-native-current-profile-two-client-e2e", selected)
        self.assertIn("chat-native-two-client-e2e", selected)

    def test_friend_request_owners_select_native_onboarding(self) -> None:
        for path in (
            "apps/desktop/src-tauri/src/interface/tauri_commands/social.rs",
            "apps/station/app/subserver/social/domain/"
            "federated_friend_request.go",
            "apps/station/app/subserver/social/infrastructure/"
            "federated_friend_request_store.go",
        ):
            with self.subTest(path=path):
                selected = self.selected_ids(path)
                self.assertIn(
                    "chat-lifecycle-onboarding-e2e",
                    selected,
                )

    def test_agent_tool_surfaces_select_governed_tool_and_foundation_gates(
        self,
    ) -> None:
        for path in (
            "apps/desktop/src/components/messages/AssistantMessage.tsx",
            "apps/desktop/src/components/messages/actions/types.ts",
            "apps/desktop/src/store/streaming/handler.ts",
        ):
            with self.subTest(path=path):
                selected = self.selected_ids(path)
                self.assertIn("agent-v2-governed-tool-loop-e2e", selected)

        selected = self.selected_ids(
            "apps/desktop/src/store/streaming/handler.ts"
        )
        self.assertIn("agent-v2-kernel-foundation-e2e", selected)

    def test_proto_only_change_does_not_select_native_two_client(self) -> None:
        selected = self.selected_ids("model/domain/chat/receipt.proto")
        self.assertIn("station-api-ownership", selected)
        self.assertNotIn("chat-native-two-client-e2e", selected)

    def test_station_chat_change_selects_api_ownership(self) -> None:
        selected = self.selected_ids(
            "apps/station/app/subserver/conversation/production_http.go"
        )
        self.assertIn("station-api-ownership", selected)

    def test_gateway_only_handler_selects_no_desktop_product_gate(self) -> None:
        selected = self.selected_ids(
            "apps/desktop/src-tauri/src/interface/http_gateway/handler.rs"
        )
        self.assertEqual(selected, set())

    def test_desktop_shell_tray_selects_only_its_native_gate(self) -> None:
        for path in (
            "apps/desktop/src-tauri/src/application/tray/mod.rs",
            "apps/desktop/src-tauri/icons/tray-icon-macos.png",
        ):
            with self.subTest(path=path):
                self.assertEqual(
                    self.selected_ids(path),
                    {"desktop-shell-tray-e2e"},
                )

    def test_mobile_social_gateway_selects_chat_and_contacts_gates(self) -> None:
        selected = self.selected_ids(
            "apps/mobile/src/services/gateways/socialGateway.ts"
        )
        self.assertEqual(
            selected,
            {
                # Master-era native mobile gates (#141 carryover) govern the
                # shared social gateway alongside the simulator journeys.
                "mobile-social-android-native",
                "mobile-social-facade-contract",
                "mobile-social-ios-native",
                "mobile-social-search-profile-native",
                "mobile-simulator-social-convergence-e2e",
                "mobile-simulator-chat-contacts-e2e",
            },
        )

    def test_mobile_shared_projection_owners_select_all_social_gates(self) -> None:
        expected = {
            "mobile-simulator-social-convergence-e2e",
            "mobile-simulator-chat-contacts-e2e",
            "mobile-simulator-moments-e2e",
            "mobile-simulator-settings-e2e",
            # Native platform gates ride the shared projection owners.
            "mobile-social-android-native",
            "mobile-social-facade-contract",
            "mobile-social-ios-native",
        }
        for path in (
            "apps/mobile/src/runtimes/socialEventIngress.ts",
            "apps/mobile/src/runtimes/socialProjectionRuntime.ts",
        ):
            with self.subTest(path=path):
                self.assertEqual(expected, self.selected_ids(path))

        runtime_registry_gates = self.selected_ids(
            "apps/mobile/src/runtimes/runtimeRegistry.ts"
        )
        self.assertTrue(expected.issubset(runtime_registry_gates))

    def test_mobile_domain_projection_owners_select_targeted_social_gates(
        self,
    ) -> None:
        self.assertEqual(
            {
                "mobile-simulator-social-convergence-e2e",
                "mobile-simulator-moments-e2e",
            },
            self.selected_ids(
                "apps/mobile/src/runtimes/momentsProjectionDescriptor.ts"
            ),
        )
        self.assertEqual(
            {
                "mobile-simulator-social-convergence-e2e",
                "mobile-simulator-settings-e2e",
            },
            self.selected_ids(
                "apps/mobile/src/runtimes/profileProjectionDescriptor.ts"
            ),
        )

    def test_mobile_command_callers_select_recovery_and_product_gates(
        self,
    ) -> None:
        recovery_gates = {
            "mobile-contract-static",
            "mobile-hard-cut-static",
            "mobile-simulator-recovery-e2e",
            "mobile-simulator-recovery-ui-e2e",
        }
        chat_contact_gates = {
            "mobile-simulator-social-convergence-e2e",
            "mobile-simulator-chat-contacts-e2e",
        }
        moment_gates = {
            "mobile-simulator-social-convergence-e2e",
            "mobile-simulator-moments-e2e",
        }

        for path in (
            "apps/mobile/src/features/chat/chatCommands.ts",
            "apps/mobile/src/features/social/contactCommands.ts",
        ):
            with self.subTest(path=path):
                selected = self.selected_ids(path)
                self.assertTrue(recovery_gates.issubset(selected))
                self.assertTrue(chat_contact_gates.issubset(selected))

        selected = self.selected_ids(
            "apps/mobile/src/pages/moments/MomentCommentsSection.tsx"
        )
        self.assertTrue(recovery_gates.issubset(selected))
        self.assertTrue(moment_gates.issubset(selected))

    def test_mobile_simulator_provisioner_selects_runtime_lifecycle(self) -> None:
        selected = self.selected_ids(
            "tooling/acceptance/provisioners/mobile_simulator.py"
        )
        self.assertIn(
            "mobile-simulator-runtime-lifecycle-e2e",
            selected,
        )

    def test_shared_simulator_self_tests_select_only_framework_obligations(self) -> None:
        for path in (
            "tooling/acceptance/tests/test_mobile_simulator_provisioner.py",
            "tooling/acceptance/provisioners/__init__.py",
        ):
            with self.subTest(path=path):
                projection = MODULE.plan(ROOT / "tooling/acceptance", [path])
                selected = {gate["id"] for gate in projection["selected_gates"]}
                self.assertIn("acceptance-runtime-provisioning-self", selected)
                self.assertTrue(all(
                    gate.get("environment", "local") == "local"
                    for gate in projection["selected_gates"]
                ), selected)

    def test_mobile_shell_checker_selects_static_proof_and_preserves_product_impact(self) -> None:
        for path in (
            "apps/mobile/scripts/check-mobile-shell-contracts.py",
            "apps/mobile/scripts/check_mobile_shell_contracts_test.py",
            "tooling/acceptance/gates/mobile/contract_static.py",
        ):
            with self.subTest(path=path):
                projection = MODULE.plan(ROOT / "tooling/acceptance", [path])
                selected = {gate["id"] for gate in projection["selected_gates"]}
                self.assertTrue({"mobile-contract-static", "mobile-hard-cut-static"} <= selected)
                self.assertTrue(all(
                    gate.get("environment", "local") == "local"
                    for gate in projection["selected_gates"]
                ), selected)
                plan = MODULE.plan(ROOT / "tooling/acceptance",
                    ["tooling/acceptance/tests/test_mobile_simulator_provisioner.py",
                     path, "tooling/acceptance/provisioners/mobile_simulator.py"],
                )
                mixed = {gate["id"] for gate in plan["selected_gates"]}
                self.assertIn("mobile-simulator-runtime-lifecycle-e2e", mixed)
                self.assertIn("chat-lifecycle-mixed-client-same-station-e2e", mixed)

    def test_mobile_station_runtime_selects_station_lifecycle_proof(self) -> None:
        selected = self.selected_ids(
            "apps/mobile/src/runtimes/stationRuntime.ts"
        )
        self.assertIn("mobile-contract-static", selected)
        self.assertIn("mobile-simulator-runtime-lifecycle-e2e", selected)
        self.assertIn("mobile-simulator-station-lifecycle-e2e", selected)
        self.assertNotIn("mobile-native-lifecycle-e2e", selected)

    def test_concrete_simulator_journey_sources_retain_native_proof(self) -> None:
        expectations = {
            "simulator_e2e.py": {
                "mobile-simulator-access-e2e", "mobile-simulator-runtime-lifecycle-e2e",
                "mobile-simulator-platform-e2e",
            },
            "simulator_access_e2e.py": {"mobile-simulator-access-e2e"},
            "simulator_lifecycle_e2e.py": {"mobile-simulator-runtime-lifecycle-e2e"},
        }
        for name, required in expectations.items():
            with self.subTest(path=name):
                selected = self.selected_ids(f"tooling/acceptance/gates/mobile/{name}")
                self.assertTrue(required <= selected, selected)
                projection = MODULE.plan(ROOT / "tooling/acceptance", [
                    "tooling/acceptance/tests/test_mobile_simulator_provisioner.py",
                    f"tooling/acceptance/gates/mobile/{name}",
                ])
                self.assertTrue(required <= {
                    gate["id"] for gate in projection["selected_gates"]
                })

    def test_mobile_service_bindings_select_all_runtime_consumers(self) -> None:
        selected = self.selected_ids(
            "tooling/acceptance/provisioners/mobile_service_bindings.py"
        )
        self.assertNotIn("mobile-native-access-e2e", selected)
        self.assertIn("mobile-simulator-station-lifecycle-e2e", selected)
        self.assertIn("mobile-simulator-runtime-lifecycle-e2e", selected)

    def test_acceptance_framework_change_selects_provisioning_self_gate(self) -> None:
        selected = self.selected_ids(
            "tooling/acceptance/core/provisioning.py"
        )
        self.assertIn("acceptance-plan-self", selected)
        self.assertIn("acceptance-runtime-provisioning-self", selected)

    def test_agent_replay_and_identity_owners_select_stream_resilience(self) -> None:
        for path in (
            "apps/desktop/src-tauri/src/application/agent_turn/mod.rs",
            "apps/desktop/src/components/messages/AssistantMessage.tsx",
            "apps/desktop/src/components/messages/ThinkingBlock.tsx",
            "apps/desktop/src/kernel/identityRuntime.ts",
            "apps/desktop/src/services/identityHandlers.ts",
            "apps/desktop/src/store/chatOperationEvent.test.ts",
        ):
            with self.subTest(path=path):
                self.assertIn(
                    "agent-stream-resilience-e2e",
                    self.selected_ids(path),
                )

    def test_shared_agent_native_runner_selects_implemented_journeys(self) -> None:
        selected = self.selected_ids(
            "tooling/acceptance/gates/agent/native_agent_runner.py"
        )
        self.assertIn("agent-stream-resilience-e2e", selected)
        self.assertIn("agent-attachment-e2e", selected)

    def test_shared_home_station_change_selects_only_infra_contracts(self) -> None:
        selected = self.selected_ids(
            "tooling/acceptance/provisioners/home_station.py"
        )
        self.assertEqual(
            selected,
            {
                "acceptance-plan-self",
                "acceptance-infra-validation",
                "acceptance-runtime-provisioning-self",
                "acceptance-workflow-contract",
            } | FRAMEWORK_PREREQUISITES,
        )


class GateLaunchContractTests(unittest.TestCase):
    def test_plan_preserves_context_argv_and_capabilities(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "registry.yaml").write_text(
                json.dumps(
                    {
                        "rules": [
                            {
                                "id": "context-rule",
                                "when": {"paths": ["src/**"]},
                                "require": ["context-gate"],
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (root / "gates.yaml").write_text(
                json.dumps(
                    {
                        "gates": {
                            "context-gate": {
                                "argv": ["python3", "-m", "example.gate"],
                                "ephemeralCapabilities": [
                                    "example.echo",
                                    "example.deny",
                                ],
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )

            result = MODULE.plan(root, ["src/example.py"])

        gate = result["selected_gates"][0]
        self.assertEqual(gate["argv"], ["python3", "-m", "example.gate"])
        self.assertEqual(
            gate["ephemeralCapabilities"],
            ["example.echo", "example.deny"],
        )
        self.assertNotIn("command", gate)

    def test_legacy_command_remains_the_only_launch_form(self) -> None:
        gate = MODULE.planned_gate(
            "legacy-gate",
            {"command": "python3 legacy_gate.py"},
        )

        self.assertEqual(gate["command"], "python3 legacy_gate.py")
        self.assertNotIn("argv", gate)
        self.assertNotIn("ephemeralCapabilities", gate)

    def test_rejects_dual_launch_truth(self) -> None:
        with self.assertRaisesRegex(
            SystemExit,
            "exactly one of command or argv",
        ):
            MODULE.planned_gate(
                "invalid-gate",
                {
                    "command": "python3 legacy_gate.py",
                    "argv": ["python3", "context_gate.py"],
                },
            )

    def test_rejects_command_capability_declaration(self) -> None:
        with self.assertRaisesRegex(
            SystemExit,
            "ephemeralCapabilities requires argv",
        ):
            MODULE.planned_gate(
                "invalid-gate",
                {
                    "command": "python3 legacy_gate.py",
                    "ephemeralCapabilities": ["example.echo"],
                },
            )

    def test_rejects_non_python_context_argv(self) -> None:
        with self.assertRaisesRegex(
            SystemExit,
            "requires a Python module, script, or -c argv",
        ):
            MODULE.planned_gate(
                "invalid-context-gate",
                {
                    "argv": ["node", "gate.js"],
                    "ephemeralCapabilities": ["example.echo"],
                },
            )


class FinalizerPlanningTests(unittest.TestCase):
    @dataclass(frozen=True)
    class Binding:
        config: dict[str, object]

        def plan_config(self) -> dict[str, object]:
            return dict(self.config)

    def test_rejects_duplicate_gate_catalog_keys(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            gates_path = Path(temp_dir) / "gates.yaml"
            gates_path.write_text(
                '{"gates":{"finalizer-gate":{"evidenceFinalizer":{},'
                '"evidenceFinalizer":{}}}}',
                encoding="utf-8",
            )

            with self.assertRaisesRegex(ValueError, "duplicate key"):
                MODULE.load_json_yaml(gates_path)

            gates_path.write_text(
                '{"gates":{"finalizer-gate":{"timeoutSeconds":NaN}}}',
                encoding="utf-8",
            )
            with self.assertRaisesRegex(ValueError, "invalid number"):
                MODULE.load_json_yaml(gates_path)

    def test_selected_gate_preserves_validated_finalizer_config(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "registry.yaml").write_text(
                json.dumps(
                    {
                        "rules": [
                            {
                                "id": "finalizer-rule",
                                "when": {"paths": ["src/**"]},
                                "require": ["finalizer-gate"],
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (root / "gates.yaml").write_text(
                json.dumps(
                    {
                        "gates": {
                            "finalizer-gate": {
                                "command": "true",
                                "evidenceFinalizer": {
                                    "id": "synthetic.finalizer",
                                    "timeoutSeconds": 30,
                                    "inputByteLimit": 4096,
                                },
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )
            binding = self.Binding(
                {
                    "id": "synthetic.finalizer",
                    "timeoutSeconds": 30,
                    "inputByteLimit": 4096,
                }
            )
            with patch.object(
                MODULE,
                "finalizer_bindings",
                return_value={"finalizer-gate": binding},
            ):
                result = MODULE.plan(root, ["src/example.py"])

        self.assertEqual(
            result["selected_gates"][0]["evidenceFinalizer"],
            binding.config,
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
