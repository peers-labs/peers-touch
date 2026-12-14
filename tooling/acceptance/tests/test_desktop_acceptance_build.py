"""Synthetic build producer checks; these do not claim Desktop product proof."""

from __future__ import annotations

from contextlib import ExitStack
import fcntl
import json
import os
import plistlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from tooling.acceptance.core.errors import (
    BlockedError, EphemeralLaunchCleanupFailed, EphemeralLaunchTimeout,
)
from tooling.acceptance.core.execution_budget import ExecutionDeadline, deadline
from tooling.acceptance.core.launch_context import GateProcessLauncher
from tooling.acceptance.input_owners.native_toolchain import native_tool_observation
from tooling.acceptance.provisioners.desktop_acceptance_build import (
    BUILD_RESOURCE,
    DesktopAcceptanceBuild,
    file_digest,
    hash_output_inventory,
)
from tooling.acceptance.tests.synthetic_git import (
    run_synthetic_git, synthetic_git_environment,
)


class DesktopAcceptanceBuildTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        directory = Path(self.temporary.name)
        self.root = directory / "repo"
        self.root.mkdir()
        (self.root / "apps/desktop/src-tauri").mkdir(parents=True)
        self.tools = directory / "tools"
        self.tools.mkdir()
        self.git_environment = synthetic_git_environment()
        self.git_environment.pop("PT_ACCEPTANCE_PYTHON", None)
        (self.root / ".gitignore").write_text(".local/\napps/desktop/dist/\ntooling/distribution/build/\n")
        (self.root / "Makefile").write_text(
            f"export PATH := {self.tools}:/usr/bin:/bin:$(PATH)\n"
            "acceptance-driver-build-environment:\n"
            f"\t@\"{sys.executable}\" -c "
            "'import json,os; print(json.dumps({\"path\": os.environ[\"PATH\"]}))'\n"
        )
        (self.root / "apps/desktop/frontend.ts").write_text("first source")
        self.git("init", "-q")
        self.git("add", ".gitignore", "apps/desktop/frontend.ts", "Makefile")
        self.commit()
        self.frontend = """
from pathlib import Path
root = Path(ROOT)
state = root / '.local'
state.mkdir(exist_ok=True)
count = state / 'count'
count.write_text(str(int(count.read_text()) + 1 if count.exists() else 1))
(state / 'compiler-binary').write_bytes((root / 'apps/desktop/frontend.ts').read_bytes())
dist = root / 'apps/desktop/dist'
dist.mkdir(parents=True, exist_ok=True)
(dist / 'index.html').write_bytes((root / 'apps/desktop/frontend.ts').read_bytes())
"""
        self.bundle = """
import plistlib, shutil
from pathlib import Path
root = Path(ROOT)
app = root / '.local/bundler/Observed Name.app'
if app.exists():
    shutil.rmtree(app)
(app / 'Contents/MacOS').mkdir(parents=True)
(app / 'Contents/Resources/cua-driver').mkdir(parents=True)
(app / 'Contents/Resources/native-runtime').mkdir(parents=True)
with (app / 'Contents/Info.plist').open('wb') as stream:
    plistlib.dump({
        'CFBundleIdentifier': 'com.peers.touch.desktop.dev2',
        'CFBundlePackageType': 'APPL', 'CFBundleExecutable': 'actual-executable',
    }, stream)
shutil.copyfile(root / '.local/compiler-binary', app / 'Contents/MacOS/actual-executable')
(app / 'Contents/MacOS/actual-executable').chmod(0o755)
(app / 'Contents/Resources/cua-driver/worker').write_bytes(b'original-worker')
shutil.copy2(
    root / 'tooling/distribution/build/native-runtime/linux-amd64/native-cli-runtime',
    app / 'Contents/Resources/native-runtime/native-cli-runtime',
)
print('Bundling Observed Name.app (' + str(app) + ')', file=sys.stderr)
"""
        self.tool("pnpm", "if 'bundle' in sys.argv:\n"
                  + "\n".join("    " + line for line in self.bundle.splitlines())
                  + "\nelse:\n"
                  + "\n".join("    " + line for line in self.frontend.splitlines()))
        self.tool("cargo", """
import json
print(json.dumps({
    'reason': 'compiler-artifact', 'target': {'name': 'peers-touch-desktop'},
    'executable': ROOT + '/.local/compiler-binary',
}))
""")
        self.tool("node", "print('{\"inputs\": {}, \"externalSources\": []}')\n")
        self.tool("rustc", "")
        self.environment = patch.dict(os.environ, {
            **self.git_environment,
            "PATH": f"{self.tools}:{self.git_environment['PATH']}:{os.environ['PATH']}",
            "PT_ACCEPTANCE_RUN_ID": "",
        }, clear=True)
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.platform = patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.platform.system",
            return_value="Linux",
        )
        self.platform.start()
        self.addCleanup(self.platform.stop)

    def git(self, *argv: str) -> None:
        run_synthetic_git(self.root, *argv, environment=self.git_environment)

    def commit(self) -> None:
        self.git(
            "-c", "user.name=Synthetic Build", "-c", "user.email=build@example.invalid",
            "commit", "-qm", "synthetic source",
        )

    def tool(self, name: str, body: str, version: str = "1.0") -> None:
        if name == "node":
            body = """
import json
from pathlib import Path
if '--eval' in sys.argv:
    helper = (Path(ROOT) / 'tooling/distribution/build/native-runtime/linux-amd64/native-cli-runtime').resolve()
    helper.parent.mkdir(parents=True, exist_ok=True)
    material = Path(ROOT) / '.local/native-input'
    helper.write_bytes(material.read_bytes() if material.exists() else b'original-native-helper')
    helper.chmod(0o755)
    print(json.dumps({
        'output': str(helper), 'os': 'linux', 'arch': 'amd64',
        'resources': {'../../../tooling/distribution/build/native-runtime/linux-amd64/native-cli-runtime':
                      'native-runtime/native-cli-runtime'},
    }))
    raise SystemExit(0)
""" + body
        path = self.tools / name
        path.write_text(
            f"#!{sys.executable}\nimport sys\n"
            f"ROOT = {str(self.root)!r}\n"
            f"if sys.argv[1:] in [['--version'], ['-vV']]:\n"
            f"    print({version!r}); raise SystemExit(0)\n"
            + body,
        )
        path.chmod(0o755)

    def count(self) -> int:
        return int((self.root / ".local/count").read_text())

    def test_native_helper_target_bytes_and_bundle_map_participate_in_identity(self) -> None:
        build = DesktopAcceptanceBuild(self.root)
        build.ensure()
        identity = build.observation["identity"]
        helper = identity["nativeRuntimeHelper"]
        helper_path = Path(helper["output"])
        self.assertEqual(build.environment["PT_NATIVE_RUNTIME_HELPER"], str(helper_path))
        self.assertEqual(helper["sha256"], file_digest(helper_path))
        self.assertEqual(identity["localInputs"][str(helper_path)], helper["sha256"])
        self.assertEqual(json.loads(identity["tauriConfig"])["bundle"]["resources"], helper["resources"])
        build.ensure()
        self.assertEqual(self.count(), 1)
        (self.root / ".local/native-input").write_bytes(b"changed original helper")
        build.ensure()
        self.assertEqual(self.count(), 1)
        self.assertEqual(build.observation["frontendReuse"], "VERIFIED_STAGE")
        self.assertNotEqual(build.observation["identity"]["nativeRuntimeHelper"]["sha256"], helper["sha256"])

    def test_macos_bundle_publication_and_closed_warm_reuse(self) -> None:
        prefix = "tooling.acceptance.provisioners.desktop_acceptance_build"
        (self.root / "apps/desktop/src-tauri/tauri.conf.json").write_text(
            '{"identifier":"com.peers.touch.desktop.dev2"}',
        )
        build = DesktopAcceptanceBuild(self.root)
        # Installed toolchains are covered separately; this test exercises the
        # actual bundle stage, its observed output path and complete receipt.
        original_identity, original_run = build._identity, build._run
        def identity():
            with patch(prefix + ".platform.system", return_value="Linux"):
                return original_identity()
        def sign(bundle, identifier):
            self.assertEqual(identifier, "com.peers.touch.desktop.dev2")
            binary = bundle / "Contents/MacOS/actual-executable"
            binary.write_bytes(binary.read_bytes() + b"-signed")
        with patch(prefix + ".platform.system", return_value="Darwin"), patch.object(
            build, "_identity", side_effect=identity,
        ), patch.object(build, "_sign_application", side_effect=sign), patch.object(
            build, "_run", wraps=original_run,
        ) as run:
            build.ensure()
            descriptor = build.application_bundle
            self.assertTrue(descriptor["path"].endswith("Observed Name.app"))
            self.assertTrue(descriptor["executablePath"].endswith("actual-executable"))
            self.assertEqual(build.binary.read_bytes(), b"first source-signed")
            self.assertEqual(
                descriptor["executableSha256"], file_digest(build.binary),
            )
            bundle_call = next(item for item in run.call_args_list if item.kwargs.get("stage") == "application-bundle")
            self.assertIn("--no-binary-patching", bundle_call.args[0])
            build.ensure()
            self.assertEqual(build.observation["reuse"], "VERIFIED_BUILD")
            self.assertEqual(self.count(), 1)
            app = Path(descriptor["path"])
            for mutation in ("extra", "worker", "mode", "missing"):
                with self.subTest(mutation=mutation):
                    if mutation == "extra":
                        (app / "unexpected").write_bytes(b"extra")
                    elif mutation == "worker":
                        (app / "Contents/Resources/cua-driver/worker").write_bytes(b"drift")
                    elif mutation == "mode":
                        (app / "Contents").chmod(0o700)
                    else:
                        (app / "Contents/Info.plist").unlink()
                    build.ensure()
                    self.assertEqual(build.observation["reuse"], "COLD_BUILD")
            self.assertEqual(self.count(), 1)
            self.assertEqual(sum(
                item.kwargs.get("stage") == "application-bundle" for item in run.call_args_list
            ), 5)

    @unittest.skipUnless(sys.platform == "darwin", "actual macOS bundle signature")
    def test_macos_signature_binds_original_identity_and_rejects_plist_drift(self) -> None:
        bundle = self.root / ".local/signature/Original.app"
        macos = bundle / "Contents/MacOS"
        macos.mkdir(parents=True)
        source = self.tools / "signature.c"
        source.write_text("int main(void) { return 0; }\n")
        binary = macos / "original-executable"
        subprocess.run(
            ["/usr/bin/xcrun", "clang", str(source), "-o", str(binary)],
            check=True, capture_output=True, timeout=10,
        )
        plist = bundle / "Contents/Info.plist"
        original = {
            "CFBundleIdentifier": "com.example.original",
            "CFBundleExecutable": binary.name, "CFBundlePackageType": "APPL",
        }
        plist.write_bytes(plistlib.dumps(original))
        build = DesktopAcceptanceBuild(self.root)
        build._ends = time.monotonic() + 15
        before = file_digest(binary)
        build._sign_application(bundle, original["CFBundleIdentifier"])
        self.assertNotEqual(file_digest(binary), before)
        original["CFBundleIdentifier"] = "com.example.changed"
        plist.write_bytes(plistlib.dumps(original))
        rejected = subprocess.run(
            ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(bundle)],
            capture_output=True, timeout=5,
        )
        self.assertNotEqual(rejected.returncode, 0)

    def test_macos_signing_failure_cannot_publish_an_unsigned_build(self) -> None:
        prefix = "tooling.acceptance.provisioners.desktop_acceptance_build"
        (self.root / "apps/desktop/src-tauri/tauri.conf.json").write_text(
            '{"identifier":"com.peers.touch.desktop.dev2"}',
        )
        build = DesktopAcceptanceBuild(self.root)
        original_identity = build._identity

        def identity():
            with patch(prefix + ".platform.system", return_value="Linux"):
                return original_identity()

        with patch(prefix + ".platform.system", return_value="Darwin"), patch.object(
            build, "_identity", side_effect=identity,
        ), patch.object(
            build, "_sign_application", side_effect=build._blocked("signature rejected"),
        ):
            with self.assertRaisesRegex(BlockedError, "signature rejected"):
                build.ensure()
        self.assertFalse(build.binary.exists())
        self.assertFalse((self.root / ".local/acceptance/apps/Observed Name.app").exists())
        self.assertEqual(build.observation["status"], "FAILED")

    def test_private_worker_bytes_invalidate_the_verified_binary(self) -> None:
        worker = self.root / ".local/tools/cua-driver"
        worker.mkdir(parents=True)
        executable = worker / "cua-driver"
        executable.write_bytes(b"first pinned worker")
        (worker / "manifest.json").write_text('{"sourceRevision":"synthetic"}')
        DesktopAcceptanceBuild(self.root).ensure()
        self.assertEqual(DesktopAcceptanceBuild(self.root).ensure().is_file(), True)
        self.assertEqual(self.count(), 1)
        executable.write_bytes(b"changed pinned worker")
        rebuilt = DesktopAcceptanceBuild(self.root)
        rebuilt.ensure()
        self.assertEqual(rebuilt.observation["reuse"], "COLD_BUILD")
        self.assertEqual(self.count(), 1)
        self.assertEqual(rebuilt.observation["frontendReuse"], "VERIFIED_STAGE")

    def test_default_budget_covers_cold_build_and_complete_input_rechecks(self) -> None:
        build = DesktopAcceptanceBuild(self.root)
        original_identity = build._identity
        original_clock = time.monotonic
        elapsed = 0.0

        def observe():
            nonlocal elapsed
            # Model full installation inventories without a long wall-clock
            # sleep. Every identity pass still executes the real owner.
            elapsed += 60.0
            return original_identity()

        with patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.time.monotonic",
            side_effect=lambda: original_clock() + elapsed,
        ), patch.object(build, "_identity", side_effect=observe) as identity:
            binary = build.ensure()
        self.assertEqual(identity.call_count, 3)
        self.assertEqual(elapsed, 180.0)
        self.assertEqual(self.count(), 1)
        self.assertTrue(binary.is_file())
        self.assertEqual(build.observation["status"], "READY")
        self.assertGreaterEqual(build.observation["durationSeconds"], elapsed)
        self.assertLess(build.observation["durationSeconds"], build.timeout)

    @unittest.skipUnless(sys.platform == "darwin", "actual macOS installed input owner")
    def test_native_installation_drift_invalidates_both_build_receipts(self) -> None:
        prefix = "tooling.acceptance.provisioners.desktop_acceptance_build"
        (self.root / "apps/desktop/src-tauri/tauri.conf.json").write_text(
            '{"identifier":"com.peers.touch.desktop.dev2"}',
        )
        native_source = self.tools / "native.c"
        native_source.write_text("int main(void) { return 0; }\n")
        native_binary = self.tools / "native"
        subprocess.run(
            ["/usr/bin/xcrun", "clang", str(native_source), "-o", str(native_binary)],
            check=True, capture_output=True, timeout=10,
        )
        installed = {"rust": {"bytes": "compiler1"}, "sdk": {"bytes": "sdk1"}}
        rust = {
            "installation": installed["rust"],
            "tools": {"cargo": {"delegate": "cargo"}, "rustc": {"delegate": "rustc"}},
        }
        observed_environments = []

        def acquire_sdk(cwd, environment):
            self.assertEqual(cwd, (self.root / "apps/desktop/src-tauri").resolve())
            observed_environments.append(dict(environment))
            return {
                "installation": installed["sdk"],
                "tools": {"native": native_tool_observation(
                    native_binary, [], cwd=cwd, environment=environment,
                )},
            }

        with patch.object(DesktopAcceptanceBuild, "_sign_application"), patch(
            prefix + ".platform.system", return_value="Darwin",
        ), patch(
            prefix + ".rust_installation", side_effect=lambda cwd, env: {
                **rust, "installation": dict(installed["rust"]),
            },
        ) as compiler, patch(
            prefix + ".macos_sdk_installation", side_effect=acquire_sdk,
        ):
            first = DesktopAcceptanceBuild(self.root)
            original = first._run

            def execute(argv, **kwargs):
                if argv[0] in {"xcodebuild", "xcode-select"}:
                    return subprocess.CompletedProcess(argv, 0, "synthetic Xcode", "")
                return original(argv, **kwargs)

            with patch.object(first, "_run", side_effect=execute):
                first.ensure()
                first.ensure()
                self.assertEqual(self.count(), 1)
                self.assertEqual(first.observation["reuse"], "VERIFIED_BUILD")
                installed["rust"] = {"bytes": "compiler2"}
                first.ensure()
                self.assertEqual(self.count(), 1)
                self.assertEqual(first.observation["frontendReuse"], "VERIFIED_STAGE")
                installed["sdk"] = {"bytes": "sdk2"}
                first.ensure()
                self.assertEqual(self.count(), 1)
                self.assertEqual(first.observation["frontendReuse"], "VERIFIED_STAGE")
            compiler.assert_called()
            self.assertTrue(observed_environments)
            self.assertTrue(all(
                env["PATH"].split(os.pathsep)[0] == str(Path(sys.executable).parent)
                and env["PT_ACCEPTANCE_PYTHON"] == sys.executable
                for env in observed_environments
            ))

    def test_synthetic_source_commits_do_not_invoke_operator_hooks(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            hooks = directory / "hooks"
            hooks.mkdir()
            marker = directory / "operator-hook-ran"
            hook = hooks / "post-commit"
            hook.write_text(
                f"#!{sys.executable}\nfrom pathlib import Path\n"
                f"Path({str(marker)!r}).touch()\n"
            )
            hook.chmod(0o755)
            configuration = directory / "gitconfig"
            trace = directory / "operator-trace"
            configuration.write_text(
                f"[core]\n\thooksPath = {hooks}\n"
                f"[trace2]\n\teventTarget = {trace}\n"
            )
            fixture = DesktopAcceptanceBuildTests()
            try:
                with patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": str(configuration)}):
                    fixture.setUp()
                    (fixture.root / "apps/desktop/frontend.ts").write_text("next synthetic source")
                    fixture.git("add", "apps/desktop/frontend.ts")
                    fixture.commit()
                    self.assertFalse(marker.exists())
                    self.assertFalse(trace.exists())
                    self.assertTrue((fixture.root / ".git").is_dir())
                    self.assertFalse((fixture.root / ".git/ai").exists())
            finally:
                fixture.doCleanups()

    def test_cold_then_verified_reuse_and_integrity_source_config_tool_invalidation(self) -> None:
        cold = DesktopAcceptanceBuild(self.root)
        binary = cold.ensure()
        self.assertEqual(cold.observation["reuse"], "COLD_BUILD")
        warm = DesktopAcceptanceBuild(self.root)
        self.assertEqual(warm.ensure(), binary)
        self.assertEqual(warm.observation["reuse"], "VERIFIED_BUILD")
        self.assertEqual(self.count(), 1)
        with patch.dict(os.environ, {"PATH": "/usr/bin:/bin:" + os.environ["PATH"]}):
            make_environment = DesktopAcceptanceBuild(self.root)
            make_environment.ensure()
            self.assertEqual(make_environment.observation["reuse"], "VERIFIED_BUILD")
            self.assertEqual(self.count(), 1)

        binary.write_bytes(b"tampered")
        DesktopAcceptanceBuild(self.root).ensure()
        self.assertEqual(binary.read_bytes(), b"first source")
        self.assertEqual(self.count(), 1)

        (self.root / "apps/desktop/frontend.ts").write_text("next source")
        dirty = DesktopAcceptanceBuild(self.root)
        dirty.ensure()
        self.assertEqual(binary.read_bytes(), b"next source")
        self.assertRegex(dirty.observation["source"]["workspaceDigest"], r"^sha256:[0-9a-f]{64}$")
        warm_dirty = DesktopAcceptanceBuild(self.root)
        warm_dirty.ensure()
        self.assertEqual(warm_dirty.observation["reuse"], "VERIFIED_BUILD")
        self.assertEqual(self.count(), 2)
        self.git("add", "apps/desktop/frontend.ts")
        self.commit()
        DesktopAcceptanceBuild(self.root).ensure()
        self.assertEqual(binary.read_bytes(), b"next source")
        self.assertEqual(self.count(), 3)

        with patch.dict(os.environ, {"RUSTFLAGS": "--cfg synthetic"}):
            DesktopAcceptanceBuild(self.root).ensure()
            self.assertEqual(self.count(), 3)
            DesktopAcceptanceBuild(self.root).ensure()
            self.assertEqual(self.count(), 3)
            self.tool("node", "print('{\"inputs\": {}, \"externalSources\": []}')\n", version="2.0")
            DesktopAcceptanceBuild(self.root).ensure()
            self.assertEqual(self.count(), 4)
        receipt = json.loads((cold.state / "receipt.json").read_text())
        self.assertEqual(receipt["identity"]["workspaceDigest"], "clean")
        self.assertNotIn("RUSTFLAGS", json.dumps(receipt))

    def test_unrelated_workspace_changes_reuse_but_closure_changes_invalidate(self) -> None:
        cold = DesktopAcceptanceBuild(self.root)
        cold.ensure()
        self.assertEqual(cold.observation["reuse"], "COLD_BUILD")
        self.assertEqual(cold.observation["source"]["closureDigest"], "clean")

        # An unrelated untracked/modified path outside the Desktop closure must
        # not disturb the verified receipt even though the whole-workspace
        # digest changes.
        docs = self.root / "docs"
        docs.mkdir(exist_ok=True)
        (docs / "unrelated.md").write_text("notes\n")
        (self.root / "apps/official-site").mkdir(parents=True, exist_ok=True)
        (self.root / "apps/official-site/page.tsx").write_text("export const x = 1\n")
        unrelated = DesktopAcceptanceBuild(self.root)
        unrelated.ensure()
        self.assertEqual(unrelated.observation["reuse"], "VERIFIED_BUILD")
        self.assertEqual(self.count(), 1)
        self.assertRegex(
            unrelated.observation["source"]["workspaceDigest"],
            r"^sha256:[0-9a-f]{64}$",
        )

        # A new Rust source inside the closure moves the closure digest and
        # forces a cold decision despite identical commit/frontend inputs.
        rust_dir = self.root / "apps/desktop/src-tauri/src"
        rust_dir.mkdir(parents=True, exist_ok=True)
        (rust_dir / "new_module.rs").write_text("pub fn x() {}\n")
        closure_change = DesktopAcceptanceBuild(self.root)
        closure_change.ensure()
        self.assertEqual(closure_change.observation["reuse"], "COLD_BUILD")
        self.assertRegex(
            closure_change.observation["source"]["closureDigest"],
            r"^sha256:[0-9a-f]{64}$",
        )

        # The rebuilt receipt is warm on the next identical request.
        warm = DesktopAcceptanceBuild(self.root)
        warm.ensure()
        self.assertEqual(warm.observation["reuse"], "VERIFIED_BUILD")

    def test_old_receipt_without_build_input_key_forces_one_cold_build(self) -> None:
        cold = DesktopAcceptanceBuild(self.root)
        cold.ensure()
        receipt_path = cold.state / "receipt.json"
        receipt = json.loads(receipt_path.read_text())
        self.assertIn("buildInputKey", receipt)
        del receipt["buildInputKey"]
        receipt_path.write_text(json.dumps(receipt))
        rebuilt = DesktopAcceptanceBuild(self.root)
        rebuilt.ensure()
        self.assertEqual(rebuilt.observation["reuse"], "COLD_BUILD")
        # The missing full key forces a cold decision, but the independent
        # frontend stage receipt still matches, so pnpm is not rerun.
        self.assertEqual(self.count(), 1)

    def test_probe_reuse_reports_verified_and_records_iso_timestamps(self) -> None:
        build = DesktopAcceptanceBuild(self.root)
        build.ensure()
        self.assertRegex(
            build.observation["buildStartedAt"],
            r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+00:00$",
        )
        self.assertRegex(
            build.observation["buildFinishedAt"],
            r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+00:00$",
        )
        probe = DesktopAcceptanceBuild(self.root)
        report = probe.probe_reuse()
        self.assertEqual(report["decision"], "VERIFIED_BUILD")
        self.assertTrue(report["receiptPresent"])
        self.assertEqual(report["closureDigest"], "clean")

    def test_failed_rust_preserves_only_verified_frontend_stage(self) -> None:
        failed = DesktopAcceptanceBuild(self.root)
        run = failed._run

        def fail_rust(argv, **kwargs):
            if kwargs.get("stage") == "rust":
                raise EphemeralLaunchTimeout(
                    "synthetic Rust deadline", operation="gate_process",
                    resource="gate-command-process",
                )
            return run(argv, **kwargs)

        with patch.object(failed, "_run", side_effect=fail_rust):
            with self.assertRaises(BlockedError):
                failed.ensure()
        self.assertFalse((failed.state / "receipt.json").exists())
        self.assertTrue((failed.state / "frontend-receipt.json").is_file())
        resumed = DesktopAcceptanceBuild(self.root)
        resumed.ensure()
        self.assertEqual(resumed.observation["frontendReuse"], "VERIFIED_STAGE")
        self.assertEqual(self.count(), 1)
        self.assertEqual(resumed.observation["frontendProducer"]["attemptId"], failed._attempt.name)

        (self.root / "apps/desktop/dist/index.html").write_text("tampered output")
        rebuilt = DesktopAcceptanceBuild(self.root)
        rebuilt.ensure()
        self.assertEqual(rebuilt.observation["frontendReuse"], "BUILT_STAGE")
        self.assertEqual(self.count(), 2)

    def test_same_head_native_and_docs_changes_reuse_frontend_but_not_binary(self) -> None:
        build = DesktopAcceptanceBuild(self.root)
        build.ensure()
        native = self.root / "apps/desktop/src-tauri/src"
        native.mkdir()
        (native / "lib.rs").write_text("native edit")
        build.ensure()
        self.assertEqual(build.observation["reuse"], "COLD_BUILD")
        self.assertEqual(build.observation["frontendReuse"], "VERIFIED_STAGE")
        self.assertEqual(self.count(), 1)
        (self.root / "docs").mkdir()
        (self.root / "docs/change.md").write_text("documentation edit")
        build.ensure()
        self.assertEqual(build.observation["frontendReuse"], "VERIFIED_STAGE")
        self.assertEqual(self.count(), 1)
        self.git("add", ".")
        self.commit()
        build.environment.pop("PT_BUILD_SOURCE_COMMIT", None)
        build.ensure()
        self.assertEqual(build.observation["frontendReuse"], "BUILT_STAGE")
        self.assertEqual(self.count(), 2)
        self.assertEqual(build.observation["identity"]["frontend"]["commit"],
                         build.observation["identity"]["commit"])

    def test_completed_frontend_survives_input_recheck_deadline_and_is_requalified(self) -> None:
        failed = DesktopAcceptanceBuild(self.root)
        observe = failed._identity
        observations = []

        def expire_recheck():
            observations.append(True)
            if len(observations) == 2:
                raise ExecutionDeadline("desktop-acceptance-build", "installed-inputs", "work")
            return observe()

        with patch.object(failed, "_identity", side_effect=expire_recheck):
            with self.assertRaises(ExecutionDeadline):
                failed.ensure()
        stage_path = failed.state / "frontend-receipt.json"
        stage = json.loads(stage_path.read_text())
        self.assertEqual(stage["qualification"], "PENDING_INPUT_RECHECK")
        self.assertFalse((failed.state / "receipt.json").exists())
        self.assertFalse(failed.binary.exists())
        resumed = DesktopAcceptanceBuild(self.root)
        resumed.ensure()
        self.assertEqual(self.count(), 1)
        self.assertEqual(resumed.observation["frontendReuse"], "VERIFIED_STAGE")
        self.assertEqual(resumed.observation["frontendProducer"]["attemptId"], failed._attempt.name)
        self.assertEqual(json.loads(stage_path.read_text())["qualification"], "VERIFIED")

    def test_pending_frontend_stage_rejects_input_or_output_drift(self) -> None:
        for boundary in ("source", "tool", "output"):
            with self.subTest(boundary=boundary):
                failed = DesktopAcceptanceBuild(self.root)
                observe = failed._identity
                observations = []

                def expire_recheck():
                    observations.append(True)
                    if len(observations) == 2:
                        raise ExecutionDeadline("desktop-acceptance-build", "installed-inputs", "work")
                    return observe()

                if failed.state.exists():
                    shutil.rmtree(failed.state)
                with patch.object(failed, "_identity", side_effect=expire_recheck):
                    with self.assertRaises(ExecutionDeadline):
                        failed.ensure()
                if boundary == "source":
                    (self.root / "apps/desktop/frontend.ts").write_text("changed candidate")
                elif boundary == "tool":
                    self.tool("node", "print('{\"inputs\": {}, \"externalSources\": []}')\n", version="changed")
                else:
                    (self.root / "apps/desktop/dist/index.html").write_text("changed output")
                expected_count = self.count() + 1
                rebuilt = DesktopAcceptanceBuild(self.root)
                rebuilt.ensure()
                self.assertEqual(self.count(), expected_count)
                self.assertEqual(rebuilt.observation["frontendReuse"], "BUILT_STAGE")

    def test_staged_untracked_and_build_time_source_drift_are_bound(self) -> None:
        (self.root / "apps/desktop/frontend.ts").write_text("staged source")
        self.git("add", "apps/desktop/frontend.ts")
        extra = self.root / "apps/desktop/new-source.ts"
        extra.write_text("new source")
        first = DesktopAcceptanceBuild(self.root)
        first.ensure()
        original_digest = first.observation["source"]["workspaceDigest"]
        extra.write_text("changed new source")
        changed = DesktopAcceptanceBuild(self.root)
        changed.ensure()
        self.assertNotEqual(changed.observation["source"]["workspaceDigest"], original_digest)
        self.assertEqual(self.count(), 2)
        self.tool("pnpm", self.frontend + "\n(root / 'apps/desktop/frontend.ts').write_text('concurrent drift')\n")
        with self.assertRaisesRegex(BlockedError, "changed during build"):
            DesktopAcceptanceBuild(self.root).ensure()
        self.assertFalse((first.state / "receipt.json").exists())

    def test_make_and_policy_python_prefix_reuse_the_same_verified_build(self) -> None:
        direct = DesktopAcceptanceBuild(self.root)
        direct.ensure()
        with patch.dict(os.environ, {
            "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"],
            "PT_ACCEPTANCE_PYTHON": sys.executable,
        }):
            policy = DesktopAcceptanceBuild(self.root)
            policy.ensure()
        self.assertEqual(policy.observation["reuse"], "VERIFIED_BUILD")
        self.assertEqual(direct.observation["identity"], policy.observation["identity"])
        self.assertIn("python3", policy.observation["identity"]["tools"])
        self.assertEqual(self.count(), 1)

    def test_source_projection_conflict_is_rejected_before_frontend(self) -> None:
        with patch.dict(os.environ, {"PT_BUILD_SOURCE_COMMIT": "f" * 40}):
            with self.assertRaisesRegex(BlockedError, "projection conflicts"):
                DesktopAcceptanceBuild(self.root).ensure()
        self.assertFalse((self.root / ".local/count").exists())

    def test_external_sources_and_desktop_environment_invalidate_reuse(self) -> None:
        DesktopAcceptanceBuild(self.root).ensure()
        for index, name in enumerate((
            "PT_DESKTOP_E2E", "PEERS_STATION_URL", "PEERS_TOUCH_EXTERNAL_LYNX_APPLETS",
        ), 2):
            with patch.dict(os.environ, {name: "synthetic-build-input"}):
                build = DesktopAcceptanceBuild(self.root)
                build.ensure()
                self.assertEqual(build.observation["reuse"], "COLD_BUILD")
                self.assertEqual(self.count(), index)
                DesktopAcceptanceBuild(self.root).ensure()
                self.assertEqual(self.count(), index)
        self.tool("node", "print('{\"inputs\": {}, \"externalSources\": [{\"sha256\": \"changed\"}]}')\n")
        build = DesktopAcceptanceBuild(self.root)
        build.ensure()
        self.assertEqual(build.observation["reuse"], "COLD_BUILD")
        self.assertEqual(self.count(), 5)

    def test_build_timeout_retains_output_and_does_not_publish_a_receipt(self) -> None:
        # Build-owner persistence must not depend on cold interpreter startup
        # beating a short clock; the Launcher owns real process cancellation.
        def timeout_after_output(spec, _context, *, capture_output) -> None:
            self.assertEqual(spec.argv, ("pnpm", "--dir", "apps/desktop", "run", "build"))
            self.assertGreater(spec.timeout_seconds, 0)
            self.assertLessEqual(spec.timeout_seconds, 1.5)
            capture_output("synthetic frontend waiting\n", "")
            raise EphemeralLaunchTimeout(
                "synthetic command deadline", operation="gate_process",
                resource="gate-command-process",
            )

        build = DesktopAcceptanceBuild(self.root, timeout_seconds=1.5)
        with patch.object(build, "_identity", return_value={
            "commit": "synthetic-source", "workspaceDigest": "clean",
        }), patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.GateProcessLauncher.run",
            side_effect=timeout_after_output,
        ), self.assertRaises(BlockedError) as caught:
            build.ensure()
        self.assertEqual(caught.exception.resource, BUILD_RESOURCE)
        self.assertEqual(build.observation["stage"], "frontend")
        self.assertEqual(build.observation["errorType"], "EphemeralLaunchTimeout")
        self.assertFalse((build.state / "receipt.json").exists())
        logs = list(build.state.glob("attempts/*/frontend-stdout.log"))
        self.assertEqual(len(logs), 1)
        self.assertIn("synthetic frontend waiting", logs[0].read_text())
        self.assertEqual(
            caught.exception.diagnostic.to_dict()["resourceChecks"][0]["observed"]["status"],
            "FAILED",
        )

    def test_failed_process_cleanup_preserves_exception_and_terminal_observation(self) -> None:
        error = EphemeralLaunchCleanupFailed(
            "build child did not stop", operation="gate_process",
        )
        build = DesktopAcceptanceBuild(self.root)
        with patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.GateProcessLauncher.run",
            side_effect=error,
        ), self.assertRaises(EphemeralLaunchCleanupFailed) as caught:
            build.ensure()
        self.assertIs(caught.exception, error)
        self.assertEqual(build.observation["status"], "FAILED")
        self.assertEqual(build.observation["errorType"], "EphemeralLaunchCleanupFailed")
        self.assertFalse((build.state / "receipt.json").exists())
        observation = json.loads((build._attempt / "observation.json").read_text())
        self.assertEqual(observation["errorType"], "EphemeralLaunchCleanupFailed")

    def test_relative_protoc_include_uses_cargo_build_directory(self) -> None:
        includes = self.root / ".local/proto-include"
        includes.mkdir(parents=True)
        definition = includes / "included.proto"
        definition.write_text("first include")
        with patch.dict(os.environ, {"PROTOC_INCLUDE": "../../../.local/proto-include"}):
            DesktopAcceptanceBuild(self.root).ensure()
            warm = DesktopAcceptanceBuild(self.root)
            warm.ensure()
            self.assertEqual(warm.observation["reuse"], "VERIFIED_BUILD")
            definition.write_text("changed include")
            invalidated = DesktopAcceptanceBuild(self.root)
            invalidated.ensure()
            self.assertEqual(invalidated.observation["reuse"], "COLD_BUILD")
            self.assertEqual(self.count(), 1)
            self.assertEqual(invalidated.observation["frontendReuse"], "VERIFIED_STAGE")

    def test_outer_gate_cancellation_preserves_typed_deadline_and_owner_diagnostic(self) -> None:
        self.tool("pnpm", "import time\ntime.sleep(30)\n")
        build = DesktopAcceptanceBuild(self.root)
        with patch.object(build, "_identity", return_value={
            "commit": "synthetic-source", "workspaceDigest": "clean",
        }), self.assertRaises(ExecutionDeadline) as caught:
            with deadline(1.5, ExecutionDeadline("synthetic", "runtime-cell", "work")):
                build.ensure()
        self.assertEqual(caught.exception.stage, "runtime-cell")
        self.assertEqual(caught.exception.resource, BUILD_RESOURCE)
        self.assertIsNotNone(caught.exception.diagnostic)
        self.assertFalse((build.state / "receipt.json").exists())

    def test_public_deadline_covers_synchronous_verification_and_commit(self) -> None:
        # Qualify this fixture's immutable tool/source inputs once. The normal
        # case still measures all real identity passes; the remaining cases
        # measure their actual filesystem boundary within the same short limit.
        input_owner = DesktopAcceptanceBuild(self.root)
        input_owner._ends = time.monotonic() + input_owner.timeout
        qualified_identity = input_owner._identity()
        for boundary in (
            "normal", "warm-read", "output-read", "binary-copy", "receipt", "outer", "observation",
        ):
            with self.subTest(boundary=boundary):
                build = DesktopAcceptanceBuild(
                    self.root, timeout_seconds=(
                        130 if boundary == "normal" else 8 if boundary == "outer" else 3
                    ),
                )
                build.environment = dict(input_owner.environment)
                if build.state.exists():
                    shutil.rmtree(build.state)
                retained_receipt = None
                if boundary == "warm-read":
                    DesktopAcceptanceBuild(self.root).ensure()
                    retained_receipt = (build.state / "receipt.json").read_bytes()
                original_read, original_open = Path.read_text, Path.open
                original_copy, original_replace = shutil.copyfile, os.replace
                delayed = []

                def pause(name):
                    delayed.append(name)
                    time.sleep(max(0, build._ends - time.monotonic()) + 0.2)

                def read(path, *args, **kwargs):
                    if boundary == "warm-read" and path == build.state / "receipt.json":
                        pause("warm-read")
                    return original_read(path, *args, **kwargs)

                def open_file(path, *args, **kwargs):
                    if (
                        boundary == "observation" and path == build._attempt / "observation.json"
                        and not delayed
                    ):
                        pause("observation")
                    if (
                        boundary == "output-read"
                        and path == build.root / "apps/desktop/dist/index.html"
                        and any(stage["stage"] == "rust"
                                for stage in build.observation.get("stages", []))
                    ):
                        pause("output-read")
                    return original_open(path, *args, **kwargs)

                def copy(source, target, *args, **kwargs):
                    if boundary == "binary-copy":
                        pause("binary-copy")
                    return original_copy(source, target, *args, **kwargs)

                def replace(source, target, *args, **kwargs):
                    if boundary in {"receipt", "outer"} and target == build.state / "receipt.json":
                        if boundary == "outer":
                            # Start this receipt check after tool initialization.
                            remaining = build._ends - time.monotonic()
                            with deadline(min(3, remaining / 2), outer):
                                pause("receipt")
                        else:
                            pause("receipt")
                    return original_replace(source, target, *args, **kwargs)

                outer = ExecutionDeadline("synthetic", "receipt-commit", "work")
                with ExitStack() as stack:
                    if boundary != "normal":
                        stack.enter_context(patch.object(
                            build, "_identity", return_value=qualified_identity,
                        ))
                    stack.enter_context(patch.object(Path, "read_text", new=read))
                    stack.enter_context(patch.object(Path, "open", new=open_file))
                    stack.enter_context(patch.object(shutil, "copyfile", new=copy))
                    stack.enter_context(patch.object(os, "replace", new=replace))
                    if boundary == "normal":
                        self.assertTrue(build.ensure().is_file())
                        self.assertEqual(build.observation["status"], "READY")
                        self.assertFalse(delayed)
                        continue
                    expected_error = ExecutionDeadline if boundary == "outer" else BlockedError
                    with self.assertRaises(expected_error) as caught:
                        build.ensure()
                self.assertEqual(len(delayed), 1, {
                    "boundary": boundary,
                    "stage": build.observation.get("stage"),
                    "errorType": build.observation.get("errorType"),
                    "durationSeconds": build.observation.get("durationSeconds"),
                    "error": str(caught.exception),
                })
                self.assertEqual(build.observation["status"], "FAILED")
                self.assertEqual(caught.exception.resource, BUILD_RESOURCE)
                self.assertIsNotNone(caught.exception.diagnostic)
                if boundary == "outer":
                    self.assertIs(caught.exception, outer)
                receipt = build.state / "receipt.json"
                if retained_receipt is not None:
                    self.assertEqual(receipt.read_bytes(), retained_receipt)
                else:
                    self.assertFalse(receipt.exists())
                self.assertFalse(list(build.state.glob("*.tmp")))
                self.assertFalse(list(build.binary.parent.glob("*.tmp")))
                with (build.state / "build.lock").open("a") as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    fcntl.flock(lock, fcntl.LOCK_UN)
                persisted = json.loads((build._attempt / "observation.json").read_text())
                self.assertEqual(persisted["status"], "FAILED")

    def test_lock_wait_is_bounded_and_does_not_start_another_build(self) -> None:
        build = DesktopAcceptanceBuild(self.root, timeout_seconds=0.1)
        build.state.mkdir(parents=True)
        with (build.state / "build.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with self.assertRaisesRegex(BlockedError, "lock timed out"):
                build.ensure()
        self.assertFalse((self.root / ".local/count").exists())


class DesktopAcceptanceBuildCancellationTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory(prefix="peers-build-cleanup-")
        self.addCleanup(temporary.cleanup)
        self.build = DesktopAcceptanceBuild(Path(temporary.name))
        self.build._attempt = self.build.root / ".local/attempt"
        self.build._attempt.mkdir(parents=True)
        self.launcher = GateProcessLauncher(
            cwd=str(self.build.root), environment=self.build.environment,
            termination_timeout_seconds=1.0,
        )
        self.addCleanup(self.launcher.cleanup)

    def test_nested_deadline_preserves_original_output_and_cleanup_tail(self) -> None:
        self.build._ends = time.monotonic() + 0.8
        cancellation = ExecutionDeadline("synthetic", "outer-operation", "work")
        cleanup_ends = []
        original_deadline = self.launcher._cleanup_deadline

        def record_deadline() -> float:
            end = original_deadline()
            cleanup_ends.append(end)
            return end

        child = (
            "import signal,time,sys;"
            "signal.signal(signal.SIGTERM,signal.SIG_IGN);"
            "print('synthetic compiler output',flush=True);"
            "print('synthetic compiler diagnostic',file=sys.stderr,flush=True);"
            "time.sleep(30)"
        )
        with patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.GateProcessLauncher",
            return_value=self.launcher,
        ), patch.object(
            self.launcher, "_cleanup_deadline", side_effect=record_deadline,
        ), self.assertRaises(ExecutionDeadline) as caught:
            with deadline(1.0, cancellation):
                self.build._run((sys.executable, "-c", child), stage="frontend")
        self.assertIs(caught.exception, cancellation)
        self.assertEqual(
            (self.build._attempt / "frontend-stdout.log").read_text(),
            "synthetic compiler output\n",
        )
        self.assertEqual(
            (self.build._attempt / "frontend-stderr.log").read_text(),
            "synthetic compiler diagnostic\n",
        )
        self.assertGreaterEqual(len(cleanup_ends), 2)
        self.assertEqual(len(set(cleanup_ends)), 1)
        self.assertIsNone(self.launcher._process)
        self.assertIsNone(self.launcher._communication)

    def test_caller_cleanup_failure_remains_original_typed_error(self) -> None:
        self.build._ends = time.monotonic() + 1.0
        failure = EphemeralLaunchCleanupFailed(
            "synthetic child extinction unconfirmed", operation="gate_process",
        )
        with patch(
            "tooling.acceptance.provisioners.desktop_acceptance_build.GateProcessLauncher",
            return_value=self.launcher,
        ), patch.object(
            self.launcher, "run", return_value=subprocess.CompletedProcess(
                ("synthetic",), 0, "", "",
            ),
        ), patch.object(
            self.launcher, "cleanup", side_effect=failure,
        ), self.assertRaises(EphemeralLaunchCleanupFailed) as caught:
            self.build._run(("synthetic",), stage="frontend")
        self.assertIs(caught.exception, failure)


class OutputInventoryParallelTests(unittest.TestCase):
    def test_parallel_inventory_matches_sequential_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary) / "dist"
            directory.mkdir()
            for index in range(12):  # above the parallel threshold
                (directory / f"asset-{index}.js").write_bytes(
                    f"content-{index}-".encode() * 2000
                )
            (directory / "nested").mkdir()
            (directory / "nested" / "map.json").write_text('{"a":1}')

            sequential = {
                str(path.relative_to(directory)): file_digest(path)
                for path in sorted(directory.rglob("*")) if path.is_file()
            }
            parallel = hash_output_inventory(directory, max_workers=4)
            self.assertEqual(parallel, sequential)

    def test_symlink_invalidates_inventory(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root / "dist"
            directory.mkdir()
            target = root / "outside.js"
            target.write_text("outside")
            (directory / "real.js").write_text("real")
            (directory / "link.js").symlink_to(target)
            self.assertEqual(hash_output_inventory(directory), {})

    def test_missing_directory_is_empty_inventory(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            self.assertEqual(hash_output_inventory(Path(temporary) / "absent"), {})


if __name__ == "__main__":
    unittest.main()
