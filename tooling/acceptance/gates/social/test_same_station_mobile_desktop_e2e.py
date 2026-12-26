from __future__ import annotations

import copy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.core import BlockedError, EnvironmentContract, GateError
from tooling.acceptance.core._paths import ENVIRONMENTS_DIR, REPO_ROOT
from tooling.acceptance.gates.chat.mixed_native_runtime import MixedNativeRuntime
from tooling.acceptance.gates.mobile.simulator_harness_contract import (
    SOCIAL_CROSS_STATION_MIXED_CHILD_HARNESS_ACTIONS,
    SOCIAL_SAME_STATION_MIXED_GATE_ID,
    child_callable_harness_actions,
)
from tooling.acceptance.gates.social.same_station_mobile_desktop_e2e import (
    CLIENT_IDS, Gate, SCENARIO_IDS, require_same_station,
)
from tooling.acceptance.provisioners import get_provisioner


class SameStationSocialContractTest(unittest.TestCase):
    def provisioner(self):
        return get_provisioner(
            EnvironmentContract.from_yaml(ENVIRONMENTS_DIR / "chat-mixed-native.yaml"),
            station_profiles={"station-primary": "fiveArm"},
        )

    def test_scope_and_actions_are_selected_before_fixture_authority(self):
        owner = self.provisioner()
        owner.bind_evidence_run(SimpleNamespace(gate_id=SOCIAL_SAME_STATION_MIXED_GATE_ID))

        def verify_before_fixture_authority(*, budget_seconds: float) -> dict[str, str]:
            self.assertEqual(set(owner.contract.services), {"station-primary"})
            self.assertEqual({client.id for client in owner.contract.clients}, set(CLIENT_IDS))
            self.assertEqual(owner.required_mobile_client_count, 1)
            self.assertEqual(owner.allowed_desktop_client_sets, (frozenset({"desktop-alice"}),))
            self.assertEqual(owner.child_harness_actions, SOCIAL_CROSS_STATION_MIXED_CHILD_HARNESS_ACTIONS)
            return {}

        with (
            patch.object(owner, "_git_workspace_digest", return_value="clean"),
            patch("tooling.acceptance.core.provisioner.EnvironmentProvisioner.prepare_fixture_authority",
                  side_effect=verify_before_fixture_authority) as authority,
        ):
            owner.prepare_fixture_authority(budget_seconds=1)
        authority.assert_called_once_with(budget_seconds=1)
        self.assertEqual(owner._cleanup_handlers, [])
        self.assertEqual(set(owner._load_overlay()["harness"]["required_actions"]), owner.child_harness_actions)
        self.assertEqual(child_callable_harness_actions(SOCIAL_SAME_STATION_MIXED_GATE_ID), owner.child_harness_actions)
        self.assertNotIn("access.submit", owner.child_harness_actions)
        self.assertNotIn("station.add", owner.child_harness_actions)

    def test_second_station_or_extra_client_fails_before_resource_acquisition(self):
        for change in ("second-station", "extra-client"):
            with self.subTest(change=change):
                owner = self.provisioner()
                overlay = copy.deepcopy(owner._load_overlay())
                if change == "extra-client":
                    overlay["gate_client_ids"][SOCIAL_SAME_STATION_MIXED_GATE_ID].append("desktop-bob")
                else:
                    overlay.setdefault("gate_client_service_bindings", {})[SOCIAL_SAME_STATION_MIXED_GATE_ID] = {
                        "sim-ios-peer": "station-secondary",
                    }
                owner.bind_evidence_run(SimpleNamespace(gate_id=SOCIAL_SAME_STATION_MIXED_GATE_ID))
                with (
                    patch.object(owner, "_load_overlay", return_value=overlay),
                    patch.object(owner, "_git_workspace_digest") as workspace_digest,
                    self.assertRaisesRegex(BlockedError, "requires its declared actors on station-primary"),
                ):
                    owner.prepare_fixture_authority(budget_seconds=1)
                workspace_digest.assert_not_called()
                self.assertEqual(owner._cleanup_handlers, [])

    def test_other_chat_gate_retains_original_harness(self):
        owner = self.provisioner()
        original = owner._load_overlay()["harness"]["required_actions"]
        owner.bind_evidence_run(SimpleNamespace(gate_id="chat-lifecycle-mixed-client-same-station-e2e"))
        owner._select_same_station_topology("chat-lifecycle-mixed-client-same-station-e2e")
        self.assertEqual(owner._load_overlay()["harness"]["required_actions"], original)
        self.assertNotIn("moments.private.publishText", original)

    def test_invalid_harness_fails_before_fixture_authority(self):
        for invalid in (None, [], {}, ["station.add"], [None]):
            with self.subTest(invalid=invalid):
                owner = self.provisioner()
                overlay = copy.deepcopy(owner._load_overlay())
                overlay["gate_harness_actions"] = {SOCIAL_SAME_STATION_MIXED_GATE_ID: invalid}
                owner.bind_evidence_run(SimpleNamespace(gate_id=SOCIAL_SAME_STATION_MIXED_GATE_ID))
                with (
                    patch.object(owner, "_load_overlay", return_value=overlay),
                    patch("tooling.acceptance.core.provisioner.EnvironmentProvisioner.prepare_fixture_authority") as authority,
                    self.assertRaisesRegex(BlockedError, "requires its exact production Harness actions"),
                ):
                    owner.prepare_fixture_authority(budget_seconds=1)
                authority.assert_not_called()
                self.assertEqual(owner._cleanup_handlers, [])

    def test_catalog_and_feature_require_same_source_bound_native_gate(self):
        catalog = json.loads((REPO_ROOT / "tooling/acceptance/gates.yaml").read_text())["gates"]
        definition = catalog[SOCIAL_SAME_STATION_MIXED_GATE_ID]
        self.assertEqual(definition["environment"], "chat-mixed-native")
        self.assertEqual(definition["provisioner"], "chat-mixed-native")
        self.assertEqual(definition["requiredRuntimeCells"], ["desktop-macos-native"])
        self.assertEqual(definition["argv"][-1], "tooling.acceptance.gates.social.same_station_mobile_desktop_e2e")
        feature = json.loads((REPO_ROOT / "tooling/acceptance/features/social-private-same-station-mixed-native.yaml").read_text())
        self.assertEqual(feature["required_gates"], [SOCIAL_SAME_STATION_MIXED_GATE_ID])
        self.assertEqual(Gate.runtime_reuse.scenario_ids, SCENARIO_IDS)

    def runtime(self):
        return SimpleNamespace(
            manifest={"services": {"station-primary": {}},
                      "clients": [{"id": client} for client in CLIENT_IDS]},
            identities={client: SimpleNamespace(station_service_id="station-primary", ptid=client)
                        for client in CLIENT_IDS},
        )

    def test_runtime_rejects_extra_services_clients_and_same_actor(self):
        runtime = self.runtime()
        self.assertEqual(require_same_station(runtime), "station-primary")
        for change in ("service", "client", "duplicate-client", "actor"):
            with self.subTest(change=change):
                runtime = self.runtime()
                if change == "service":
                    runtime.manifest["services"]["station-secondary"] = {}
                elif change == "client":
                    runtime.manifest["clients"].append({"id": "eve"})
                elif change == "duplicate-client":
                    runtime.manifest["clients"].append(runtime.manifest["clients"][0])
                else:
                    runtime.identities[CLIENT_IDS[1]].ptid = CLIENT_IDS[0]
                with self.assertRaises(GateError):
                    require_same_station(runtime)


