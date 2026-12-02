import unittest
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tooling.acceptance.provisioners.mobile_ios_resources import MobileIOSResources


class MobileIOSResourceShutdownTests(unittest.TestCase):
    def owner(self, states):
        owner = MobileIOSResources(Path("/fixture"), {
            client: {"profile": "test-ios", "selector": client} for client in states
        }, {})
        owner.bindings = {
            client: {"id": client, "observation": {"state": state}}
            for client, state in states.items()
        }
        self.events = []
        owner.leases = {
            client: SimpleNamespace(
                environment={},
                release=Mock(side_effect=lambda client=client: self.events.append(("release", client))),
            )
            for client in states
        }

        def call(action, profile, *args, **kwargs):
            if action == "resource-propose":
                self.events.append(("shutdown" if "--resource-activity" in args else args[3], args[1]))
                return {"status": "ready", "id": args[1]}
            return {}

        owner.call = Mock(side_effect=call)
        return owner

    def test_shutdown_precedes_reverse_release_and_leaves_already_running_device(self):
        owner = self.owner({"retained": "Booted", "archive": "Shutdown"})
        owner.boot("retained")
        owner.boot("archive")
        self.events.clear()
        owner.release()
        self.assertEqual(self.events, [
            ("shutdown", "archive"), ("release", "archive"), ("release", "retained"),
        ])
        self.assertEqual(owner.leases, {})

    def test_failed_partial_install_still_shuts_down_before_release(self):
        owner = self.owner({"archive": "Shutdown"})
        original_call = owner.call.side_effect

        def fail_install(action, profile, *args, **kwargs):
            if action == "resource-mutate" and not any(e[0] == "shutdown" for e in self.events):
                raise RuntimeError("installation interrupted after provider boot")
            return original_call(action, profile, *args, **kwargs)

        owner.call.side_effect = fail_install
        with self.assertRaisesRegex(RuntimeError, "installation interrupted"):
            owner.mutate("archive", "install")
        self.events.clear()
        owner.release()
        self.assertEqual(self.events, [("shutdown", "archive"), ("release", "archive")])

    def test_shutdown_failure_releases_all_leases_and_is_not_reported_as_success(self):
        owner = self.owner({"first": "Shutdown", "second": "Shutdown"})
        owner.boot("first")
        owner.boot("second")
        owner.call.side_effect = RuntimeError("provider shutdown timeout")
        self.events.clear()
        with self.assertRaisesRegex(RuntimeError, "second shutdown.*first shutdown"):
            owner.release()
        self.assertEqual(self.events, [("release", "second"), ("release", "first")])
        self.assertEqual(owner.leases, {})

    def test_acquired_but_never_booted_device_only_releases_lease(self):
        owner = self.owner({"archive": "Shutdown"})
        owner.release()
        self.assertEqual(self.events, [("release", "archive")])

    def test_refused_installation_does_not_schedule_provider_shutdown(self):
        owner = self.owner({"archive": "Shutdown"})
        owner.call.return_value = {"status": "pending", "id": "refused"}
        owner.call.side_effect = None
        with self.assertRaisesRegex(Exception, "Specific overwrite decision required"):
            owner.mutate("archive", "install")
        owner.release()
        self.assertEqual(self.events, [("release", "archive")])
        self.assertEqual(owner._booted_clients, set())

    def test_binding_is_refreshed_by_stable_id_after_physical_acquisition(self):
        owner = self.owner({"archive": "Shutdown"})
        source = {"branch": "fixture", "head": "a" * 40, "workspaceDigest": "clean"}
        binding = {"id": "archive", "providerId": "11111111-1111-1111-1111-111111111111",
                   "name": "archive", "profile": "test-ios", "source": source,
                   "observation": {"state": "Shutdown", "runtimeName": "iOS Fixture"}}
        selectors = []
        original_call = owner.call.side_effect

        def call(action, profile, *args, **kwargs):
            if action == "resource-binding":
                selectors.append(args[1])
                return deepcopy(binding)
            if action == "validate-lease":
                return {"source": source}
            return original_call(action, profile, *args, **kwargs)

        lease = owner.leases["archive"]
        lease.acquire = Mock(side_effect=lambda: (
            binding["observation"].update(state="Booted") or lease))
        factory = SimpleNamespace(MachineLease=lambda *args: lease, MachineLeaseError=RuntimeError)
        owner.bindings = {}
        owner.leases = {}
        owner.call.side_effect = call
        with patch("tooling.acceptance.provisioners.mobile_ios_resources._machine_lease_owner",
                   return_value=factory):
            owner.acquire(["archive"])
        self.assertEqual(selectors, ["archive", "archive"])
        self.assertEqual(owner.bindings["archive"]["observation"]["state"], "Booted")
        owner.boot("archive")
        self.events.clear()
        owner.release()
        self.assertEqual(self.events, [("release", "archive")])


if __name__ == "__main__":
    unittest.main()
