"""Bounded durable reading data for the original first-turn Native Journey.

These are explicit reading samples, not generated Turns or model responses.
The Journey opens and operates the actual Thread UI against Station readback.
"""

from __future__ import annotations

import re
import secrets
from typing import TYPE_CHECKING, Any

from tooling.acceptance.provisioners.remote_source_identity import reviewed_remote_transport

if TYPE_CHECKING:
    from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


class ThreadReadingFixture:
    def __init__(self, runner: AgentNativeJourney, topic_id: str,
                 thread_id: str, source_id: str) -> None:
        if runner.journey != "first-turn" or runner.approved_profile != "one-slave":
            raise RuntimeError("Thread reading requires the selected one-slave first-turn Journey")
        if not runner.runtime_manifest.get("runId"):
            raise RuntimeError("Thread reading requires a run-bound runtime")
        for value in (topic_id, thread_id, source_id):
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,36}", value):
                raise RuntimeError("Invalid exact Thread reading scope")
        self.transport, deployment = reviewed_remote_transport(
            runner.profile_env["PT_STATION_DEPLOY_ENV"],
        )
        project = deployment.get("PT_ACCEPTANCE_COMPOSE_PROJECT", "")
        if deployment.get("PT_ACCEPTANCE_DISPOSABLE") != "1" or not re.fullmatch(
            r"[a-z0-9][a-z0-9_-]*", project,
        ):
            raise RuntimeError("Thread reading requires its reviewed disposable Station")
        self.project, self.topic_id, self.thread_id = project, topic_id, thread_id
        self.source_id, self.actor_ptid = source_id, runner.actor_ptid
        prefix = "tr-read-" + secrets.token_hex(6)
        self.messages = [
            {"id": f"{prefix}-{index}-{role}", "role": role, "content": (
                f"阅读样本 {index + 1}：请解释这一段 Thread 会话中的请求和回复如何保持对应关系，"
                "并保留足够长的原始问题用于验证单行截断。"
                if role == "user" else "\n\n".join(
                    f"阅读段落 {paragraph + 1}。请求、回复与时间来自同一个 Thread，"
                    "阅读位置属于当前界面。悬停时展示原文摘要，点击后定位原始请求。"
                    "离开底部后应保留阅读位置，回到底部后恢复跟随。"
                    for paragraph in range(4)
                )
            )}
            for index in range(3) for role in ("user", "assistant")
        ]
        self.prepared = False
        if self.sql("SELECT count(*) FROM agent_threads t JOIN agent_conversations c "
                    "ON c.id=t.conversation_id WHERE " + self.scope() + ";") != "1":
            raise RuntimeError("The run does not own the exact Thread source and Topic")

    def scope(self) -> str:
        return (f"t.id={_literal(self.thread_id)} AND c.id={_literal(self.topic_id)} "
                f"AND t.source_message_id={_literal(self.source_id)} "
                f"AND c.actor_ptid={_literal(self.actor_ptid)}")

    def sql(self, statement: str) -> str:
        return self.transport.run_argv(
            ["docker", "exec", "-i", f"{self.project}-postgres-1", "sh", "-c",
             'exec psql -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
            input_text=statement + "\n", timeout=30, check=True,
        ).stdout.strip()

    def prepare(self) -> list[dict[str, str]]:
        if self.prepared:
            raise RuntimeError("Thread samples already prepared")
        values = ",\n".join(
            f"({_literal(row['id'])},{_literal(row['role'])},{_literal(row['content'])},{i})"
            for i, row in enumerate(self.messages)
        )
        # Register before an uncertain commit response. Lock the original Topic
        # and refuse nonempty Threads; never rewrite existing conversation data.
        self.prepared = True
        self.sql(
            "BEGIN;\n"
            f"SELECT 1 FROM agent_conversations WHERE id={_literal(self.topic_id)} FOR UPDATE;\n"
            "DO $reading$ BEGIN IF (SELECT count(*) FROM agent_threads t JOIN "
            "agent_conversations c ON c.id=t.conversation_id WHERE " + self.scope() +
            ") <> 1 OR EXISTS (SELECT 1 FROM agent_messages WHERE thread_id=" +
            _literal(self.thread_id) + ") THEN RAISE EXCEPTION 'Thread fixture scope changed'; "
            "END IF; END $reading$;\n"
            "INSERT INTO agent_messages "
            "(id,conversation_id,thread_id,role,status,content,seq,created_at,updated_at) "
            "SELECT v.id," + _literal(self.topic_id) + "," + _literal(self.thread_id) +
            ",v.role,'completed',v.content,"
            "(SELECT COALESCE(max(seq),0) FROM agent_messages WHERE conversation_id=" +
            _literal(self.topic_id) + ")+v.ordinal+1,"
            "TIMESTAMP '2026-12-03 09:00:00'+v.ordinal*INTERVAL '1 minute',now() "
            "FROM (VALUES " + values + ") AS v(id,role,content,ordinal);\nCOMMIT;"
        )
        return self.messages

    def close(self) -> dict[str, Any]:
        ids = ",".join(_literal(row["id"]) for row in self.messages)
        self.sql(
            "BEGIN;\nDELETE FROM agent_messages WHERE conversation_id=" +
            _literal(self.topic_id) + " AND thread_id=" + _literal(self.thread_id) +
            f" AND id IN ({ids});\nCOMMIT;"
        )
        if self.sql(f"SELECT count(*) FROM agent_messages WHERE id IN ({ids});") != "0":
            raise RuntimeError("Thread reading samples remain")
        self.prepared = False
        return {"status": "clean", "threadId": self.thread_id, "sampleCount": 6,
                "evidenceRole": "supporting-reading-fixture"}
