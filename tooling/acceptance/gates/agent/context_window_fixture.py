"""Exact-Topic PostgreSQL observation and commit failure for the U16 Journey."""

from __future__ import annotations

import json
import os
import re
import secrets
from typing import Any, TYPE_CHECKING

from tooling.acceptance.provisioners.remote_source_identity import reviewed_remote_transport

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


class ContextWindowFixture:
    def __init__(self, runner: AgentNativeJourney, topic_id: str, agent_id: str) -> None:
        if runner.approved_profile != "two" or not os.environ.get("PT_ACCEPTANCE_RUN_ID"):
            raise RuntimeError("Context window fixture requires the reviewed run-bound Profile two")
        for value in (topic_id, agent_id):
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value):
                raise RuntimeError("Invalid exact context fixture scope")
        self.runner, self.topic_id, self.agent_id = runner, topic_id, agent_id
        self.transport, deployment = reviewed_remote_transport(
            runner.profile_env["PT_STATION_DEPLOY_ENV"],
        )
        project = deployment.get("PT_ACCEPTANCE_COMPOSE_PROJECT", "")
        if deployment.get("PT_ACCEPTANCE_DISPOSABLE") != "1" or not re.fullmatch(
            r"[a-z0-9][a-z0-9_-]*", project,
        ):
            raise RuntimeError("Context window fixture requires its reviewed disposable Station")
        self.project = project
        self.name = "pt_u16_window_" + secrets.token_hex(8)
        self.armed = False
        self.closed = False
        owner_count = self.sql(
            "SELECT count(*) FROM agent_conversations WHERE "
            f"id={_literal(topic_id)} AND agent_id={_literal(agent_id)} "
            f"AND actor_ptid={_literal(runner.actor_ptid)};",
        )
        if owner_count != "1":
            raise RuntimeError("The run does not own the exact fixture Topic")

    def sql(self, statement: str) -> str:
        return self.transport.run_argv(
            [
                "docker", "exec", "-i", f"{self.project}-postgres-1",
                "sh", "-c", 'exec psql -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
            ],
            input_text=statement + "\n", timeout=30, check=True,
        ).stdout.strip()

    def snapshot(self) -> dict[str, Any] | None:
        # This is supporting DB evidence. Product/UI actions and actual model
        # requests remain the Journey's oracle.
        observed = self.sql(
            "SELECT row_to_json(w)::text FROM agent_context_windows w WHERE "
            f"conversation_id={_literal(self.topic_id)} ORDER BY branch_id;",
        )
        if not observed:
            return None
        lines = observed.splitlines()
        if len(lines) != 1:
            raise RuntimeError("The exact main Topic has ambiguous context windows")
        value = json.loads(lines[0])
        if not isinstance(value, dict) or value.get("conversation_id") != self.topic_id:
            raise RuntimeError("Invalid original context window readback")
        return value

    def fail_next_publication(self, expected_epoch: int) -> None:
        if self.armed or self.closed or expected_epoch < 2:
            raise RuntimeError("Invalid context window publication failure lifecycle")
        current = self.snapshot()
        if current is None or current.get("epoch") != expected_epoch - 1:
            raise RuntimeError("Failure fixture does not match the original epoch")
        # A private trigger is scoped to one run-owned Topic and its exact next
        # epoch. Every other row returns unchanged. It raises inside the real
        # window publication transaction, after the actual summary Provider call.
        self.armed = True
        self.sql(
            "BEGIN;\n"
            f"CREATE FUNCTION {self.name}() RETURNS trigger LANGUAGE plpgsql AS $u16body$\n"
            "BEGIN\n"
            f"  IF NEW.conversation_id={_literal(self.topic_id)} AND NEW.epoch={expected_epoch} THEN\n"
            f"    RAISE EXCEPTION 'U16_CONTEXT_WINDOW_COMMIT_FAILED:{self.name}';\n"
            "  END IF;\n"
            "  RETURN NEW;\n"
            "END;\n"
            "$u16body$;\n"
            f"CREATE TRIGGER {self.name} BEFORE INSERT OR UPDATE ON agent_context_windows "
            f"FOR EACH ROW EXECUTE FUNCTION {self.name}();\n"
            "COMMIT;",
        )

    def restore_publication(self) -> None:
        if not self.armed:
            return
        self.sql(
            "BEGIN;\n"
            f"DROP TRIGGER IF EXISTS {self.name} ON agent_context_windows;\n"
            f"DROP FUNCTION IF EXISTS {self.name}();\n"
            "COMMIT;",
        )
        self.armed = False

    def close(self) -> dict[str, Any]:
        self.restore_publication()
        count = self.sql(
            "SELECT (SELECT count(*) FROM pg_trigger WHERE "
            f"tgname={_literal(self.name)}) + "
            f"(SELECT count(*) FROM pg_proc WHERE proname={_literal(self.name)});",
        )
        if count != "0":
            raise RuntimeError("Exact context window failure fixture still exists")
        self.closed = True
        return {
            "status": "clean", "topicId": self.topic_id,
            "triggerRemoved": True, "functionRemoved": True,
            "evidenceRole": "supporting-profile-fixture",
        }
