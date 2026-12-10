from __future__ import annotations

import dataclasses
import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tooling.acceptance.core import (
    ActorManifest, BlockedError, ClientRuntime, ClientServiceBinding,
    EnvironmentContract, RetainedRuntimeFixture, ServiceAttestation,
)
from tooling.acceptance.fixtures.chat_native_actors import ResolvedActorIdentity
from tooling.acceptance.provisioners.native_tauri_embedded_webdriver import (
    NativeTauriSingleStationWebDriverProvisioner,
)
from tooling.acceptance.provisioners.preset_actor import ResolvedPresetActorIdentity


OWNER = "tooling.acceptance.provisioners.native_tauri_embedded_webdriver"


class NativePresetActorIdentityTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.owner = NativeTauriSingleStationWebDriverProvisioner(
            EnvironmentContract(id="native-tauri-single-station-webdriver"),
        )
        self.addCleanup(self.owner.cleanup)
        self.actors = tuple(
            ResolvedActorIdentity(
                role=role, account_ref=f"station-account:{role}@test",
                ptid=f"ptid:{role}", device_policy="ephemeral-acceptance",
                home_station_peer_id="station-peer",
            ) for role in ("alice", "bob")
        )
        self.actor_manifest = ActorManifest(
            fixture_id="chat-native-actors", environment_id=self.owner.environment_id,
            run_id="run", created_at="2026-12-09T00:00:00Z", actors=self.actors,
            credential_refs=(), reset_authorized=True, target_verified=True,
        )
        self.identities = {}
        for actor in self.actors:
            retained = self.root / "retained" / actor.role
            retained.mkdir(parents=True)
            (retained / "key").write_bytes(actor.role.encode())
            fixture = RetainedRuntimeFixture(
                fixture_id=f"fixture-{actor.role}", kind="actor-identity", root=str(retained),
                lifecycle="machine-retained", scope_digest=hashlib.sha256(actor.role.encode()).hexdigest(),
            )
            self.identities[actor.role] = ResolvedPresetActorIdentity(
                actor=actor, station_peer_id="station-peer",
                actor_identity_fingerprint="a" * 64, fixture=fixture,
            )
        station = ServiceAttestation(
            service_id="station", service_kind="station",
            environment_id=self.owner.environment_id,
            deployment_environment="disposable-station", endpoint="https://station.test",
            live_commit="source", workspace_digest="clean", protocol_digest="proto",
            artifact_ref={}, produced_at="2026-12-09T00:00:00Z", producer="station",
            runtime_identity="station-peer",
        )
        self.manifest = dataclasses.replace(
            self.owner._new_base_manifest("chat-native-single-station-two-client-e2e"),
            services={"station": station},
            clients=tuple(
                ClientRuntime(
                    id=label, actor=role, runtime="native-tauri", worktree="source",
                    gateway_port=3330, renderer_port=3510, webdriver_port=4445,
                    profile=f"test-{label}",
                    storage_root=str(self.root / "run" / label / "storage"),
                    required_service_roles=("station",),
                    service_bindings={"station": ClientServiceBinding(
                        service_id="station", required_kind="station",
                    )},
                ) for label, role in (("alice", "alice"), ("bob", "bob"), ("bob2", "bob"))
            ),
        )

    def test_every_device_copies_the_same_retained_scope_and_cleanup_preserves_it(self):
        with patch(
            OWNER + ".resolve_existing_preset_actor_identity",
            side_effect=lambda **kwargs: self.identities[kwargs["role"]],
        ) as resolve, patch(OWNER + ".fixture_password", return_value="fixture-password"):
            bound = self.owner._bind_preset_actor_identities(
                self.manifest, self.actor_manifest,
            )
        self.assertEqual(resolve.call_count, 2)
        self.assertEqual(len(bound.retained_fixtures), 2)
        for client in bound.clients:
            copy = Path(client.actor_identity_root)
            self.assertEqual((copy / "key").read_bytes(), client.actor.encode())
            self.assertNotEqual(copy, Path(self.identities[client.actor].fixture.root))
        self.owner.cleanup()
        self.assertTrue(all(not Path(client.actor_identity_root).exists() for client in bound.clients))
        self.assertTrue(all(Path(identity.fixture.root).is_dir() for identity in self.identities.values()))

    def test_identity_drift_is_rejected_before_any_client_copy(self):
        foreign = dataclasses.replace(self.actors[0], ptid="ptid:foreign")
        with patch(
            OWNER + ".resolve_existing_preset_actor_identity",
            return_value=dataclasses.replace(self.identities["alice"], actor=foreign),
        ), patch(OWNER + ".fixture_password", return_value="fixture-password"), \
                self.assertRaisesRegex(BlockedError, "drifted"):
            self.owner._bind_preset_actor_identities(self.manifest, self.actor_manifest)
        self.assertFalse((self.root / "run").exists())

    def test_failed_second_identity_releases_partial_copy_without_changing_retained_keys(self):
        with patch(
            OWNER + ".resolve_existing_preset_actor_identity",
            side_effect=[self.identities["alice"], BlockedError(
                reason="Station authority mismatch", resource="fixture-identity:bob",
            )],
        ), patch(OWNER + ".fixture_password", return_value="fixture-password"), \
                self.assertRaisesRegex(BlockedError, "authority mismatch"):
            self.owner._bind_preset_actor_identities(self.manifest, self.actor_manifest)
        copy = self.root / "run" / "alice" / "actor-identity"
        self.assertTrue(copy.exists())
        self.owner.cleanup()
        self.assertFalse(copy.exists())
        self.assertEqual(
            (Path(self.identities["alice"].fixture.root) / "key").read_bytes(), b"alice",
        )
