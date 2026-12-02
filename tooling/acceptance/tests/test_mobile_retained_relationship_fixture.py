from __future__ import annotations

import sqlite3
from contextlib import closing
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tooling.acceptance.fixtures import chat_native_reset as fixture


class MobileRetainedRelationshipFixtureTests(unittest.TestCase):
    def _database(self, path: Path) -> None:
        with closing(sqlite3.connect(path)) as connection, connection:
            connection.executescript("""
CREATE TABLE touch_actor (id INTEGER PRIMARY KEY, ptid TEXT);
INSERT INTO touch_actor VALUES (1, 'ptid:alice'), (2, 'ptid:bob'), (3, 'ptid:eve');
CREATE TABLE follows (follower_id INTEGER, following_id INTEGER);
INSERT INTO follows VALUES (1, 2), (2, 1), (1, 3), (3, 1);
CREATE TABLE social_friend_requests (
  request_id TEXT, sender_ptid TEXT, receiver_ptid TEXT
);
INSERT INTO social_friend_requests VALUES
  ('ab', 'ptid:alice', 'ptid:bob'), ('ba', 'ptid:bob', 'ptid:alice'),
  ('ae', 'ptid:alice', 'ptid:eve');
CREATE TABLE social_friend_request_commands (request_id TEXT, result_bytes BLOB);
INSERT INTO social_friend_request_commands VALUES
  ('ab', X'01'), ('ba', X'02'), ('ae', X'03');
CREATE TABLE social_friend_request_effects (
  request_id TEXT, actor_a_ptid TEXT, actor_b_ptid TEXT
);
INSERT INTO social_friend_request_effects VALUES
  ('ab', 'ptid:alice', 'ptid:bob'), ('ba', 'ptid:bob', 'ptid:alice'),
  ('orphan', 'ptid:alice', 'ptid:bob'), ('ae', 'ptid:alice', 'ptid:eve');
CREATE TABLE social_relationship_projections (owner_ptid TEXT, peer_ptid TEXT);
INSERT INTO social_relationship_projections VALUES
  ('ptid:alice', 'ptid:bob'), ('ptid:bob', 'ptid:alice'),
  ('ptid:alice', 'ptid:eve');
CREATE TABLE friend_chat_friendships (actor_ptid TEXT, peer_ptid TEXT, status INTEGER);
INSERT INTO friend_chat_friendships VALUES
  ('ptid:alice', 'ptid:bob', 2), ('ptid:bob', 'ptid:alice', 2),
  ('ptid:alice', 'ptid:eve', 2);
CREATE TABLE device_queue_lanes (device_id TEXT, consumer_epoch INTEGER, head INTEGER);
INSERT INTO device_queue_lanes VALUES ('alice-device', 43, 44);
CREATE TABLE device_queue_items (device_id TEXT, sequence INTEGER, payload BLOB);
INSERT INTO device_queue_items VALUES ('alice-device', 44, X'1234');
CREATE TABLE actor_devices (device_id TEXT, certificate BLOB);
INSERT INTO actor_devices VALUES ('alice-device', X'5678');
CREATE TABLE actor_sessions (session_id TEXT, device_id TEXT);
INSERT INTO actor_sessions VALUES ('retained-session', 'alice-device');
CREATE TABLE actor_identity_keys (actor_ptid TEXT, public_key BLOB);
INSERT INTO actor_identity_keys VALUES ('ptid:alice', X'9abc');
""")

    def _prepare(self, path: Path) -> None:
        environment = {
            "PT_ACCEPTANCE_RUNTIME_KIND": fixture.LOCAL_SOURCE_RUNTIME,
            "PT_ACCEPTANCE_LOCAL_DATABASE": str(path),
        }
        with (
            patch.object(fixture, "require_reset_lease") as lease,
            patch.object(fixture, "deploy_environment", return_value={}),
            patch.object(
                fixture, "acceptance_station_environment", return_value=environment,
            ),
            patch.object(fixture, "verify_disposable_station_runtime") as verify,
        ):
            fixture.prepare_local_friend_request_lifecycle(
                "reviewed-test-station", "ptid:alice", "ptid:bob",
                reset_authorized=True,
            )
            lease.assert_called_once()
            verify.assert_called_once_with(environment)

    def test_repeatable_pair_reset_preserves_other_relationships_and_messaging(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "station.sqlite"
            self._database(path)
            retained_tables = (
                "device_queue_lanes", "device_queue_items", "actor_devices",
                "actor_sessions", "actor_identity_keys",
            )
            with closing(sqlite3.connect(path)) as connection:
                before = {
                    table: connection.execute(f"SELECT * FROM {table}").fetchall()
                    for table in retained_tables
                }
            self._prepare(path)
            self._prepare(path)
            with closing(sqlite3.connect(path)) as connection:
                for table, rows in before.items():
                    self.assertEqual(
                        connection.execute(f"SELECT * FROM {table}").fetchall(), rows,
                    )
                self.assertEqual(
                    connection.execute("SELECT * FROM follows").fetchall(),
                    [(1, 3), (3, 1)],
                )
                for table in ("social_friend_requests", "social_friend_request_commands",
                              "social_friend_request_effects"):
                    self.assertEqual(
                        connection.execute(f"SELECT request_id FROM {table}").fetchall(),
                        [("ae",)],
                    )
                self.assertEqual(
                    connection.execute("SELECT * FROM social_relationship_projections").fetchall(),
                    [("ptid:alice", "ptid:eve")],
                )
                self.assertEqual(
                    connection.execute("SELECT * FROM friend_chat_friendships").fetchall(),
                    [("ptid:alice", "ptid:eve", 2)],
                )

    def test_incomplete_reset_rolls_back_every_pair_mutation(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "station.sqlite"
            self._database(path)
            with closing(sqlite3.connect(path)) as connection, connection:
                connection.executescript("""
CREATE TRIGGER retain_relationship BEFORE DELETE ON social_relationship_projections
BEGIN SELECT RAISE(IGNORE); END;
""")
            with self.assertRaisesRegex(RuntimeError, "reset is incomplete"):
                self._prepare(path)
            with closing(sqlite3.connect(path)) as connection:
                self.assertEqual(
                    connection.execute("SELECT count(*) FROM social_friend_requests").fetchone(),
                    (3,),
                )
                self.assertEqual(connection.execute("SELECT count(*) FROM follows").fetchone(), (4,))


if __name__ == "__main__":
    unittest.main()
