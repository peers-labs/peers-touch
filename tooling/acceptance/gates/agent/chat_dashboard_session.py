"""Suite-owned Dashboard browser; scenarios attach to its authenticated session."""

from __future__ import annotations

import base64
import json
import os
import selectors
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from tooling.acceptance.gates.agent.native_agent_runner import REPO_ROOT, require

CALL_TIMEOUT_SECONDS = 90


class ChatDashboardSession:
    def __init__(self, runner: Any) -> None:
        self.runner = runner
        self.process: subprocess.Popen[str] | None = None
        self.model_access_fixtures: dict[str, dict[str, Any]] = {}
        self.live_provider_fixtures: dict[str, dict[str, Any]] = {}
        self.personal_provider_policy_fixture: dict[str, Any] | None = None
        self.native_cli_prepared = False
        self.request_sequence = 0
        self.pending_request: dict[str, Any] | None = None
        self.response_buffer = b""
        self.transport_error = ""
        self.late_responses: list[dict[str, Any]] = []

    def start(self) -> None:
        self.process = subprocess.Popen(
            ["node", str(REPO_ROOT / "tooling/acceptance/gates/agent/chat_dashboard_session.mjs")],
            cwd=REPO_ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True,
        )
        self.call("start", {
            "stationUrl": self.runner.station_url,
            "sourceCommit": self.runner.runtime_manifest["source"]["commit"],
            "sourceWorkspaceDigest": self.runner.runtime_manifest["source"].get("workspaceDigest", ""),
            # The Dashboard operator is the reviewed manifest actor. The mjs
            # signs in over the actor plane and mints a D15 owner delegated
            # token; the retired peers/peers local dashboard login is gone.
            "actorEmail": getattr(self.runner, "email", ""),
            "actorPassword": getattr(self.runner, "password", ""),
        })

    def call(self, action: str, payload: dict[str, Any] | None = None) -> Any:
        require(self.process is not None, "Dashboard Suite session is absent")
        require(self.process.stdin is not None and self.process.stdout is not None,
                "Dashboard Suite transport is absent")
        require(not self.transport_error, self.transport_error)
        if self.pending_request is not None:
            # A timeout does not cancel a mutation. Drain only its exact reply
            # before another action, including restoration, may be submitted.
            pending = self.pending_request
            response = self._response(time.monotonic())
            self._capture_response(pending["action"], response)
            self.late_responses.append({
                "requestId": pending["requestId"], "action": pending["action"],
                "ok": response.get("ok") is True, "error": response.get("error"),
            })
        self.request_sequence += 1
        self.pending_request = {"requestId": self.request_sequence, "action": action}
        deadline = time.monotonic() + CALL_TIMEOUT_SECONDS
        self.process.stdin.write(json.dumps({
            **self.pending_request, "payload": payload or {},
            "deadlineMs": int((time.time() + CALL_TIMEOUT_SECONDS) * 1000),
        }) + "\n")
        self.process.stdin.flush()
        response = self._response(deadline)
        self._capture_response(action, response)
        require(response.get("ok") is True,
                response.get("error") or f"Dashboard {action} failed")
        return response.get("value")

    def _response(self, deadline: float) -> dict[str, Any]:
        require(self.process is not None and self.process.stdout is not None
                and self.pending_request is not None, "Dashboard response has no pending request")
        with selectors.DefaultSelector() as selector:
            selector.register(self.process.stdout, selectors.EVENT_READ)
            while b"\n" not in self.response_buffer:
                require(bool(selector.select(max(0, deadline - time.monotonic()))),
                        f"Dashboard {self.pending_request['action']} timed out; "
                        "its response is pending and further dispatch is refused")
                chunk = os.read(self.process.stdout.fileno(), 65536)
                if not chunk:
                    self.transport_error = "Dashboard transport closed with an unconfirmed response"
                    require(False, self.transport_error)
                self.response_buffer += chunk
        line, self.response_buffer = self.response_buffer.split(b"\n", 1)
        try:
            response = json.loads(line)
        except (ValueError, UnicodeDecodeError):
            self.transport_error = "Dashboard transport returned an invalid response"
            require(False, self.transport_error)
        if (not isinstance(response, dict)
                or type(response.get("requestId")) is not int
                or response["requestId"] != self.pending_request["requestId"]):
            self.transport_error = "Dashboard response identity differs; transport is quarantined"
            require(False, self.transport_error)
        self.pending_request = None
        return response

    def _capture_response(self, action: str, response: dict[str, Any]) -> None:
        if response.get("screenshot"):
            value = response.get("value")
            provider_id = value.get("providerId", "") if isinstance(value, dict) else ""
            capture = (f"dashboard-{action}-{provider_id}" if response.get("ok") is True
                       else "dashboard-first-failure")
            self.runner.screenshots[capture] = base64.b64decode(
                response["screenshot"], validate=True,
            )

    def api(self, route: str, body: dict[str, Any] | None = None) -> Any:
        """Fixture setup/readback only; UI obligations use named browser actions."""
        return self.call("api", {"route": route, "body": body or {}})

    def create_fixture(self, provider_id: str, name: str, endpoint: str,
                       key: str, model: dict[str, Any]) -> dict[str, Any]:
        self.api("provider/create", {
            "provider_id": provider_id, "display_name": name,
            "base_url": endpoint, "protocol": "openai",
        })
        self.runner.chat_provider_fixture_ids.append(provider_id)
        self.api("credential/set", {"provider_id": provider_id, "api_key": key})
        self.api("model/create", {"provider_id": provider_id, **model})
        access = self.api("access/get", {"provider_id": provider_id})["access"]
        self.api("access/set", {**access, "grants": [{
            "actor_ptid": self.runner.actor_ptid, "all_actors": False,
            "model_id": model["model_id"], "all_models": False,
        }]})
        return self.api("provider/get", {"provider_id": provider_id})["provider"]

    def delete_fixture(self, provider_id: str) -> None:
        provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
        self.api("provider/delete", {"provider_id": provider_id, "version": provider["version"]})

    def create_native_cli_fixture(self, name: str) -> dict[str, Any]:
        """Use the original native-account UI and the adapter's real discovery."""
        adapter_id = self.runner.profile_env.get("PT_CLI_ADAPTER_ID", "trae-cli")
        reference = self.runner.profile_env.get("PT_CLI_NATIVE_ACCOUNT_FILES_FILE", "")
        require(bool(reference) and Path(reference).is_absolute() and Path(reference).is_file(),
                "The selected Profile requires PT_CLI_NATIVE_ACCOUNT_FILES_FILE")
        files = json.loads(Path(reference).read_text(encoding="utf-8"))
        require(isinstance(files, list) and 0 < len(files) <= 8
                and all(isinstance(file, dict) and isinstance(file.get("path"), str)
                        and isinstance(file.get("source"), str)
                        and Path(file["source"]).is_absolute()
                        and Path(file["source"]).is_file() for file in files),
                "The Profile's native account file references are invalid")
        # The browser owns the actual created IDs even when account/discovery fails.
        self.native_cli_prepared = True
        result = self.call("create-native-cli", {
            "adapterId": adapter_id, "name": name, "accountFiles": files,
        })
        require(isinstance(result, dict) and result.get("ready") is True
                and result.get("credentialWriteOnly") is True
                and bool(result.get("recordId")) and bool(result.get("modelIds"))
                and result.get("receiver", {}).get("visible") is True
                and result["receiver"].get("selectedName") == name
                and result["receiver"].get("visibleModelCount") == len(result["modelIds"])
                and result["receiver"].get("pendingAccountFiles") == 0,
                "The original native CLI configuration is not ready")
        access = self.api("access/get", {"provider_id": result["providerId"]})["access"]
        self.api("access/set", {**access, "grants": [{
            "actor_ptid": self.runner.actor_ptid, "all_actors": False,
            "all_models": True, "model_id": "",
        }]})
        return result

    def prepare_personal_provider_policy(self) -> dict[str, Any]:
        """Temporarily enable the original owned-connection recovery fixture."""
        require(self.personal_provider_policy_fixture is None,
                "This Suite already prepared the personal Provider policy")
        original = self.api("policy/get")["policy"]
        if original["personal_providers_enabled"]:
            return original
        # Own uncertain responses before mutation; preserve the AI user allow list.
        self.personal_provider_policy_fixture = original
        self.api("policy/set", {**original, "personal_providers_enabled": True})
        prepared = self.api("policy/get")["policy"]
        require(prepared["personal_providers_enabled"]
                and int(prepared["revision"]) == int(original["revision"]) + 1
                and prepared["ai_user_access"] == original["ai_user_access"],
                "The original personal Provider policy did not converge")
        return prepared

    def restore_personal_provider_policy(self) -> None:
        original = self.personal_provider_policy_fixture
        if original is None:
            return
        require(not getattr(self.runner, "first_turn_provider_fixture", None),
                "The owned personal Provider must be removed before policy restoration")
        current = self.api("policy/get")["policy"]
        if current != original:
            require(current["personal_providers_enabled"]
                    and int(current["revision"]) == int(original["revision"]) + 1
                    and current["ai_user_access"] == original["ai_user_access"],
                    "Provider policy changed outside this Suite; restore refused")
            self.api("policy/set", {**current,
                                   "personal_providers_enabled": original["personal_providers_enabled"]})
        restored = self.api("policy/get")["policy"]
        require(restored["personal_providers_enabled"] == original["personal_providers_enabled"]
                and restored["ai_user_access"] == original["ai_user_access"],
                "The Suite's personal Provider policy was not restored")
        self.personal_provider_policy_fixture = None

    def prepare_existing_live_provider(self, provider_id: str, key: str, endpoint: str) -> None:
        """Configure after reset and retain only non-secret restoration facts."""
        require(provider_id not in self.live_provider_fixtures,
                "This Suite already prepared the live Provider")
        provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
        credential = self.api("credential/status", {"provider_id": provider_id})["status"]
        self.live_provider_fixtures[provider_id] = {
            "original": provider, "credentialConfigured": bool(credential.get("configured")),
            "endpoint": endpoint,
        }
        if not credential.get("configured"):
            self.api("credential/set", {"provider_id": provider_id, "api_key": key})
            credential = self.api("credential/status", {"provider_id": provider_id})["status"]
            self.live_provider_fixtures[provider_id]["temporaryCredentialVersion"] = credential["version"]
            provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
        if not provider.get("enabled") or provider.get("base_url") != endpoint:
            self.api("provider/update", {
                "provider_id": provider_id, "version": provider["version"],
                "enabled": True, "base_url": endpoint,
            })

    def restore_live_providers(self) -> None:
        for provider_id, fixture in tuple(self.live_provider_fixtures.items()):
            current = self.api("provider/get", {"provider_id": provider_id})["provider"]
            original = fixture["original"]
            require(current.get("models") == original.get("models"),
                    "Live Provider models changed outside this Suite; restore refused")
            if (current.get("enabled"), current.get("base_url")) != (
                original.get("enabled"), original.get("base_url"),
            ):
                require(current.get("enabled") and current.get("base_url") == fixture["endpoint"],
                        "Live Provider configuration changed outside this Suite; restore refused")
                self.api("provider/update", {
                    "provider_id": provider_id, "version": current["version"],
                    "enabled": original["enabled"], "base_url": original["base_url"],
                })
            if not fixture["credentialConfigured"]:
                credential = self.api("credential/status", {"provider_id": provider_id})["status"]
                if credential.get("configured"):
                    require(credential["version"] == fixture.get("temporaryCredentialVersion"),
                            "Live credential changed outside this Suite; restore refused")
                    self.api("credential/delete", {
                        "provider_id": provider_id, "version": credential["version"],
                    })
            # Version zero is the unmaterialized catalog entry, as in the
            # original CLI fixture cleanup. Retire only the Suite-created row.
            if int(original["version"]) == 0:
                current = self.api("provider/get", {"provider_id": provider_id})["provider"]
                self.api("provider/delete", {
                    "provider_id": provider_id, "version": current["version"],
                })
            restored = self.api("provider/get", {"provider_id": provider_id})["provider"]
            credential = self.api("credential/status", {"provider_id": provider_id})["status"]
            require(restored.get("enabled") == original.get("enabled")
                    and restored.get("base_url") == original.get("base_url")
                    and bool(credential.get("configured")) == fixture["credentialConfigured"],
                    "The Suite's temporary live configuration was not restored")
            del self.live_provider_fixtures[provider_id]

    def grant_existing_model(
        self, provider_id: str, model_id: str, *, actor_ptids: tuple[str, ...] | None = None,
    ) -> None:
        """Temporarily grant the actual Suite actor without reading a vendor key."""
        actors = actor_ptids if actor_ptids is not None else (self.runner.actor_ptid,)
        require(bool(actors) and all(isinstance(actor, str) and actor.strip() for actor in actors)
                and len(set(actors)) == len(actors), "Suite model grant requires distinct explicit actors")
        provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
        credential = self.api("credential/status", {"provider_id": provider_id})["status"]
        require(provider.get("enabled") and credential.get("configured"),
                "The reviewed live Provider is not configured and enabled")
        require(any(model["id"] == model_id and model.get("enabled", True)
                    for model in provider.get("models", [])),
                "The reviewed live model is unavailable")
        original = self.api("access/get", {"provider_id": provider_id})["access"]
        requested_grants = [{
            "actor_ptid": actor, "all_actors": False,
            "model_id": model_id, "all_models": False,
        } for actor in actors]
        missing = [grant for grant in requested_grants if grant not in original["grants"]]
        fixture = self.model_access_fixtures.get(provider_id)
        if fixture is not None:
            # Repeated Suite calls reuse the recorded mutation (including the
            # lost-ack retry). Server drift or a request beyond the owned grant
            # set refuses reuse so a Suite never mutates authority it does not own.
            require(
                all(grant in fixture["grants"] for grant in requested_grants)
                and int(original["revision"]) == int(fixture["original"]["revision"]) + 1
                and sorted(json.dumps(row, sort_keys=True) for row in original["grants"])
                == sorted(json.dumps(row, sort_keys=True) for row in fixture["grants"]),
                "Provider access changed outside this Suite; grant reuse refused",
            )
            return
        if not missing:
            return
        # Record before mutation so cleanup owns a request with an uncertain response.
        fixture = {"original": original, "grants": [*original["grants"], *missing]}
        self.model_access_fixtures[provider_id] = fixture
        self.api("access/set", {**original, "grants": fixture["grants"]})

    def restore_model_access(self) -> None:
        def grants(value: dict[str, Any]) -> list[str]:
            return sorted(json.dumps(row, sort_keys=True) for row in value["grants"])

        for provider_id, fixture in tuple(self.model_access_fixtures.items()):
            current = self.api("access/get", {"provider_id": provider_id})["access"]
            original = fixture["original"]
            if current != original:
                require(grants(current) == grants(fixture)
                        and int(current["revision"]) == int(original["revision"]) + 1,
                        "Provider access changed outside this Suite; restore refused")
                self.api("access/set", {**current, "grants": original["grants"]})
            restored = self.api("access/get", {"provider_id": provider_id})["access"]
            require(grants(restored) == grants(original),
                    "The Suite's temporary live-model grant was not restored")
            del self.model_access_fixtures[provider_id]

    @contextmanager
    def live_image_model_probe(self, provider_id: str, model_id: str, endpoint: str):
        """Temporarily declare a candidate and route its unchanged vendor key."""
        self.grant_existing_model(provider_id, model_id)
        provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
        models = self.api("model/list", {"provider_id": provider_id})["models"]
        model, = [row for row in models if row.get("model_id") == model_id]
        require(provider.get("runtime_kind") in {"http", ""} and model.get("enabled"),
                "The candidate must be the original configured HTTP model")
        original_caps = model.get("capabilities") or {"flags": {}}
        candidate_caps = {**original_caps, "flags": {**original_caps.get("flags", {}), "image-input": True}}
        model_version = int(model["version"]) + 1
        restored_model_version = int(model["version"])
        try:
            self.api("provider/update", {
                "provider_id": provider_id, "version": provider["version"], "base_url": endpoint,
            })
            self.api("model/update", {
                "provider_id": provider_id, "model_id": model_id, "version": model["version"],
                "capabilities": candidate_caps,
            })
            yield {
                "providerId": provider_id, "modelId": model_id,
                "displayName": model["display_name"], "originalEndpoint": provider["base_url"],
                "candidateImageDeclaration": True,
            }
        finally:
            failures = []
            try:
                current_models = self.api("model/list", {"provider_id": provider_id})["models"]
                current, = [row for row in current_models if row.get("model_id") == model_id]
                require(int(current["version"]) in {int(model["version"]), model_version},
                        "The model revision changed outside this Suite; restore refused")
                if current.get("capabilities") != original_caps:
                    require(int(current["version"]) == model_version
                            and current.get("capabilities") == candidate_caps,
                            "The live model changed outside this Suite; restore refused")
                    self.api("model/update", {
                        "provider_id": provider_id, "model_id": model_id,
                        "version": current["version"], "capabilities": original_caps,
                    })
                restored_models = self.api("model/list", {"provider_id": provider_id})["models"]
                restored, = [row for row in restored_models if row.get("model_id") == model_id]
                require(restored.get("capabilities") == original_caps,
                        "The candidate's original capability declaration was not restored")
                restored_model_version = int(restored["version"])
            except Exception as error:
                failures.append(f"model restore: {error}")
            try:
                current_provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
                if current_provider["base_url"] != provider["base_url"]:
                    # The original model owner increments its parent's version
                    # for each model mutation, including our capability restore.
                    endpoint_version = int(provider["version"]) + 1 + (
                        restored_model_version - int(model["version"])
                    )
                    require(int(current_provider["version"]) == endpoint_version
                            and current_provider["base_url"] == endpoint,
                            "The live endpoint changed outside this Suite; restore refused")
                    self.api("provider/update", {
                        "provider_id": provider_id, "version": current_provider["version"],
                        "base_url": provider["base_url"],
                    })
                restored_provider = self.api("provider/get", {"provider_id": provider_id})["provider"]
                require(restored_provider["base_url"] == provider["base_url"],
                        "The original live endpoint was not restored")
            except Exception as error:
                failures.append(f"endpoint restore: {error}")
            require(not failures, "; ".join(failures))

    def stop(self) -> None:
        if self.process is None:
            return
        failures = []
        for name, restore in (
            ("model access", self.restore_model_access),
            ("live providers", self.restore_live_providers),
            ("personal Provider policy", self.restore_personal_provider_policy),
            ("native CLI profiles", lambda: self.call("cleanup-native-cli")
             if self.native_cli_prepared else None),
        ):
            try:
                restore()
            except Exception as error:
                failures.append(f"{name}: {error}")
        # Preserve the authenticated transport and remaining fixture facts so
        # the Suite owner can retry restoration before releasing its browser.
        require(not failures, "; ".join(failures))
        try:
            if self.process.poll() is None:
                self.call("stop")
                self.process.wait(timeout=15)
        finally:
            if self.process.poll() is None:
                self.process.terminate()
                try:
                    self.process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(timeout=5)
            if self.process.stdin:
                self.process.stdin.close()
            if self.process.stdout:
                self.process.stdout.close()
            self.process = None
