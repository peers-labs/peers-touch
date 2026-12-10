"""Synthetic preparation regressions; no native product proof is claimed."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from tooling.acceptance.provisioners.desktop_build_stages import (
    WindowsDesktopStages, inventory,
)
from tooling.acceptance.tests.synthetic_git import run_synthetic_git, synthetic_git_environment


class DesktopBuildStagesTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "repo"
        self.root.mkdir()
        self.environment = synthetic_git_environment()
        self.environment["VITE_ACCEPTANCE_HARNESS"] = "1"
        self.patch = patch.dict("os.environ", self.environment, clear=True)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        for name, value in {
            ".gitignore": "node_modules/\napps/desktop/dist/\napps/desktop/applets-dist/\n",
            "package.json": '{"name":"synthetic"}',
            "apps/desktop/package.json": '{"name":"desktop"}',
            "apps/desktop/src/main.ts": "first frontend",
            "pnpm-lock.yaml": "first lock",
            "model/domain/a.proto": "first protocol",
            "model/domain/b.proto": "second protocol",
            "model/domain/ai_box/ai_box_message.proto": "excluded",
        }.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(value)
        self.git("init", "-q")
        self.git("add", ".")
        self.commit()
        self.protoc = self.root.parent / "protoc"
        self.protoc.write_text("compiler")
        self.stages = WindowsDesktopStages(self.root, self.root.parent / "target", self.protoc)
        self.calls = []
        self.fail = None
        original = self.stages.run

        def run(argv, *, capture=False):
            self.calls.append(argv)
            if argv[0] == "git":
                return original(argv, capture=capture)
            if argv[:2] == ["node", "packages/applets/build.js"]:
                return '{"inputs":{},"externalSources":[]}'
            if self.fail and self.fail(argv):
                raise subprocess.CalledProcessError(1, argv)
            if "install" in argv:
                for name in ("node_modules/.pnpm/library/index.js",
                             "apps/desktop/node_modules/.bin/protoc-gen-es.CMD"):
                    path = self.root / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text("installed bytes")
            elif "--es_opt=target=ts" in argv:
                output = Path(next(arg.split("=", 1)[1] for arg in argv if arg.startswith("--es_out=")))
                (output / (Path(argv[-1]).stem + "_pb.ts")).write_bytes(
                    Path(argv[-1]).read_bytes() + b"\n\n",
                )
            elif "build" in argv:
                output = self.root / "apps/desktop/dist"
                output.mkdir(parents=True, exist_ok=True)
                (output / "index.html").write_bytes((self.root / "apps/desktop/src/main.ts").read_bytes())
            return ""

        self.stages.run = run
        self.tools = {"node": "node1", "pnpm.cmd": "pnpm1"}
        self.stages.tool = lambda name: {"sha256": self.tools[name]}

    def git(self, *argv) -> None:
        run_synthetic_git(self.root, *argv, environment=self.environment)

    def commit(self) -> None:
        self.git("-c", "user.name=Synthetic", "-c", "user.email=synthetic@example.invalid",
                 "commit", "-qm", "source")

    def prepare(self):
        self.stages.events.clear()
        self.stages.prepare()
        return [event["stage"] for event in self.stages.events if event["action"] == "RUN"]

    def test_warm_reuse_and_independent_source_invalidation(self):
        self.assertEqual(self.prepare(), ["dependencies", "protocol", "frontend"])
        self.assertEqual(self.prepare(), [])
        native = self.root / "apps/desktop/src-tauri/src"
        native.mkdir(parents=True)
        (native / "lib.rs").write_text("native only")
        self.assertEqual(self.prepare(), [])
        rust_package = self.root / "packages/native-core"
        rust_package.mkdir(parents=True)
        (rust_package / "Cargo.toml").write_text("native dependencies only")
        self.assertEqual(self.prepare(), [])
        (self.root / "apps/desktop/src/main.ts").write_text("changed frontend")
        self.assertEqual(self.prepare(), ["frontend"])
        (self.root / "model/domain/a.proto").write_text("changed protocol")
        self.assertEqual(self.prepare(), ["protocol", "frontend"])
        self.git("add", ".")
        self.commit()
        # Frontend embeds HEAD, dependency/protocol content does not.
        self.assertEqual(self.prepare(), ["frontend"])

    def test_lock_tools_dependency_bytes_and_closed_frontend_inventory(self):
        self.prepare()
        (self.root / "pnpm-lock.yaml").write_text("new lock")
        self.assertEqual(self.prepare(), ["dependencies", "frontend"])
        self.tools["node"] = "node2"
        self.assertEqual(self.prepare(), ["dependencies", "protocol", "frontend"])
        (self.root / "node_modules/.pnpm/library/index.js").write_text("corrupt dependency")
        self.assertEqual(self.prepare(), ["dependencies"])
        output = self.root / "apps/desktop/dist/index.html"
        output.write_text("corrupt frontend")
        self.assertEqual(self.prepare(), ["frontend"])
        (output.parent / "unexpected.js").write_text("extra output")
        self.assertEqual(self.prepare(), ["frontend"])
        shutil.rmtree(output.parent)
        self.assertEqual(self.prepare(), ["frontend"])

    def test_generation_failure_preserves_originals_and_only_failed_stage_retries(self):
        self.prepare()
        output = self.root / "apps/desktop/src/gen/proto"
        (output / "a_pb.ts").write_bytes(b"first protocol\n\n\n")
        originals = inventory(output)
        (self.root / "model/domain/b.proto").write_text("new protocol")
        self.fail = lambda argv: "--es_opt=target=ts" in argv and argv[-1].endswith("b.proto")
        with self.assertRaises(subprocess.CalledProcessError):
            self.prepare()
        self.assertEqual(inventory(output), originals)
        self.assertFalse((self.stages.state / "protocol.json").exists())
        self.assertTrue((self.stages.state / "dependencies.json").is_file())
        self.fail = None
        self.assertEqual(self.prepare(), ["protocol", "frontend"])
        self.assertTrue((output / "a_pb.ts").read_bytes().endswith(b"\n\n\n"))
        self.assertFalse((output / "ai_box_message_pb.ts").exists())

    def test_frontend_failure_and_input_drift_cannot_qualify(self):
        self.prepare()
        (self.root / "apps/desktop/src/main.ts").write_text("new input")
        self.fail = lambda argv: "build" in argv
        with self.assertRaises(subprocess.CalledProcessError):
            self.prepare()
        self.assertFalse((self.stages.state / "frontend.json").exists())
        self.fail = None
        self.assertEqual(self.prepare(), ["frontend"])
        output = self.root / "apps/desktop/dist"
        with self.assertRaisesRegex(RuntimeError, "drifted"):
            self.stages.stage("drift", lambda: (self.root / "package.json").read_text(),
                              lambda: inventory(output),
                              lambda: (self.root / "package.json").write_text("changed during command"))
        self.assertFalse((self.stages.state / "drift.json").exists())

    def test_source_clean_keeps_declared_caches_and_removes_other_ignored_files(self):
        self.prepare()
        self.git("reset", "--hard", "HEAD")
        (self.root / "leftover").mkdir()
        (self.root / "leftover/unknown").write_text("not a build cache")
        self.git("clean", "-ffdqx", "-e", "node_modules/", "-e", "/apps/desktop/dist/",
                 "-e", "/apps/desktop/applets-dist/")
        self.assertFalse((self.root / "leftover").exists())
        self.assertTrue((self.root / "node_modules/.pnpm/library/index.js").is_file())
        self.assertTrue((self.root / "apps/desktop/node_modules/.bin/protoc-gen-es.CMD").is_file())
        self.assertTrue((self.root / "apps/desktop/dist/index.html").is_file())
        observed = subprocess.run([
            "git", "status", "--porcelain", "--ignored", "--untracked-files=all", "--", ".",
            ":(exclude,glob)**/node_modules/**", ":(exclude)apps/desktop/dist",
            ":(exclude)apps/desktop/applets-dist",
        ], cwd=self.root, check=True, capture_output=True, text=True)
        self.assertEqual(observed.stdout, "")


if __name__ == "__main__":
    unittest.main()