class SameStationSocialActionTest(unittest.TestCase):
    def test_both_recovery_pools_are_prepared_before_publication(self):
        gate = object.__new__(Gate)
        runtime = SameStationSocialContractTest().runtime()
        runtime.start_client = Mock()
        runtime.actor_runtime = lambda client: client
        runtime.source_identity = Mock(return_value={"commit": "checkpoint"})
        runtime.cleanup = Mock(return_value={"cleanupErrors": []})
        gate.runtime = runtime
        gate.ledger = Mock()
        gate.report = SimpleNamespace(runtime={}, add_actor=Mock())
        gate.save_app_log = Mock()
        preparation = Mock()
        gate._prepare_desktop_private_keys = preparation.desktop
        gate._wait_for_mobile_private_prekeys = Mock(
            side_effect=GateError("receiver preparation boundary"),
        )
        preparation.attach_mock(gate._wait_for_mobile_private_prekeys, "mobile")
        with self.assertRaisesRegex(GateError, "receiver preparation boundary"):
            gate.run()
        self.assertEqual(
            preparation.mock_calls,
            [unittest.mock.call.desktop("desktop-alice"),
             unittest.mock.call.mobile("sim-ios-peer")],
        )
        gate._wait_for_mobile_private_prekeys.assert_called_once_with("sim-ios-peer")
        runtime.cleanup.assert_called_once()

    def test_failed_runtime_scope_preserves_failure_and_releases_started_clients(self):
        gate = object.__new__(Gate)
        runtime = SameStationSocialContractTest().runtime()
        runtime.manifest["services"]["station-secondary"] = {}
        runtime.start_client = Mock()
        runtime.actor_runtime = lambda client: client
        runtime.cleanup = Mock(return_value={"cleanupErrors": []})
        gate.runtime = runtime
        gate.ledger = Mock()
        gate.report = SimpleNamespace(runtime={}, add_actor=Mock())
        gate.save_app_log = Mock()
        with self.assertRaisesRegex(GateError, "one Station"):
            gate.run()
        self.assertEqual(runtime.start_client.call_count, 2)
        runtime.cleanup.assert_called_once()
        gate.ledger.require_valid.assert_not_called()
        self.assertEqual(gate.report.runtime["cleanup"], {"cleanupErrors": []})

    def desktop_publication(self, snapshot=None, post_ids=None, before_ids=None):
        gate = object.__new__(Gate)
        session = SimpleNamespace(execute_script=Mock(side_effect=[
            before_ids or [], post_ids if post_ids is not None else ["post-1"],
        ]))
        field = SimpleNamespace(clear=Mock(), send_keys=Mock())
        ui = SimpleNamespace(click=Mock(), visible=Mock(return_value=field))

        def wait_until(predicate, description, **_):
            value = predicate()
            if not value:
                raise GateError(f"timed out waiting for {description}")
            return value

        gate.runtime = SimpleNamespace(
            desktop_session=lambda _: session,
            wait_until=wait_until,
        )
        gate._open_desktop_moments = Mock()
        gate._desktop_moments_action = Mock(side_effect=[
            {"present": True}, {"publishState": "READY_PRIVATE"},
            snapshot if snapshot is not None else {"publishState": "IDLE", "draft": {"present": False}},
        ])
        return gate, field, ui

    def test_desktop_publication_uses_native_input_and_two_submits_without_harness_publish(self):
        gate, field, ui = self.desktop_publication()
        self.assertEqual(gate.publish_desktop_via_ui("desktop-alice", "native input", ui), "post-1")
        field.clear.assert_called_once()
        field.send_keys.assert_called_once_with("native input")
        self.assertEqual([row.args[0] for row in ui.click.call_args_list], [
            '[data-acceptance-id="social-composer-open"]',
            '[data-acceptance-id="social-composer-publish"]',
            '[data-acceptance-id="social-composer-publish"]',
        ])
        self.assertEqual([row.args[1] for row in gate._desktop_moments_action.call_args_list],
                         ["stageFriendsDraft", "snapshot", "snapshot"])

    def test_desktop_publication_rejects_readiness_uncleared_draft_and_invalid_canonical_ids(self):
        for case in (
            {"snapshot": {"publishState": "READY_PRIVATE", "draft": {"present": True}}},
            {"snapshot": {"publishState": "IDLE", "draft": {"present": True}}},
            {"snapshot": {"publishState": "IDLE"}},
            {"post_ids": []},
            {"post_ids": ["post-1", "post-2"]},
            {"post_ids": ["post-1"], "before_ids": ["post-1"]},
        ):
            with self.subTest(case=case):
                gate, _, ui = self.desktop_publication(**case)
                with self.assertRaisesRegex(GateError, "published canonical post"):
                    gate.publish_desktop_via_ui("desktop-alice", "native input", ui)

    def test_desktop_publication_does_not_submit_before_recipients_are_ready(self):
        gate, _, ui = self.desktop_publication()
        gate._desktop_moments_action.side_effect = [
            {"present": True}, {"publishState": "CHECKING_PRIVATE_READINESS"},
        ]
        with self.assertRaisesRegex(GateError, "recipients ready"):
            gate.publish_desktop_via_ui("desktop-alice", "native input", ui)
        self.assertEqual(ui.click.call_count, 2)

    def test_desktop_publication_reports_terminal_prepare_and_submit_refusals(self):
        for state in (
            "PRIVATE_UNSUPPORTED", "RECIPIENT_KEY_UNAVAILABLE",
            "AUDIENCE_TOO_LARGE", "PUBLISH_FAILED",
        ):
            for phase in ("prepare", "submit"):
                with self.subTest(state=state, phase=phase):
                    gate, _, ui = self.desktop_publication()
                    gate.runtime.wait_until = lambda predicate, description, **_: (
                        MixedNativeRuntime.wait_until(
                            predicate, description, timeout_seconds=0.05,
                        )
                    )
                    refused = {"publishState": state, "publishErrorCode": "SOCIAL_PRIVATE_TEST_REFUSAL"}
                    gate._desktop_moments_action.side_effect = (
                        [{"present": True}, refused] if phase == "prepare"
                        else [{"present": True}, {"publishState": "READY_PRIVATE"}, refused]
                    )
                    with self.assertRaises(GateError) as error:
                        gate.publish_desktop_via_ui("desktop-alice", "native input", ui)
                    self.assertEqual(
                        str(error.exception),
                        f"Desktop FRIENDS publication rejected: state={state}, "
                        "code=SOCIAL_PRIVATE_TEST_REFUSAL",
                    )
                    self.assertEqual(ui.click.call_count, 2 if phase == "prepare" else 3)
                    self.assertEqual(
                        [call.args[1] for call in gate._desktop_moments_action.call_args_list],
                        ["stageFriendsDraft", "snapshot"] if phase == "prepare"
                        else ["stageFriendsDraft", "snapshot", "snapshot"],
                    )

    def test_ios_reaction_needs_exact_remote_count_and_visible_native_count(self):
        gate = object.__new__(Gate)
        gate._mobile_observe = Mock(return_value={"visible": True, "matched": True})
        gate._mobile_action = Mock(return_value={
            "reactionsHydrated": True,
            "reactions": [{"kind": 1, "count": "1", "reactedByViewer": False}],
        })
        self.assertEqual(gate.observe_mobile_thumb("sim-ios-peer", "post-1")["count"], "1")
        for wrong in (
            {"reactionsHydrated": False},
            {"reactionsHydrated": True, "reactions": []},
            {"reactionsHydrated": True, "reactions": [{"kind": 2, "count": "1", "reactedByViewer": False}]},
            {"reactionsHydrated": True, "reactions": [{"kind": 1, "count": "11", "reactedByViewer": False}]},
            {"reactionsHydrated": True, "reactions": [{"kind": 1, "count": "1", "reactedByViewer": True}]},
        ):
            with self.subTest(wrong=wrong):
                gate._mobile_action.return_value = wrong
                self.assertIsNone(gate.observe_mobile_thumb("sim-ios-peer", "post-1"))
        gate._mobile_action.return_value = {
            "reactionsHydrated": True, "reactions": [{"kind": 1, "count": "1", "reactedByViewer": False}],
        }
        gate._mobile_observe.return_value = None
        self.assertIsNone(gate.observe_mobile_thumb("sim-ios-peer", "post-1"))


if __name__ == "__main__":
    unittest.main()
