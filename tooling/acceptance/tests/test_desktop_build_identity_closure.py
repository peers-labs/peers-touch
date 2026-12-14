"""Closed Desktop build-input identity tests (MAT-T1).

These prove the REUSE key narrows the old whole-repo workspace digest to the
real Desktop closure while retaining commit/branch (the frontend embeds them)
and every tool/config/byte dimension. They are synthetic source checks, not
Desktop product proof.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from tooling.acceptance.provisioners.desktop_build_stages import (
    DESKTOP_BUILD_INPUT_SCHEMA,
    build_input_key,
    closure_workspace_digest,
)
from tooling.acceptance.tests.synthetic_git import (
    run_synthetic_git,
    synthetic_git_environment,
)


class DesktopClosureIdentityTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self._temporary.cleanup)
        self.root = Path(self._temporary.name) / "repo"
        self.root.mkdir()
        self.env = synthetic_git_environment()
        (self.root / ".gitignore").write_text("target/\nnode_modules/\ndist/\n.local/\n")
        for relative in (
            "apps/desktop/src-tauri/src",
            "packages/messaging-core/src",
            "docs",
            "apps/official-site/src",
            "tooling/material-atlas",
        ):
            (self.root / relative).mkdir(parents=True, exist_ok=True)
        (self.root / "apps/desktop/package.json").write_text("{}")
        (self.root / "apps/desktop/src-tauri/Cargo.toml").write_text("[package]\nname='desktop'\n")
        (self.root / "apps/desktop/src-tauri/src/main.rs").write_text("fn main() {}\n")
        (self.root / "packages/messaging-core/Cargo.toml").write_text("[package]\nname='messaging-core'\n")
        (self.root / "docs/guide.md").write_text("guide\n")
        run_synthetic_git(self.root, "init", "-q", environment=self.env)
        run_synthetic_git(self.root, "add", ".", environment=self.env)
        run_synthetic_git(
            self.root, "-c", "user.name=Closure Test",
            "-c", "user.email=closure@example.invalid",
            "commit", "-qm", "initial", environment=self.env,
        )

    def _git(self, *argv: str) -> None:
        run_synthetic_git(self.root, *argv, environment=self.env)

    def test_clean_closure_is_stable(self) -> None:
        self.assertEqual(closure_workspace_digest(self.root), "clean")

    def test_unrelated_tracked_and_untracked_changes_do_not_move_closure(self) -> None:
        before = closure_workspace_digest(self.root)
        (self.root / "docs/guide.md").write_text("guide changed\n")
        (self.root / "apps/official-site/src/page.tsx").write_text("export const x = 1\n")
        (self.root / "tooling/material-atlas/gen.mjs").write_text("export const x = 1\n")
        (self.root / "README.md").write_text("# unrelated root readme\n")
        self._git("add", "docs/guide.md")
        after = closure_workspace_digest(self.root)
        self.assertEqual(before, "clean")
        self.assertEqual(after, "clean")

    def test_closure_rust_change_moves_digest(self) -> None:
        (self.root / "apps/desktop/src-tauri/src/main.rs").write_text("fn main() { changed }\n")
        digest = closure_workspace_digest(self.root)
        self.assertRegex(digest, r"^sha256:[0-9a-f]{64}$")

    def test_closure_new_untracked_package_file_moves_digest(self) -> None:
        (self.root / "packages/messaging-core/src/new_module.rs").write_text("pub fn x() {}\n")
        digest = closure_workspace_digest(self.root)
        self.assertRegex(digest, r"^sha256:[0-9a-f]{64}$")

    def test_closure_root_toolchain_file_moves_digest(self) -> None:
        (self.root / "rust-toolchain.toml").write_text('channel = "1.82"\n')
        self.assertNotEqual(closure_workspace_digest(self.root), "clean")

    def test_build_input_key_drops_whole_workspace_digest_but_keeps_version_and_closure(self) -> None:
        identity = {
            "commit": "abc123",
            "tree": "tree456",
            "workspaceDigest": "sha256:whole-repo",
            "canonicalWorktreeHash": "ws-1",
            "closureDigest": "clean",
            "platform": "Darwin",
            "tools": {"node": {"sha256": "node-bytes"}},
            "frontend": {"commit": "abc123", "branch": "master", "inputs": {}},
        }
        key = build_input_key(identity)
        self.assertEqual(key["identitySchema"], DESKTOP_BUILD_INPUT_SCHEMA)
        self.assertNotIn("workspaceDigest", key)
        self.assertEqual(key["commit"], "abc123")
        self.assertEqual(key["tree"], "tree456")
        self.assertEqual(key["frontend"]["commit"], "abc123")
        self.assertEqual(key["tools"], {"node": {"sha256": "node-bytes"}})

    def test_unrelated_whole_workspace_drift_yields_same_key(self) -> None:
        base = {
            "commit": "abc", "tree": "t", "workspaceDigest": "clean",
            "closureDigest": "clean", "frontend": {"commit": "abc", "branch": "master"},
        }
        drifted = dict(base, workspaceDigest="sha256:unrelated-docs-edit")
        self.assertEqual(build_input_key(base), build_input_key(drifted))

    def test_commit_drift_still_changes_key(self) -> None:
        base = {"commit": "abc", "tree": "t", "workspaceDigest": "clean", "closureDigest": "clean"}
        moved = dict(base, commit="def", tree="t2")
        self.assertNotEqual(build_input_key(base), build_input_key(moved))

    def test_key_is_json_roundtrip_stable(self) -> None:
        key = build_input_key({"commit": "abc", "workspaceDigest": "clean", "closureDigest": "clean"})
        self.assertEqual(json.loads(json.dumps(key, sort_keys=True)), key)


if __name__ == "__main__":
    unittest.main()
