from __future__ import annotations

from contextlib import closing
from pathlib import Path
import json
import os
import re
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from tooling.acceptance.fixtures.chat_native_reset import (
    AGENT_RUNTIME_TABLES,
    CHAT_TABLES,
    INDEXED_ACTOR_VISIBILITY,
    RETIRED_CHAT_TABLES,
    SIGNED_SOCIAL_TABLES,
    FixtureActorRecord,
    _remote_transport,
    active_profile_environment,
    acceptance_station_environment,
    deploy_environment,
    duplicate_acceptance_queue_delivery,
    fixture_federation_id,
    machine_lease_reset_profile,
    prepare_local_friend_request_lifecycle,
    read_fixture_actor,
    read_fixture_actors,
    reset_fixture_follow_edges,
    reset_local_client_storage,
    restart_acceptance_station,
    reset_station_chat_state,
    seed_bound_contacts,
    seed_federation_context,
    verify_disposable_station_runtime,
)


DISPOSABLE_ENVIRONMENT = {
    "PT_DEPLOY_HOST": "192.0.2.30",
    "PT_DEPLOY_USER": "acceptance",
    "PT_ACCEPTANCE_DISPOSABLE": "1",
    "PT_ACCEPTANCE_STATION_URL": "http://192.0.2.30:18132",
    "PT_ACCEPTANCE_COMPOSE_PROJECT": "pt-chat-native-acceptance",
    "PT_ACCEPTANCE_STATION_CONTAINER": "pt-chat-native-acceptance-station-1",
    "PT_ACCEPTANCE_POSTGRES_CONTAINER": "pt-chat-native-acceptance-postgres-1",
    "PT_ACCEPTANCE_POSTGRES_VOLUME": "pt-chat-native-acceptance_pg_data",
}


class FixtureFederationIdentityTest(unittest.TestCase):
    @staticmethod
    def actor(ptid: str, station: str) -> FixtureActorRecord:
        return FixtureActorRecord(
            ptid=ptid,
            preferred_username=ptid.removeprefix("ptid:"),
            name=ptid,
            summary="",
            icon="",
            image="",
            url=f"https://{station}.example/actors/{ptid}",
            federated_handle=f"@{ptid.removeprefix('ptid:')}@{station}.example",
            home_station_peer_id=station,
            home_station_domain=f"{station}.example",
            visibility=1,
            locator_seq=1,
        )

    def test_federation_id_is_order_independent_and_station_bound(self) -> None:
        alice = self.actor("ptid:alice", "station-four")
        bob = self.actor("ptid:bob", "station-five")
        charlie = self.actor("ptid:charlie", "station-five")
        expected = fixture_federation_id((alice, bob, charlie))
        self.assertEqual(
            fixture_federation_id((charlie, alice, bob)),
            expected,
        )
        self.assertEqual(
            fixture_federation_id((alice, bob)),
            expected,
        )

    def test_federation_id_requires_a_home_station(self) -> None:
        actor = self.actor("ptid:alice", "")
        with self.assertRaisesRegex(RuntimeError, "requires a Home Station"):
            fixture_federation_id((actor,))

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset._remote_psql"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "verify_disposable_station_runtime"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "acceptance_station_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    def test_federation_context_does_not_precreate_social_relationships(
        self,
        _environment,
        _runtime,
        remote_psql,
    ) -> None:
        alice = self.actor("ptid:alice", "station-four")
        bob = self.actor("ptid:bob", "station-four")

        federation_id = seed_federation_context(
            "http://192.0.2.30:18132",
            "chat-native-acceptance",
            "station-four",
            (alice, bob),
        )

        self.assertEqual(federation_id, fixture_federation_id((alice, bob)))
        sql = remote_psql.call_args.args[1]
        self.assertIn("INSERT INTO federation (", sql)
        self.assertIn("INSERT INTO federation_station_membership", sql)
        self.assertNotIn("INSERT INTO follows", sql)
        self.assertNotIn("INSERT INTO social_friend_requests", sql)
        self.assertNotIn("INSERT INTO social_relationship_projections", sql)


