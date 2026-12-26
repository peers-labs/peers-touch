"""Tests for the dashboard operator identity resolution seam."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from tooling.acceptance.core.dashboard_auth import (
    ENV_ACCESS_CLIENT_BIN,
    ENV_DASHBOARD_TOKEN,
    ENV_OWNER_ACTOR_EMAIL,
    ENV_OWNER_ACTOR_PASSWORD,
    DashboardAuthUnavailable,
    mint_owner_actor_token,
    owner_actor_credentials,
    platform_owner_token,
    resolve_platform_token,
)
from tooling.acceptance.core.errors import BlockedError
from tooling.acceptance.provisioners.relay_attachment import RelayAttachmentFixture


def _completed(stdout="", stderr="", code=0):
    return SimpleNamespace(returncode=code, stdout=stdout, stderr=stderr)


class DashboardAuthTests(unittest.TestCase):
    def test_platform_token_requires_three_jwt_parts(self):
        with patch.dict("os.environ", {ENV_DASHBOARD_TOKEN: "a.b.c"}, clear=False):
            self.assertEqual(platform_owner_token(), "a.b.c")
        with patch.dict("os.environ", {ENV_DASHBOARD_TOKEN: "only-two.parts"}, clear=False):
            self.assertIsNone(platform_owner_token())
        with patch.dict("os.environ", {ENV_DASHBOARD_TOKEN: "   "}, clear=False):
            self.assertIsNone(platform_owner_token())

    def test_owner_credentials_require_both_parts(self):
        env = {ENV_OWNER_ACTOR_EMAIL: "owner@p.t", ENV_OWNER_ACTOR_PASSWORD: "1"}
        self.assertEqual(owner_actor_credentials(env), ("owner@p.t", "1"))
        self.assertIsNone(owner_actor_credentials({ENV_OWNER_ACTOR_EMAIL: "owner@p.t"}))
        self.assertIsNone(owner_actor_credentials({ENV_OWNER_ACTOR_PASSWORD: "1"}))

    def test_mint_owner_token_via_prebuilt_binary(self):
        captured = {}

        def runner(command, **kwargs):
            captured["command"] = command
            captured["env"] = kwargs["env"]
            captured["cwd"] = kwargs["cwd"]
            return _completed(stdout='{"token": "h.p.s", "ptid": "ptid:x"}')

        env = {ENV_ACCESS_CLIENT_BIN: "/tmp/access-client"}
        token = mint_owner_actor_token(
            "http://station:18080/", "owner@p.t", "pw", environ=env, run=runner
        )
        self.assertEqual(token, "h.p.s")
        self.assertEqual(captured["command"], ["/tmp/access-client"])
        self.assertIsNone(captured["cwd"])
        self.assertEqual(captured["env"]["PT_ACCESS_CLIENT_STATION"], "http://station:18080")
        self.assertEqual(captured["env"]["PT_ACCESS_CLIENT_EMAIL"], "owner@p.t")

    def test_mint_owner_token_failures_are_loud(self):
        env = {ENV_ACCESS_CLIENT_BIN: "/tmp/ac"}
        with self.assertRaises(DashboardAuthUnavailable):
            mint_owner_actor_token("http://s", "e", "p", environ=env,
                                   run=lambda *a, **k: _completed(code=1, stderr="boom"))
        with self.assertRaises(DashboardAuthUnavailable):
            mint_owner_actor_token("http://s", "e", "p", environ=env,
                                   run=lambda *a, **k: _completed(stdout="not-json"))
        with self.assertRaises(DashboardAuthUnavailable):
            mint_owner_actor_token("http://s", "e", "p", environ=env,
                                   run=lambda *a, **k: _completed(stdout='{"token":"two.parts"}'))

    def test_resolve_prefers_injected_token(self):
        env = {ENV_DASHBOARD_TOKEN: "a.b.c",
               ENV_OWNER_ACTOR_EMAIL: "e", ENV_OWNER_ACTOR_PASSWORD: "p"}

        def forbidden(*_args, **_kwargs):
            raise AssertionError("runner must not be used when a token is injected")

        self.assertEqual(
            resolve_platform_token("http://s", environ=env, run=forbidden), "a.b.c"
        )

    def test_resolve_mints_from_credentials(self):
        env = {ENV_OWNER_ACTOR_EMAIL: "owner@p.t", ENV_OWNER_ACTOR_PASSWORD: "1",
               ENV_ACCESS_CLIENT_BIN: "/tmp/ac"}
        run = lambda *a, **k: _completed(stdout='{"token":"x.y.z"}')  # noqa: E731
        self.assertEqual(resolve_platform_token("http://s", environ=env, run=run), "x.y.z")

    def test_resolve_none_without_identity(self):
        self.assertIsNone(resolve_platform_token("http://s", environ={}))

    def test_resolve_raises_when_configured_credentials_fail(self):
        env = {ENV_OWNER_ACTOR_EMAIL: "e", ENV_OWNER_ACTOR_PASSWORD: "p",
               ENV_ACCESS_CLIENT_BIN: "/tmp/ac"}
        with self.assertRaises(DashboardAuthUnavailable):
            resolve_platform_token("http://s", environ=env,
                                   run=lambda *a, **k: _completed(code=2, stderr="bad"))

    def test_relay_dashboard_token_prefers_injected_owner_token(self):
        injected = "header.payload.signature"
        with patch.dict("os.environ", {ENV_DASHBOARD_TOKEN: injected}, clear=False):
            with patch(
                "tooling.acceptance.provisioners.relay_attachment.relay_json_request"
            ) as request:
                token = RelayAttachmentFixture.dashboard_token("http://station.invalid")
        self.assertEqual(token, injected)
        request.assert_not_called()

    def test_relay_dashboard_token_mints_owner_credentials(self):
        with patch.dict("os.environ", {}, clear=False):
            import os
            for key in (ENV_DASHBOARD_TOKEN, ENV_OWNER_ACTOR_EMAIL, ENV_OWNER_ACTOR_PASSWORD):
                os.environ.pop(key, None)
            with patch(
                "tooling.acceptance.provisioners.relay_attachment.resolve_platform_token",
                return_value="minted.jwt.token",
            ) as resolve, patch(
                "tooling.acceptance.provisioners.relay_attachment.relay_json_request"
            ) as request:
                token = RelayAttachmentFixture.dashboard_token("http://station.invalid")
        self.assertEqual(token, "minted.jwt.token")
        resolve.assert_called_once_with("http://station.invalid")
        request.assert_not_called()

    def test_relay_dashboard_token_requires_platform_identity(self):
        with patch.dict("os.environ", {}, clear=False):
            import os
            for key in (ENV_DASHBOARD_TOKEN, ENV_OWNER_ACTOR_EMAIL, ENV_OWNER_ACTOR_PASSWORD):
                os.environ.pop(key, None)
            with patch(
                "tooling.acceptance.provisioners.relay_attachment.relay_json_request"
            ) as request:
                with self.assertRaises(BlockedError):
                    RelayAttachmentFixture.dashboard_token("http://station.invalid")
        # The retired password login must not be attempted.
        request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
