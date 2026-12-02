"""Fixture refusal and bounded cleanup, separate from Native product proof."""

from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from tooling.acceptance.gates.agent.thread_reading_fixture import ThreadReadingFixture


class ThreadReadingFixtureTests(unittest.TestCase):
    def runner(self):
        return SimpleNamespace(
            journey="first-turn", approved_profile="one-slave", actor_ptid="ptid:owned",
            runtime_manifest={"runId": "run-owned"},
            profile_env={"PT_STATION_DEPLOY_ENV": "reviewed-disposable"},
        )

    def fixture(self, runner=None, count="1"):
        transport = Mock()
        transport.run_argv.return_value.stdout = count
        deployment = {"PT_ACCEPTANCE_COMPOSE_PROJECT": "owned",
                      "PT_ACCEPTANCE_DISPOSABLE": "1"}
        with patch("tooling.acceptance.gates.agent.thread_reading_fixture.reviewed_remote_transport",
                   return_value=(transport, deployment)):
            fixture = ThreadReadingFixture(runner or self.runner(), "topic", "thread", "source")
        return fixture, transport

    def test_wrong_profile_and_unowned_topic_refuse_before_mutation(self):
        runner = self.runner()
        runner.approved_profile = "stable"
        with self.assertRaisesRegex(RuntimeError, "selected one-slave"):
            self.fixture(runner)
        with self.assertRaisesRegex(RuntimeError, "does not own"):
            self.fixture(count="0")

    def test_prepare_locks_original_scope_and_preserves_existing_messages(self):
        fixture, transport = self.fixture()
        samples = fixture.prepare()
        sql = transport.run_argv.call_args.kwargs["input_text"]
        self.assertEqual(len(samples), 6)
        self.assertTrue(all(len(row["id"]) <= 36 for row in samples))
        self.assertIn("FOR UPDATE", sql)
        self.assertIn("Thread fixture scope changed", sql)
        self.assertIn("c.actor_ptid='ptid:owned'", sql)
        self.assertIn("INSERT INTO agent_messages", sql)
        self.assertNotIn("UPDATE agent_messages", sql)
        self.assertNotIn("DELETE FROM", sql)
        with self.assertRaisesRegex(RuntimeError, "already prepared"):
            fixture.prepare()

    def test_uncertain_commit_remains_owned_for_exact_cleanup(self):
        fixture, transport = self.fixture()
        transport.run_argv.side_effect = RuntimeError("lost commit response")
        with self.assertRaisesRegex(RuntimeError, "lost commit"):
            fixture.prepare()
        self.assertTrue(fixture.prepared)
        transport.run_argv.side_effect = None
        transport.run_argv.return_value.stdout = "0"
        result = fixture.close()
        deletion = transport.run_argv.call_args_list[-2].kwargs["input_text"]
        self.assertIn("conversation_id='topic' AND thread_id='thread' AND id IN", deletion)
        self.assertNotIn("DELETE FROM agent_threads", deletion)
        self.assertEqual(result["status"], "clean")
        self.assertFalse(fixture.prepared)


if __name__ == "__main__":
    unittest.main()