class DisposableAcceptanceTargetTest(unittest.TestCase):
    def test_accepts_run_scoped_ncp_cluster_descriptor(self) -> None:
        run_id = "0123456789abcdef"
        project = f"pt-ncp-{run_id}"
        payload = {
            "artifactKind": "acceptance-disposable-runtime-descriptor",
            "environmentName": project,
            "runId": run_id,
            "evidenceRunId": "evidence-run",
            "host": "192.0.2.10",
            "user": "acceptance",
            "sshPort": 22,
            "knownHostsFile": "",
            "stationUrl": "http://192.0.2.10:38123",
            "composeProject": project,
            "stationService": "station-node-a",
            "stationContainer": f"{project}-station-node-a-1",
            "postgresContainer": f"{project}-postgres-1",
            "postgresVolume": f"{project}_postgres-data",
        }
        with tempfile.TemporaryDirectory() as raw:
            descriptor = Path(raw) / "runtime.json"
            descriptor.write_text(
                json.dumps(payload),
                encoding="utf-8",
            )
            with patch.dict(
                os.environ,
                {
                    "PT_ACCEPTANCE_RUNTIME_DESCRIPTOR": str(descriptor),
                    "PT_ACCEPTANCE_RUN_ID": "evidence-run",
                },
                clear=True,
            ):
                environment = acceptance_station_environment(
                    payload["stationUrl"],
                    project,
                )

        self.assertEqual(
            environment["PT_ACCEPTANCE_COMPOSE_PROJECT"],
            project,
        )
        self.assertEqual(
            environment["PT_ACCEPTANCE_STATION_SERVICE"],
            "station-node-a",
        )
        self.assertEqual(
            environment["PT_ACCEPTANCE_POSTGRES_VOLUME"],
            f"{project}_postgres-data",
        )

    def test_rejects_ncp_descriptor_for_protected_station_port(self) -> None:
        run_id = "0123456789abcdef"
        project = f"pt-ncp-{run_id}"
        payload = {
            "artifactKind": "acceptance-disposable-runtime-descriptor",
            "environmentName": project,
            "runId": run_id,
            "evidenceRunId": "",
            "host": "192.0.2.10",
            "user": "acceptance",
            "stationUrl": "http://192.0.2.10:18080",
            "composeProject": project,
            "stationService": "station-node-a",
            "stationContainer": f"{project}-station-node-a-1",
            "postgresContainer": f"{project}-postgres-1",
            "postgresVolume": f"{project}_postgres-data",
        }
        with tempfile.TemporaryDirectory() as raw:
            descriptor = Path(raw) / "runtime.json"
            descriptor.write_text(
                json.dumps(payload),
                encoding="utf-8",
            )
            with patch.dict(
                os.environ,
                {"PT_ACCEPTANCE_RUNTIME_DESCRIPTOR": str(descriptor)},
                clear=True,
            ), self.assertRaisesRegex(
                RuntimeError,
                "descriptor topology is invalid",
            ):
                acceptance_station_environment(
                    payload["stationUrl"],
                    project,
                )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "resolve_deployment_environment_path",
        return_value=Path("/env/chat-native-five/deploy.env.example"),
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "load_environment_file",
        return_value={"PT_DEPLOY_HOST": "station.example"},
    )
    def test_deploy_environment_uses_reviewed_authority(
        self,
        load_environment,
        resolve_environment,
    ) -> None:
        values = deploy_environment("chat-native-five")

        resolve_environment.assert_called_once_with(
            "chat-native-five",
            repo_root=Path(__file__).resolve().parents[4],
        )
        load_environment.assert_called_once_with(
            Path("/env/chat-native-five/deploy.env.example")
        )
        self.assertEqual(values["PT_DEPLOY_HOST"], "station.example")

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "resolve_machine_profile_environment",
        return_value=(
            "chat-native-disposable",
            Path("/env/chat-native-disposable/profile.env.example"),
            3,
            {
                "PT_DEV_PROFILE": "chat-native-disposable",
                "PT_STATION_MODE": "remote",
                "PT_STATION_URL": "http://192.0.2.30:18132",
            },
        ),
    )
    def test_active_profile_uses_machine_control_plane(self, resolver) -> None:
        values = active_profile_environment()

        resolver.assert_called_once()
        self.assertEqual(values["PT_DEV_PROFILE"], "chat-native-disposable")

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "active_profile_environment",
        return_value={
            "PT_DEV_PROFILE": "sixwin",
            "PT_STATION_MODE": "local",
            "PT_STATION_URL": "http://127.0.0.1:18080",
        },
    )
    def test_accepts_exact_active_local_source_station(
        self,
        _profile,
    ) -> None:
        resolved = acceptance_station_environment(
            "http://127.0.0.1:18080/",
            "local",
        )

        self.assertEqual(
            resolved["PT_ACCEPTANCE_RUNTIME_KIND"],
            "local-source",
        )
        self.assertEqual(
            Path(resolved["PT_ACCEPTANCE_LOCAL_DATABASE"]),
            (
                Path(__file__).resolve().parents[4]
                / ".local"
                / "dev"
                / "data"
                / "sixwin"
                / "station.db"
            ).resolve(),
        )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "active_profile_environment",
        return_value={
            "PT_DEV_PROFILE": "sixwin",
            "PT_STATION_MODE": "local",
            "PT_STATION_URL": "http://127.0.0.1:18080",
        },
    )
    def test_rejects_non_loopback_local_source_station(
        self,
        _profile,
    ) -> None:
        with self.assertRaisesRegex(
            RuntimeError,
            "Local source Chat Acceptance target mismatch",
        ):
            acceptance_station_environment(
                "http://198.51.100.60:18080",
                "local",
            )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    def test_accepts_exact_disposable_station_url(self, _environment) -> None:
        resolved = acceptance_station_environment(
            "http://192.0.2.30:18132/",
            "chat-native-acceptance",
        )
        self.assertEqual(resolved["PT_DEPLOY_HOST"], "192.0.2.30")

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    def test_rejects_non_disposable_targets(self, _environment) -> None:
        for station_url in (
            "http://192.0.2.30:8080",
            "http://192.0.2.30:18132/other",
            "http://192.0.2.30:18132/?target=other",
        ):
            with self.subTest(station_url=station_url):
                with self.assertRaisesRegex(
                    RuntimeError,
                    "Disposable Chat Acceptance target mismatch",
                ):
                    acceptance_station_environment(
                        station_url,
                        "chat-native-acceptance",
                    )

    @patch.dict(os.environ, {}, clear=True)
    def test_hard_rejects_protected_station_and_webdriver_ports(self) -> None:
        for port in (18080, 4445):
            environment = {
                **DISPOSABLE_ENVIRONMENT,
                "PT_ACCEPTANCE_STATION_URL": (
                    f"http://192.0.2.30:{port}"
                ),
            }
            with self.subTest(port=port):
                with patch(
                    "tooling.acceptance.fixtures.chat_native_reset."
                    "deploy_environment",
                    return_value=environment,
                ):
                    with self.assertRaisesRegex(
                        RuntimeError,
                        f"protected cleanup target port: {port}",
                    ):
                        acceptance_station_environment(
                            f"http://192.0.2.30:{port}",
                            "chat-native-acceptance",
                        )

    def test_accepts_exact_profile_authorized_protected_station(self) -> None:
        deployment = {
            "PT_DEPLOY_HOST": "192.0.2.40",
            "PT_DEPLOY_USER": "acceptance",
            "PT_DEPLOY_RESTART_CMD": (
                "docker compose -p pt-station -f compose.yml "
                "up -d station"
            ),
        }
        profile = {
            "PT_DEV_PROFILE": "four",
            "PT_STATION_DEPLOY_ENV": "station-four",
            "PT_STATION_URL": "http://192.0.2.40:18080",
        }
        with patch.dict(
            os.environ,
            {"CHAT_ACCEPTANCE_RESET_PROFILE": "four"},
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "active_profile_environment",
            return_value=profile,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
            return_value=deployment,
        ):
            resolved = acceptance_station_environment(
                "",
                "station-four",
            )

        self.assertEqual(
            resolved["PT_ACCEPTANCE_STATION_URL"],
            "http://192.0.2.40:18080",
        )
        self.assertEqual(
            resolved["PT_ACCEPTANCE_STATION_CONTAINER"],
            "pt-station-station-1",
        )
        self.assertEqual(
            resolved["PT_ACCEPTANCE_POSTGRES_CONTAINER"],
            "pt-station-postgres-1",
        )
        self.assertEqual(
            resolved["PT_ACCEPTANCE_POSTGRES_VOLUME"],
            "pt-station_pg_data",
        )

    def test_live_reset_lease_authorizes_non_stable_profile(self) -> None:
        profile = {
            "PT_DEV_PROFILE": "four",
            "PT_STATION_DEPLOY_ENV": "station-four",
            "PT_STATION_URL": "http://192.0.2.40:18080",
        }
        with patch.dict(
            os.environ,
            {
                "PT_MACHINE_LEASE_KIND": "station.reset",
                "PT_MACHINE_LEASE_RESOURCE_ID": "mobile-social-simulator-actors",
                "PT_MACHINE_LEASE_RESET_SCOPE": "mobile-social-simulator-actors",
            },
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "require_station_reset_authority",
        ) as require_authority, patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "active_profile_environment",
            return_value=profile,
        ):
            self.assertEqual(machine_lease_reset_profile(), "four")

        require_authority.assert_called_once_with(
            "mobile-social-simulator-actors",
        )

    def test_live_reset_lease_rejects_stable_profile(self) -> None:
        with patch.dict(
            os.environ,
            {
                "PT_MACHINE_LEASE_KIND": "station.reset",
                "PT_MACHINE_LEASE_RESOURCE_ID": "fixture",
                "PT_MACHINE_LEASE_RESET_SCOPE": "fixture",
            },
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "require_station_reset_authority",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "active_profile_environment",
            return_value={"PT_DEV_PROFILE": "corpstable"},
        ), self.assertRaisesRegex(
            RuntimeError,
            "Agent-resettable Profile",
        ):
            machine_lease_reset_profile()

    def test_rejects_profile_authorization_for_another_target(self) -> None:
        deployment = {
            "PT_DEPLOY_HOST": "192.0.2.40",
            "PT_DEPLOY_USER": "acceptance",
            "PT_DEPLOY_RESTART_CMD": (
                "docker compose -p pt-station -f compose.yml "
                "up -d station"
            ),
        }
        profile = {
            "PT_DEV_PROFILE": "four",
            "PT_STATION_DEPLOY_ENV": "station-four",
            "PT_STATION_URL": "http://192.0.2.40:18080",
        }
        with patch.dict(
            os.environ,
            {"CHAT_ACCEPTANCE_RESET_PROFILE": "five"},
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "active_profile_environment",
            return_value=profile,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
            return_value=deployment,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                "Profile-authorized Chat Acceptance reset target mismatch",
            ):
                acceptance_station_environment(
                    "http://192.0.2.40:18080",
                    "station-four",
                )

    def test_accepts_exact_environment_authorized_protected_stations(self) -> None:
        deployments = {
            "station-four": {
                "PT_DEPLOY_HOST": "192.0.2.40",
                "PT_DEPLOY_USER": "acceptance",
                "PT_DEPLOY_HEALTH_URL": (
                    "http://192.0.2.40:18080/sub-oss/healthz"
                ),
                "PT_DEPLOY_RESTART_CMD": (
                    "docker compose -p pt-station -f compose.yml "
                    "up -d station"
                ),
            },
            "station-five-arm": {
                "PT_DEPLOY_HOST": "192.0.2.50",
                "PT_DEPLOY_USER": "acceptance",
                "PT_DEPLOY_HEALTH_URL": (
                    "http://192.0.2.50:18080/sub-oss/healthz"
                ),
                "PT_DEPLOY_RESTART_CMD": (
                    "docker compose -p pt-station -f compose.yml "
                    "up -d station"
                ),
            },
        }
        with patch.dict(
            os.environ,
            {
                "CHAT_ACCEPTANCE_RESET_ENVIRONMENTS": (
                    "station-four,station-five-arm"
                ),
                "PT_MACHINE_LEASE_KIND": "station.reset",
                "PT_MACHINE_LEASE_RESOURCE_ID": "mobile-station-lifecycle-alice",
                "PT_MACHINE_LEASE_RESET_SCOPE": "mobile-station-lifecycle-alice",
            },
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "deploy_environment",
            side_effect=lambda name: deployments[name],
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "require_station_reset_authority",
        ):
            four = acceptance_station_environment(
                "http://192.0.2.40:18080",
                "station-four",
            )
            five = acceptance_station_environment(
                "http://192.0.2.50:18080",
                "station-five-arm",
            )
            five_from_environment = acceptance_station_environment(
                "",
                "station-five-arm",
            )

        self.assertEqual(
            four["PT_ACCEPTANCE_STATION_URL"],
            "http://192.0.2.40:18080",
        )
        self.assertEqual(
            five["PT_ACCEPTANCE_STATION_URL"],
            "http://192.0.2.50:18080",
        )
        self.assertEqual(
            five_from_environment["PT_ACCEPTANCE_STATION_URL"],
            "http://192.0.2.50:18080",
        )
        self.assertEqual(four["PT_ACCEPTANCE_COMPOSE_PROJECT"], "pt-station")
        self.assertEqual(five["PT_ACCEPTANCE_COMPOSE_PROJECT"], "pt-station")

    def test_rejects_unlisted_environment_authorization(self) -> None:
        deployment = {
            "PT_DEPLOY_HOST": "192.0.2.50",
            "PT_DEPLOY_USER": "acceptance",
            "PT_DEPLOY_HEALTH_URL": (
                "http://192.0.2.50:18080/sub-oss/healthz"
            ),
            "PT_DEPLOY_RESTART_CMD": (
                "docker compose -p pt-station -f compose.yml "
                "up -d station"
            ),
        }
        with patch.dict(
            os.environ,
            {"CHAT_ACCEPTANCE_RESET_ENVIRONMENTS": "station-four"},
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "deploy_environment",
            return_value=deployment,
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                "Environment-authorized Chat Acceptance reset target mismatch",
            ):
                acceptance_station_environment(
                    "http://192.0.2.50:18080",
                    "station-five-arm",
                )

    def test_rejects_ambiguous_reset_authorization_modes(self) -> None:
        with patch.dict(
            os.environ,
            {
                "CHAT_ACCEPTANCE_RESET_PROFILE": "four",
                "CHAT_ACCEPTANCE_RESET_ENVIRONMENTS": "station-four",
            },
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "deploy_environment",
            return_value={},
        ):
            with self.assertRaisesRegex(
                RuntimeError,
                "exactly one authorization mode",
            ):
                acceptance_station_environment(
                    "http://192.0.2.40:18080",
                    "station-four",
                )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
        return_value={
            **DISPOSABLE_ENVIRONMENT,
            "PT_ACCEPTANCE_STATION_URL": "http://192.0.2.30:18133",
        },
    )
    def test_rejects_unapproved_disposable_station_port(
        self,
        _environment,
    ) -> None:
        with self.assertRaisesRegex(
            RuntimeError,
            "Disposable Chat Acceptance target mismatch",
        ):
            acceptance_station_environment(
                "http://192.0.2.30:18133",
                "chat-native-acceptance",
            )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
        return_value={
            **DISPOSABLE_ENVIRONMENT,
            "PT_ACCEPTANCE_DISPOSABLE": "0",
        },
    )
    def test_rejects_shared_persistent_station(self, _environment) -> None:
        with self.assertRaisesRegex(
            RuntimeError,
            "Disposable Chat Acceptance target mismatch",
        ):
            acceptance_station_environment(
                "http://192.0.2.30:18132",
                "station-three",
            )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset._remote_command"
    )
    def test_runtime_identity_binds_compose_project_and_volume(
        self,
        remote_command,
    ) -> None:
        remote_command.return_value = "\n".join([
            json.dumps({
                "Config": {
                    "Labels": {
                        "com.docker.compose.project": (
                            "pt-chat-native-acceptance"
                        ),
                        "com.docker.compose.service": "station",
                    },
                },
                "State": {"Running": True},
                "Mounts": [],
            }),
            json.dumps({
                "Config": {
                    "Labels": {
                        "com.docker.compose.project": (
                            "pt-chat-native-acceptance"
                        ),
                        "com.docker.compose.service": "postgres",
                    },
                },
                "State": {"Running": True},
                "Mounts": [{
                    "Name": "pt-chat-native-acceptance_pg_data",
                    "Destination": "/var/lib/postgresql/data",
                }],
            }),
        ])

        actual = verify_disposable_station_runtime({
            **DISPOSABLE_ENVIRONMENT,
            "PT_ACCEPTANCE_ENVIRONMENT": "chat-native-acceptance",
        })

        self.assertEqual(
            actual["postgresVolume"],
            "pt-chat-native-acceptance_pg_data",
        )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset._remote_command"
    )
    def test_runtime_identity_rejects_shared_postgres_volume(
        self,
        remote_command,
    ) -> None:
        remote_command.return_value = "\n".join([
            json.dumps({
                "Config": {
                    "Labels": {
                        "com.docker.compose.project": (
                            "pt-chat-native-acceptance"
                        ),
                        "com.docker.compose.service": "station",
                    },
                },
                "State": {"Running": True},
                "Mounts": [],
            }),
            json.dumps({
                "Config": {
                    "Labels": {
                        "com.docker.compose.project": (
                            "pt-chat-native-acceptance"
                        ),
                        "com.docker.compose.service": "postgres",
                    },
                },
                "State": {"Running": True},
                "Mounts": [{
                    "Name": "pt-station-a_pg_data",
                    "Destination": "/var/lib/postgresql/data",
                }],
            }),
        ])

        with self.assertRaisesRegex(RuntimeError, "volume mismatch"):
            verify_disposable_station_runtime({
                **DISPOSABLE_ENVIRONMENT,
                "PT_ACCEPTANCE_ENVIRONMENT": "chat-native-acceptance",
            })

    def test_reset_removes_stale_session_vault_and_recreates_storage(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stale_session = (
                root
                / "alice"
                / "storage"
                / "peers-touch"
                / "desktop"
                / "data"
                / "auth"
                / "sessions"
                / "stale.json"
            )
            stale_session.parent.mkdir(parents=True)
            stale_session.write_text("stale", encoding="utf-8")

            reset = reset_local_client_storage(["alice"], root)

            self.assertEqual(reset, 1)
            storage = root / "alice" / "storage"
            self.assertTrue(storage.is_dir())
            self.assertEqual(list(storage.iterdir()), [])

    def test_reset_supports_isolated_federation_actor_roles(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)

            reset = reset_local_client_storage(
                ["federation_secondary_owner", "eve"],
                root,
            )

            self.assertEqual(reset, 0)
            self.assertTrue(
                (root / "federation_secondary_owner" / "storage").is_dir()
            )
            self.assertTrue((root / "eve" / "storage").is_dir())

    @patch.dict(os.environ, {"CHAT_ACCEPTANCE_RESET": "1"})
    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_local_source_reset_recreates_only_profile_database(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = root / "station.db"
            wal = Path(f"{database}-wal")
            shm = Path(f"{database}-shm")
            media = Path(f"{database}.groupcall")
            media_wal = Path(f"{media}-wal")
            media_shm = Path(f"{media}-shm")
            unrelated = root / "other-profile.db.groupcall"
            unrelated.write_text("retained", encoding="utf-8")
            for path in (database, wal, shm, media, media_wal, media_shm):
                path.write_text("stale", encoding="utf-8")
            environment = {
                "PT_ACCEPTANCE_RUNTIME_KIND": "local-source",
                "PT_ACCEPTANCE_LOCAL_DATABASE": str(database),
            }
            with patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "active_profile_environment",
                return_value={
                    "PT_STATION_URL": "http://127.0.0.1:18080",
                },
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "_local_source_environment",
                return_value=environment,
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "verify_disposable_station_runtime",
            ) as verify, patch(
                "tooling.acceptance.fixtures.chat_native_reset.subprocess.run",
            ) as run:
                run.return_value.returncode = 0
                reset_station_chat_state("local")

            self.assertEqual(verify.call_count, 2)
            self.assertFalse(database.exists())
            self.assertFalse(wal.exists())
            self.assertFalse(shm.exists())
            self.assertFalse(media.exists())
            self.assertFalse(media_wal.exists())
            self.assertFalse(media_shm.exists())
            self.assertEqual(unrelated.read_text(encoding="utf-8"), "retained")
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args_list[0].args[0], ["make", "station-stop"])
            self.assertEqual(run.call_args_list[1].args[0], ["make", "station"])

    @patch.dict(
        os.environ,
        {"CHAT_ACCEPTANCE_ALLOW_STATION_RESTART": "1"},
    )
    def test_local_source_restart_replaces_owned_process(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            active_profile = (
                root
                / ".local"
                / "dev"
                / "active"
                / f"{root.name}.env"
            )
            active_profile.parent.mkdir(parents=True)
            active_profile.write_text(
                "PT_DEV_PROFILE=sixwin\n",
                encoding="utf-8",
            )
            environment = {
                "PT_ACCEPTANCE_RUNTIME_KIND": "local-source",
                "PT_ACCEPTANCE_ENVIRONMENT": "sixwin",
            }
            with patch(
                "tooling.acceptance.fixtures.chat_native_reset.REPO_ROOT",
                root,
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "acceptance_station_environment",
                return_value=environment,
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "verify_disposable_station_runtime",
                side_effect=[
                    {"pid": "101", "commit": "abc123"},
                    {"pid": "202", "commit": "abc123"},
                ],
            ) as verify, patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "_station_version",
                side_effect=[
                    {"build_commit": "abc123"},
                    {"build_commit": "abc123"},
                ],
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset.subprocess.run",
            ) as run:
                run.return_value.returncode = 0
                run.return_value.stderr = ""
                run.return_value.stdout = ""

                evidence = restart_acceptance_station(
                    "http://127.0.0.1:18080",
                    "abc123",
                )

            self.assertEqual(verify.call_count, 2)
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args_list[0].args[0][-1], "station")
            self.assertTrue(
                str(run.call_args_list[1].args[0][-1]).endswith(
                    "station-dev.sh"
                )
            )
            self.assertEqual(evidence["runtimeKind"], "local-source")
            self.assertEqual(evidence["beforePid"], "101")
            self.assertEqual(evidence["afterPid"], "202")
            self.assertEqual(evidence["beforeCommit"], "abc123")
            self.assertEqual(evidence["afterCommit"], "abc123")

    @patch.dict(os.environ, {"CHAT_ACCEPTANCE_RESET": "1"})
    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_local_source_queue_replay_duplicates_acked_item(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "station.db"
            with closing(sqlite3.connect(database)) as connection:
                connection.executescript(
                    """
CREATE TABLE device_queue_items (
  id INTEGER PRIMARY KEY,
  item_id TEXT,
  recipient_ptid TEXT,
  recipient_device_id TEXT,
  lane_sequence INTEGER,
  idempotency_key TEXT,
  event_id TEXT,
  event_sequence INTEGER NOT NULL,
  conversation_id TEXT,
  payload_type INTEGER,
  opaque_payload BLOB,
  payload_sha256 BLOB,
  state INTEGER,
  attempt_count INTEGER,
  lease_consumer_id TEXT,
  lease_consumer_epoch INTEGER,
  lease_expires_at TEXT,
  first_queued_at TEXT,
  next_attempt_at TEXT,
  expires_at TEXT,
  consumed_at TEXT,
  acked_at TEXT,
  consumption_receipt_id TEXT,
  last_error_code TEXT,
  last_reject_consumer_epoch INTEGER
);
CREATE TABLE device_queue_lanes (
  recipient_ptid TEXT,
  recipient_device_id TEXT,
  next_sequence INTEGER NOT NULL,
  acked_through INTEGER NOT NULL,
  active_consumer_id TEXT,
  active_consumer_epoch INTEGER NOT NULL,
  PRIMARY KEY (recipient_ptid, recipient_device_id)
);
INSERT INTO device_queue_items VALUES (
  1, 'source-item', 'ptid:bob', 'bob-device', 7, 'source-key',
  'event-1', 3, 'conversation-1', 1, x'0102', x'0304', 5, 1,
  '', 0, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
  '2099-01-01 00:00:00', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
  'receipt-1', '', 0
);
INSERT INTO device_queue_lanes VALUES (
  'ptid:bob', 'bob-device', 7, 7, '', 1
);
"""
                )
            environment = {
                "PT_ACCEPTANCE_RUNTIME_KIND": "local-source",
                "PT_ACCEPTANCE_LOCAL_DATABASE": str(database),
            }
            with patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "acceptance_station_environment",
                return_value=environment,
            ) as resolve_environment, patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "verify_disposable_station_runtime",
            ):
                evidence = duplicate_acceptance_queue_delivery(
                    "http://127.0.0.1:18080",
                    "source-item",
                    "ptid:bob",
                    "bob-device",
                    deployment_environment="chat-native-five",
                )

            resolve_environment.assert_called_once_with(
                "http://127.0.0.1:18080",
                "chat-native-five",
            )
            with closing(sqlite3.connect(database)) as connection:
                duplicate = connection.execute(
                    """
SELECT lane_sequence, event_id, event_sequence, state, attempt_count,
       opaque_payload, payload_sha256, consumption_receipt_id,
       last_error_code
FROM device_queue_items
WHERE item_id = ?
""",
                    (evidence["duplicateItemId"],),
                ).fetchone()
                next_sequence = connection.execute(
                    """
SELECT next_sequence
FROM device_queue_lanes
WHERE recipient_ptid = 'ptid:bob'
  AND recipient_device_id = 'bob-device'
"""
                ).fetchone()[0]

            self.assertEqual(
                duplicate,
                (
                    8,
                    "event-1",
                    3,
                    1,
                    0,
                    b"\x01\x02",
                    b"\x03\x04",
                    None,
                    "",
                ),
            )
            self.assertEqual(next_sequence, 8)
            self.assertEqual(evidence["sourceItemId"], "source-item")
            self.assertEqual(evidence["laneSequence"], 8)
            self.assertEqual(evidence["payloadSha256"], "0304")

    @patch.dict(os.environ, {"CHAT_ACCEPTANCE_RESET": "1"})
    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_remote_queue_replay_preserves_event_sequence(self) -> None:
        with patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "acceptance_station_environment",
            return_value={"PT_ACCEPTANCE_RUNTIME_KIND": "remote"},
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "verify_disposable_station_runtime",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset._remote_psql",
            return_value=(
                '{"sourceItemId":"source-item","duplicateItemId":"duplicate-item",'
                '"eventId":"event-1","laneSequence":8,'
                '"payloadSha256":"0304","state":1}'
            ),
        ) as remote_psql:
            duplicate_acceptance_queue_delivery(
                "http://192.0.2.50:18132",
                "source-item",
                "ptid:bob",
                "bob-device",
                deployment_environment="chat-native-five",
            )

        sql = remote_psql.call_args.args[1]
        self.assertIn(
            "idempotency_key, event_id, event_sequence, conversation_id",
            sql,
        )
        self.assertIn(
            "source_row.event_id, source_row.event_sequence,",
            sql,
        )
        self.assertNotIn("acceptance_duplicate_delivery", sql)

    def test_reads_fixture_actor_from_owned_local_database(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "station.db"
            import sqlite3

            with closing(sqlite3.connect(database)) as connection:
                connection.execute(
                    """
CREATE TABLE touch_actor (
  email TEXT,
  origin TEXT,
  ptid TEXT,
  preferred_username TEXT,
  name TEXT,
  summary TEXT,
  icon TEXT,
  image TEXT,
  url TEXT,
  federated_handle TEXT,
  home_station_peer_id TEXT,
  home_station_domain TEXT,
  visibility INTEGER,
  locator_seq INTEGER
)
"""
                )
                connection.execute(
                    """
INSERT INTO touch_actor VALUES (
  'alice@p.t', 'local', 'ptid:alice', 'alice', 'Alice',
  '', '', '', 'http://127.0.0.1:18080/actors/alice',
  '@alice@127.0.0.1', 'peer-sixwin', '127.0.0.1', 1, 1
)
"""
                )
                connection.commit()
            environment = {
                "PT_ACCEPTANCE_RUNTIME_KIND": "local-source",
                "PT_ACCEPTANCE_LOCAL_DATABASE": str(database),
            }
            with patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "acceptance_station_environment",
                return_value=environment,
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "verify_disposable_station_runtime",
            ):
                actor = read_fixture_actor(
                    "http://127.0.0.1:18080",
                    "local",
                    "alice@p.t",
                )

            self.assertEqual(actor.ptid, "ptid:alice")
            self.assertEqual(actor.home_station_peer_id, "peer-sixwin")

    def test_batch_actor_read_requires_one_complete_local_identity_per_account(self) -> None:
        def row(account: str) -> str:
            role = account.split("@", 1)[0]
            return json.dumps({
                "accountEmail": account,
                "ptid": f"ptid:{role}",
                "preferredUsername": role,
                "federatedHandle": f"@{role}@station.example",
                "homeStationPeerId": "peer-station",
                "homeStationDomain": "station.example",
            })

        accounts = ("bob@p.t", "carol@p.t")
        valid_rows = [row(account) for account in accounts]
        with patch(
            "tooling.acceptance.fixtures.chat_native_reset.acceptance_station_environment",
            return_value={"PT_ACCEPTANCE_RUNTIME_KIND": "remote"},
        ) as resolve, patch(
            "tooling.acceptance.fixtures.chat_native_reset.verify_disposable_station_runtime",
        ) as verify, patch(
            "tooling.acceptance.fixtures.chat_native_reset._remote_psql",
            return_value="\n".join(valid_rows),
        ) as query:
            records = read_fixture_actors("http://station.example", "assigned", accounts)
            self.assertEqual(list(records), list(accounts))
            self.assertEqual([record.ptid for record in records.values()], ["ptid:bob", "ptid:carol"])
            resolve.assert_called_once()
            verify.assert_called_once()
            query.assert_called_once()
            for rows in (valid_rows[:1], [*valid_rows, valid_rows[0]], [*valid_rows, row("eve@p.t")]):
                with self.subTest(rows=len(rows)):
                    query.return_value = "\n".join(rows)
                    with self.assertRaisesRegex(RuntimeError, "exactly one local actor"):
                        read_fixture_actors("http://station.example", "assigned", accounts)

    def test_same_station_contact_seeds_canonical_sqlite_projection(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            database = Path(directory) / "station.db"
            import sqlite3

            with closing(sqlite3.connect(database)) as connection:
                connection.executescript(
                    """
CREATE TABLE federation (
  federation_id TEXT PRIMARY KEY, name TEXT, description TEXT, status TEXT,
  policy_type TEXT, sequencer_station_peer_id TEXT, genesis_hash BLOB,
  head_hash BLOB, head_seq INTEGER, created_by_actor_ptid TEXT,
  created_by_station_peer_id TEXT, created_at TEXT, updated_at TEXT
);
CREATE TABLE federation_station_membership (
  federation_id TEXT, station_peer_id TEXT, station_name TEXT,
  station_url TEXT, role TEXT, status TEXT, joined_at TEXT,
  approved_by_event_id TEXT,
  UNIQUE (federation_id, station_peer_id)
);
CREATE TABLE social_friend_requests (
  request_id TEXT PRIMARY KEY, federation_id TEXT,
  authority_station_peer_id TEXT, sender_ptid TEXT, receiver_ptid TEXT,
  sender_actor_ref_bytes BLOB, receiver_actor_ref_bytes BLOB,
  sender_home_station_peer_id TEXT, receiver_home_station_peer_id TEXT,
  message TEXT, state INTEGER, sequence INTEGER, last_event_hash BLOB,
  last_event_bytes BLOB, authority_confirmed INTEGER, created_at TEXT,
  responded_at TEXT
);
CREATE TABLE social_relationship_projections (
  owner_ptid TEXT, peer_ptid TEXT, request_id TEXT,
  accepted_event_id TEXT, accepted_event_hash BLOB, accepted_at TEXT,
  PRIMARY KEY (owner_ptid, peer_ptid)
);
"""
                )
            actor = FixtureActorRecord(
                ptid="ptid:alice",
                preferred_username="alice",
                name="Alice",
                summary="",
                icon="",
                image="",
                url="http://127.0.0.1:18080/actors/alice",
                federated_handle="@alice@127.0.0.1",
                home_station_peer_id="peer-sixwin",
                home_station_domain="127.0.0.1:18080",
                visibility=1,
                locator_seq=1,
            )
            peer = FixtureActorRecord(
                ptid="ptid:bob",
                preferred_username="bob",
                name="Bob",
                summary="",
                icon="",
                image="",
                url="http://127.0.0.1:18080/actors/bob",
                federated_handle="@bob@127.0.0.1",
                home_station_peer_id="peer-sixwin",
                home_station_domain="127.0.0.1:18080",
                visibility=1,
                locator_seq=1,
            )
            environment = {
                "PT_ACCEPTANCE_RUNTIME_KIND": "local-source",
                "PT_ACCEPTANCE_LOCAL_DATABASE": str(database),
            }
            with patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "acceptance_station_environment",
                return_value=environment,
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "verify_disposable_station_runtime",
            ), patch(
                "tooling.acceptance.fixtures.chat_native_reset."
                "_encode_social_proto",
                return_value=b"canonical-proto",
            ):
                seed_bound_contacts(
                    "http://127.0.0.1:18080",
                    "sixwin",
                    ((actor, peer),),
                    (actor, peer),
                )
                seed_bound_contacts(
                    "http://127.0.0.1:18080",
                    "sixwin",
                    ((actor, peer),),
                    (actor, peer),
                )

            with closing(sqlite3.connect(database)) as connection:
                request = connection.execute(
                    """
SELECT state, sequence, authority_confirmed
FROM social_friend_requests
"""
                ).fetchone()
                relationships = connection.execute(
                    """
SELECT owner_ptid, peer_ptid
FROM social_relationship_projections
ORDER BY owner_ptid
"""
                ).fetchall()
                memberships = connection.execute(
                    "SELECT count(*) FROM federation_station_membership"
                ).fetchone()[0]

            self.assertEqual(request, (2, 2, 1))
            self.assertEqual(
                relationships,
                [("ptid:alice", "ptid:bob"), ("ptid:bob", "ptid:alice")],
            )
            self.assertEqual(memberships, 1)

    def test_same_station_contact_seeds_canonical_postgres_projection(self) -> None:
        actor = FixtureActorRecord(
            ptid="ptid:alice",
            preferred_username="alice",
            name="Alice",
            summary="",
            icon="",
            image="",
            url="http://192.0.2.30:18132/actors/alice",
            federated_handle="@alice@station.example",
            home_station_peer_id="peer-station",
            home_station_domain="station.example",
            visibility=1,
            locator_seq=1,
        )
        peer = FixtureActorRecord(
            ptid="ptid:bob",
            preferred_username="bob",
            name="Bob",
            summary="",
            icon="",
            image="",
            url="http://192.0.2.30:18132/actors/bob",
            federated_handle="@bob@station.example",
            home_station_peer_id="peer-station",
            home_station_domain="station.example",
            visibility=1,
            locator_seq=1,
        )
        environment = {
            **DISPOSABLE_ENVIRONMENT,
            "PT_ACCEPTANCE_RUNTIME_KIND": "remote",
        }
        with patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "acceptance_station_environment",
            return_value=environment,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "verify_disposable_station_runtime",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "_encode_social_proto",
            return_value=b"canonical-proto",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset._remote_psql",
        ) as remote_psql:
            seed_bound_contacts(
                "http://192.0.2.30:18132",
                "chat-native-disposable-station",
                ((actor, peer),),
                (actor, peer),
            )

        remote_psql.assert_called_once()
        self.assertEqual(remote_psql.call_args.args[0], environment)
        sql = remote_psql.call_args.args[1]
        self.assertIn("INSERT INTO social_friend_requests", sql)
        self.assertIn("INSERT INTO social_relationship_projections", sql)
        self.assertIn("'ptid:alice'", sql)
        self.assertIn("'ptid:bob'", sql)
        self.assertIn("relationship_edge_count <> 2", sql)
        self.assertIn("federation_membership_count <> 1", sql)
        self.assertTrue(sql.rstrip().endswith("COMMIT;"))

    def test_reset_rejects_unknown_account_paths(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(
                RuntimeError,
                "unsupported native Chat fixture account",
            ):
                reset_local_client_storage(["../outside"], Path(directory))

    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_friend_request_lifecycle_removes_only_the_selected_pair(
        self,
    ) -> None:
        sender_ptid = "ptid:v1:actor:peers:p:alice:fingerprint"
        receiver_ptid = "ptid:v1:actor:peers:p:bob:fingerprint"
        with patch.dict(
            os.environ,
            {"CHAT_ACCEPTANCE_RESET": "1"},
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "deploy_environment",
            return_value=DISPOSABLE_ENVIRONMENT,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "acceptance_station_environment",
            return_value=DISPOSABLE_ENVIRONMENT,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "verify_disposable_station_runtime",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset._remote_psql",
        ) as remote_psql:
            prepare_local_friend_request_lifecycle(
                "chat-native-acceptance",
                sender_ptid,
                receiver_ptid,
            )

        sql = remote_psql.call_args.args[1]
        self.assertIn("DELETE FROM follows", sql)
        self.assertIn(sender_ptid, sql)
        self.assertIn(receiver_ptid, sql)
        self.assertIn(
            "friend-request lifecycle relationship reset is incomplete",
            sql,
        )

    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_social_fixture_follow_reset_removes_all_selected_actor_edges(
        self,
    ) -> None:
        ptids = (
            "ptid:v1:actor:peers:p:alice:fingerprint",
            "ptid:v1:actor:peers:p:bob:fingerprint",
            "ptid:v1:actor:peers:p:carol:fingerprint",
        )
        with patch.dict(
            os.environ,
            {"CHAT_ACCEPTANCE_RESET": "1"},
            clear=True,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "acceptance_station_environment",
            return_value=DISPOSABLE_ENVIRONMENT,
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset."
            "verify_disposable_station_runtime",
        ), patch(
            "tooling.acceptance.fixtures.chat_native_reset._remote_psql",
        ) as remote_psql:
            reset_fixture_follow_edges(
                DISPOSABLE_ENVIRONMENT["PT_ACCEPTANCE_STATION_URL"],
                "chat-native-acceptance",
                ptids,
            )

        sql = remote_psql.call_args.args[1]
        self.assertIn("DELETE FROM follows", sql)
        self.assertIn("follower_id IN", sql)
        self.assertIn("following_id IN", sql)
        for ptid in ptids:
            self.assertIn(ptid, sql)
        self.assertIn(
            "Social relationship reset left stale follow edges",
            sql,
        )

    def test_remote_transport_requires_strict_host_verification(self) -> None:
        transport = _remote_transport(DISPOSABLE_ENVIRONMENT)
        command = transport.command_prefix()

        self.assertIn("StrictHostKeyChecking=yes", command)
        self.assertNotIn("StrictHostKeyChecking=no", command)

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset._remote_psql"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.verify_disposable_station_runtime"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.acceptance_station_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    def test_cross_station_contact_seeds_complete_accepted_relationship(
        self,
        _environment,
        _runtime,
        remote_psql,
    ) -> None:
        actor = FixtureActorRecord(
            ptid="ptid:v1:actor:peers:p:alice:local",
            preferred_username="alice",
            name="Alice",
            summary="",
            icon="",
            image="",
            url="https://station-four.example/actors/alice",
            federated_handle="@alice@station-four.example",
            home_station_peer_id="station-four",
            home_station_domain="station-four.example",
            visibility=1,
            locator_seq=1,
        )
        peer = FixtureActorRecord(
            ptid="ptid:v1:actor:peers:p:bob:remote",
            preferred_username="bob",
            name="Bob",
            summary="",
            icon="",
            image="",
            url="https://station-five.example/actors/bob",
            federated_handle="@bob@station-five.example",
            home_station_peer_id="station-five",
            home_station_domain="station-five.example",
            visibility=1,
            locator_seq=1,
        )

        seed_bound_contacts(
            "http://192.0.2.30:18132",
            "chat-native-acceptance",
            ((actor, peer),),
            (actor, peer),
        )

        sql = remote_psql.call_args.args[1]
        self.assertIn("INSERT INTO follows", sql)
        self.assertIn("INSERT INTO federation", sql)
        self.assertIn("INSERT INTO federation_station_membership", sql)
        self.assertIn("INSERT INTO social_friend_requests", sql)
        self.assertIn("INSERT INTO social_relationship_projections", sql)
        self.assertNotIn("INSERT INTO friend_chat_friend_requests", sql)
        self.assertNotIn("DELETE FROM touch_actor", sql)
        self.assertIn("ON CONFLICT (federated_handle) DO UPDATE SET", sql)
        self.assertIn("touch_actor.origin = 'remote_cached'", sql)
        self.assertIn(
            "cross-Station remote Actor projection is incomplete",
            sql,
        )
        self.assertIn("authority_confirmed", sql)
        self.assertIn("canonical accepted Friend Request projection", sql)
        self.assertIn("Chat fixture Federation membership", sql)
        self.assertIn("federation_membership_count <> 2", sql)
        self.assertIn("LOCK TABLE follows IN SHARE ROW EXCLUSIVE MODE", sql)
        self.assertIn(
            "ON CONFLICT (follower_id, following_id) DO NOTHING",
            sql,
        )
        self.assertIn(
            "SELECT actor_id AS follower_id, peer_id AS following_id",
            sql,
        )
        self.assertIn(
            "SELECT peer_id AS follower_id, actor_id AS following_id",
            sql,
        )
        self.assertIn("relationship_edge_count <> 2", sql)
        self.assertIn(
            "cross-Station accepted relationship is incomplete",
            sql,
        )

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset._remote_psql"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.verify_disposable_station_runtime"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.acceptance_station_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    def test_same_station_contact_reuses_local_actor(
        self,
        _environment,
        _runtime,
        remote_psql,
    ) -> None:
        actor = FixtureActorRecord(
            ptid="ptid:v1:actor:peers:p:bob:local",
            preferred_username="bob",
            name="Bob",
            summary="",
            icon="",
            image="",
            url="https://station-five.example/actors/bob",
            federated_handle="@bob@station-five.example",
            home_station_peer_id="station-five",
            home_station_domain="station-five.example",
            visibility=1,
            locator_seq=1,
        )
        peer = FixtureActorRecord(
            ptid="ptid:v1:actor:peers:p:carol:local",
            preferred_username="carol",
            name="Carol",
            summary="",
            icon="",
            image="",
            url="https://station-five.example/actors/carol",
            federated_handle="@carol@station-five.example",
            home_station_peer_id="station-five",
            home_station_domain="station-five.example",
            visibility=1,
            locator_seq=1,
        )

        seed_bound_contacts(
            "http://192.0.2.30:18132",
            "chat-native-acceptance",
            ((actor, peer),),
            (actor, peer),
        )

        sql = remote_psql.call_args.args[1]
        self.assertNotIn("INSERT INTO touch_actor", sql)
        self.assertIn("same-Station peer Actor projection is incomplete", sql)
        self.assertIn("INSERT INTO social_relationship_projections", sql)
        self.assertIn("fed_chat_", sql)
        self.assertIn("federation_membership_count <> 1", sql)

    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.SshTransport.run_argv"
    )
    @patch.dict(os.environ, {"CHAT_ACCEPTANCE_RESET": "1"})
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.verify_disposable_station_runtime"
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset."
        "active_profile_environment",
        return_value={
            "PT_DEV_PROFILE": "chat-native-acceptance",
            "PT_STATION_MODE": "remote",
            "PT_STATION_URL": "http://192.0.2.30:18132",
            "PT_STATION_DEPLOY_ENV": "chat-native-acceptance",
        },
    )
    @patch(
        "tooling.acceptance.fixtures.chat_native_reset.deploy_environment",
        return_value=DISPOSABLE_ENVIRONMENT,
    )
    @patch("tooling.acceptance.fixtures.chat_native_reset.require_reset_lease", new=lambda: None)
    def test_station_reset_clears_sessions_and_restores_preset_credentials(
        self,
        _environment,
        _profile,
        _runtime,
        run,
    ) -> None:
        reset_station_chat_state("chat-native-acceptance")
        sql = run.call_args.kwargs["input_text"]
        self.assertIn("actor_sessions", CHAT_TABLES)
        self.assertIn("bot_registration", CHAT_TABLES)
        self.assertIn("message_publishing_grants", CHAT_TABLES)
        self.assertIn("message_publication_receipts", CHAT_TABLES)
        self.assertIn("message_publishing_rates", CHAT_TABLES)
        self.assertIn("notifications", CHAT_TABLES)
        self.assertIn("notification_unread_counts", CHAT_TABLES)
        self.assertIn("realtime_actor_event_sequences", CHAT_TABLES)
        self.assertIn("realtime_events", CHAT_TABLES)
        self.assertIn("friend_chat_friend_requests", RETIRED_CHAT_TABLES)
        self.assertIn("friend_chat_friendships", CHAT_TABLES)
        self.assertIn("TRUNCATE TABLE", sql)
        self.assertIn("FROM pg_tables", sql)
        self.assertIn("tablename = ANY", sql)
        self.assertIn("IF existing_tables IS NOT NULL", sql)
        self.assertNotIn(
            f"TRUNCATE TABLE {', '.join(CHAT_TABLES)}",
            sql,
        )
        self.assertIn(
            f"DROP TABLE IF EXISTS {', '.join(RETIRED_CHAT_TABLES)} CASCADE",
            sql,
        )
        self.assertIn("SELECT password_hash INTO STRICT preset_hash", sql)
        self.assertIn(
            "WHERE email IN ('alice@p.t', 'bob@p.t', 'carol@p.t')",
            sql,
        )
        self.assertIn(
            f"visibility = {INDEXED_ACTOR_VISIBILITY}",
            sql,
        )
        self.assertIn("updated_count <> 3", sql)
        self.assertIn("mutual_follow_count <> 6", sql)
        self.assertIn("WHERE kind IN ('b', 's')", sql)
        self.assertIn("WHERE type IN ('b', 's')", sql)
        self.assertIn("DELETE FROM touch_actor_meta", sql)
        self.assertIn("DELETE FROM touch_identity_keys", sql)
        self.assertIn("WITH preset_edges(follower_id, following_id)", sql)
        self.assertIn("INSERT INTO follows", sql)
        self.assertIn(
            "WHERE NOT EXISTS",
            sql,
        )
        self.assertNotIn("INSERT INTO friend_chat_friend_requests", sql)
        self.assertNotIn("INSERT INTO social_friend_requests", sql)
        for actor in ("alice", "bob", "carol"):
            self.assertIn(
                f"SELECT id, ptid INTO STRICT {actor}_actor_id, {actor}_actor_ptid",
                sql,
            )
            self.assertIn(
                f"coalesce({actor}_actor_ptid, '') ~ '^ptid:.+$'",
                sql,
            )
        self.assertIn("native Chat preset actor PTIDs are invalid", sql)
        self.assertNotIn("_actor_id::text", sql)
        for table in AGENT_RUNTIME_TABLES:
            self.assertIn(f"'{table}'", sql)
        for table in SIGNED_SOCIAL_TABLES:
            self.assertIn(f"'{table}'", sql)
        self.assertIn("ARRAY['social_comments', 'social_reactions']", sql)
        self.assertIn("'DELETE FROM %I.%I WHERE post_class = %L'", sql)
        self.assertIn("current_schema(), projection_table, 'public'", sql)

    def test_actor_root_reset_covers_original_signed_social_store_family(self) -> None:
        root = Path(__file__).resolve().parents[4]
        infrastructure = root / "apps/station/app/subserver/social/infrastructure"
        declared = set()
        for path in infrastructure.glob("feed*.go"):
            if path.name.endswith("_test.go"):
                continue
            declared.update(re.findall(
                r'func \([^)]*\) TableName\(\) string\s*\{\s*return "(social_feed_[^"]+)"',
                path.read_text(),
            ))
        self.assertTrue(declared)
        self.assertEqual(declared, {
            table for table in SIGNED_SOCIAL_TABLES if table.startswith("social_feed_")
        })
        self.assertIn("social_public_posts", SIGNED_SOCIAL_TABLES)
        self.assertNotIn("social_comments", SIGNED_SOCIAL_TABLES)
        self.assertNotIn("social_reactions", SIGNED_SOCIAL_TABLES)
        self.assertNotIn("social_private_posts", SIGNED_SOCIAL_TABLES)
        self.assertFalse(set(SIGNED_SOCIAL_TABLES) & set(CHAT_TABLES))

    @patch.dict(os.environ, {"CHAT_ACCEPTANCE_RESET": "1"}, clear=True)
    def test_station_reset_requires_live_lease_even_with_boolean(self) -> None:
        with self.assertRaisesRegex(
            RuntimeError,
            "live station.reset lease",
        ):
            reset_station_chat_state("chat-native-acceptance")

    def test_station_reset_uses_only_canonical_chat_owner_tables(self) -> None:
        recovery_model = Path(__file__).resolve().parents[4] / (
            "apps/station/app/subserver/recovery/infrastructure/persistence/model.go"
        )
        recovery_tables = set(re.findall(
            r'func \([^)]*\) TableName\(\) string\s*\{\s*return "([^"]+)"',
            recovery_model.read_text(),
        ))
        self.assertTrue(recovery_tables)
        required_tables = {
            "actor_endpoint_directory_versions",
            "bot_registration",
            "conversation_attachment_audits",
            "conversation_authority_plans",
            "conversation_delivery_commitments",
            "conversation_delivery_receipts",
            "conversation_event_projection_grants",
            "conversation_events",
            "conversation_follower_heads",
            "conversation_follower_members",
            "conversation_follower_pending_events",
            "conversation_follower_states",
            "conversation_read_cursors",
            "federation_delivery_inbox",
            "federation_delivery_outbox",
            "key_exchange_content_prekey_claim_receipts",
            "key_exchange_content_prekey_pools",
            "key_exchange_content_prekey_publication_receipts",
            "key_exchange_content_prekeys",
            "key_exchange_direct_fetch_receipts",
            "key_exchange_identity_keys",
            "key_exchange_mls_fetch_receipts",
            "message_publication_receipts",
            "message_publishing_grants",
            "message_publishing_rates",
            "notification_unread_counts",
            "notifications",
            "realtime_actor_event_sequences",
            "realtime_events",
            "social_friend_request_commands",
            "social_friend_request_effects",
            "social_friend_requests",
            "social_relationship_projections",
        }

        self.assertEqual((required_tables | recovery_tables) - set(CHAT_TABLES), set())
        self.assertFalse(
            [table for table in CHAT_TABLES if table.startswith("messaging_")]
        )
        self.assertEqual(set(CHAT_TABLES) & set(RETIRED_CHAT_TABLES), set())
        self.assertNotIn("touch_actor", CHAT_TABLES)
        self.assertNotIn("touch_actor", RETIRED_CHAT_TABLES)
        self.assertEqual(
            {
                "conversation_command_proposals",
                "envelope_idempotency",
                "envelope_inbox",
                "envelope_outbox",
                "federated_endpoint_manifests",
                "messaging_event_projection_targets",
                "messaging_follower_conversations",
                "messaging_follower_event_receipts",
                "messaging_follower_members",
                "messaging_follower_pending_events",
            }
            - set(RETIRED_CHAT_TABLES),
            set(),
        )

    def test_station_reset_includes_agent_runtime_authority_tables(self) -> None:
        required_tables = {
            "agent_conversations",
            "agent_messages",
            "agent_providers",
            "agent_credential_pool",
            "agent_turns",
            "agent_turn_attempts",
            "agent_turn_events",
            "agent_turn_traces",
            "agent_client_capability_leases",
            "agent_executor_leases",
        }
        self.assertEqual(required_tables - set(AGENT_RUNTIME_TABLES), set())
        self.assertEqual(set(AGENT_RUNTIME_TABLES) & set(CHAT_TABLES), set())
        self.assertEqual(
            set(AGENT_RUNTIME_TABLES) & set(RETIRED_CHAT_TABLES), set()
        )
        # Reference/catalog seed data must survive the actor reset.
        self.assertNotIn("agents", AGENT_RUNTIME_TABLES)
        self.assertNotIn("agent_skills", AGENT_RUNTIME_TABLES)


if __name__ == "__main__":
    unittest.main()
