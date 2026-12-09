"""Public Actor fixtures never exempt private Home Station credentials."""
from pathlib import Path
import unittest
from unittest.mock import patch

from tooling.acceptance.core import BlockedError, EnvironmentContract
from tooling.acceptance.fixtures.chat_native_actors import fixture_password
from tooling.acceptance.provisioners.home_station import HomeStationProvisioner


class HomeStationCredentialTests(unittest.TestCase):
    def prepare(self, password: str, provider_key: str = ""):
        owner = HomeStationProvisioner(EnvironmentContract(id="home-station"))
        profile = {"CHAT_NATIVE_DEMO_PASSWORD": password,
                   "PT_AGENT_PROVIDER_API_KEY": provider_key}
        with patch.object(owner, "_resolve_active_profile",
                          return_value=("one", Path("/unused"), 3, profile)):
            refs, values = owner.prepare_credentials()
        return owner, refs, values

    def test_public_fixture_retains_ref_and_value_without_global_digit_redaction(self):
        password = fixture_password()
        owner, refs, values = self.prepare(password, "private-provider-key")
        self.assertIn("profile:CHAT_NATIVE_DEMO_PASSWORD", refs)
        self.assertEqual(values["CHAT_NATIVE_DEMO_PASSWORD"], password)
        self.assertNotIn(password, owner.resolved_credential_values)
        self.assertIn("private-provider-key", owner.resolved_credential_values)

    def test_other_short_profile_password_is_rejected(self):
        with self.assertRaisesRegex(BlockedError, "too short"):
            self.prepare("xx")

    def test_private_password_remains_sensitive(self):
        owner, _, _ = self.prepare("private-password")
        self.assertIn("private-password", owner.resolved_credential_values)

    def test_public_password_does_not_exempt_short_provider_key(self):
        with self.assertRaisesRegex(BlockedError, "too short"):
            self.prepare(fixture_password(), "xx")


if __name__ == "__main__":
    unittest.main()
