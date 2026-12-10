from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tooling.acceptance.core.source_sync import (
    RemoteSourceSynchronizer,
    SourceSyncRequest,
    _git_tree_digest,
    _remote_checkout_script,
)
from tooling.acceptance.core.lease import (
    _remote_git_source_lease_script,
    _persistent_remote_git_source_lease_script,
    _persistent_remote_git_source_lease_release_script,
)
from tooling.acceptance.transports.ssh import RemotePlatform


REPO_ROOT = Path(__file__).resolve().parents[3]


def _git(root: Path, *arguments: str) -> str:
    completed = subprocess.run(
        ["git", "-C", str(root), *arguments],
        capture_output=True,
        text=True,
        check=True,
    )
    return completed.stdout.strip()


class WindowsSourceSyncTests(unittest.TestCase):
    @staticmethod
    def _request(remote_platform: RemotePlatform) -> SourceSyncRequest:
        return SourceSyncRequest(
            environment_name="windows-cell",
            source_root=REPO_ROOT,
            branch="main",
            host="windows.example",
            user="acceptance",
            deploy_path="runtime/windows-cell",
            source_mode="direct",
            remote_platform=remote_platform,
        )

    def test_windows_sync_uses_windows_transport_and_python(self) -> None:
        synchronizer = RemoteSourceSynchronizer(
            self._request(RemotePlatform.WINDOWS)
        )
        payload = json.dumps(
            {
                "remoteCommit": "a" * 40,
                "remoteSourceDigest": "sha256:" + ("b" * 64),
                "remoteCheckoutClean": True,
            }
        )
        with (
            patch.object(
                synchronizer,
                "preflight",
                return_value=("a" * 40, "sha256:" + ("b" * 64)),
            ),
            patch.object(
                synchronizer,
                "_publish_source",
                return_value=(
                    "url",
                    "https://example.invalid/repo.git",
                    "refs/heads/main",
                    None,
                    False,
                ),
            ),
            patch.object(
                synchronizer.transport,
                "run_argv",
                return_value=subprocess.CompletedProcess(
                    args=(),
                    returncode=0,
                    stdout=payload,
                    stderr="",
                ),
            ) as run_argv,
        ):
            result = synchronizer.sync()

        self.assertEqual(
            synchronizer.transport.target.remote_platform,
            RemotePlatform.WINDOWS,
        )
        self.assertEqual(run_argv.call_args.args[0][0:2], ["python", "-"])
        self.assertEqual(
            run_argv.call_args.kwargs["input_text"],
            _remote_checkout_script(),
        )
        self.assertEqual(result.remote_commit, "a" * 40)
        self.assertTrue(result.remote_checkout_clean)

    def test_direct_publish_creates_remote_directory_with_python(self) -> None:
        synchronizer = RemoteSourceSynchronizer(
            self._request(RemotePlatform.WINDOWS)
        )
        with (
            patch.object(synchronizer.transport, "run_argv") as run_argv,
            patch.object(synchronizer, "_push") as push,
        ):
            synchronizer._publish_source()

        mkdir_argv = run_argv.call_args_list[0].args[0]
        self.assertEqual(mkdir_argv[0], "python")
        self.assertIn("pathlib.Path.home()", mkdir_argv[2])
        self.assertNotIn("mkdir", mkdir_argv[:2])
        self.assertEqual(run_argv.call_args_list[1].args[0][0:3], [
            "git",
            "init",
            "--bare",
        ])
        push.assert_called_once()
        self.assertEqual(
            push.call_args.args[2],
            "refs/peers-touch/deploy/windows-cell/main",
        )

    def test_checkout_script_has_cross_platform_lock_and_exact_identity(self) -> None:
        script = _remote_checkout_script()

        self.assertIn("import msvcrt", script)
        self.assertIn("import fcntl", script)
        self.assertIn("msvcrt.LK_NBLCK", script)
        self.assertIn("seek(1 if os.name == 'nt' else 0)", script)
        self.assertIn("'config', 'core.longpaths', 'true'", script)
        self.assertIn("'checkout', '-f', '-B'", script)
        self.assertIn("'reset', '--hard'", script)
        self.assertIn("'clean', '-ffdqx'", script)
        self.assertIn("'ls-tree', '-r', '-z', '--full-tree'", script)
        self.assertIn("BLOCKED:source-residue-after-checkout", script)

    def test_posix_checkout_still_produces_clean_exact_commit_and_digest(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            bare = root / "source.git"
            home = root / "home"
            source.mkdir()
            home.mkdir()
            _git(source, "init")
            _git(source, "config", "user.email", "acceptance@test.invalid")
            _git(source, "config", "user.name", "Acceptance Test")
            (source / "tracked.txt").write_text("exact\n", encoding="utf-8")
            _git(source, "add", "tracked.txt")
            _git(source, "commit", "-m", "exact")
            subprocess.run(
                ["git", "init", "--bare", str(bare)],
                capture_output=True,
                check=True,
            )
            branch = _git(source, "branch", "--show-current")
            commit = _git(source, "rev-parse", "HEAD")
            digest = _git_tree_digest(source, commit)
            transport_ref = (
                f"refs/peers-touch/deploy/test-cell/{branch}"
            )
            _git(source, "push", str(bare), f"HEAD:{transport_ref}")

            completed = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    _remote_checkout_script(),
                    "test-cell",
                    "runtime/repo",
                    "url",
                    str(bare),
                    transport_ref,
                    branch,
                    commit,
                    digest,
                    "test-owner",
                    "acquire",
                ],
                env={
                    **os.environ,
                    "HOME": str(home),
                    "USERPROFILE": str(home),
                },
                capture_output=True,
                text=True,
                check=False,
            )

            self.assertEqual(completed.returncode, 0, completed.stderr)
            payload = json.loads(completed.stdout)
            checkout = home / "runtime" / "repo"
            self.assertEqual(payload["remoteCommit"], commit)
            self.assertEqual(payload["remoteSourceDigest"], digest)
            self.assertTrue(payload["remoteCheckoutClean"])
            self.assertEqual(_git(checkout, "rev-parse", "HEAD"), commit)
            self.assertEqual(
                _git(checkout, "status", "--porcelain", "--untracked-files=all"),
                "",
            )

    @unittest.skipUnless(os.name == "posix", "real remote POSIX process locks")
    def test_different_environments_cannot_sync_the_same_held_checkout(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            environment = {**os.environ, "HOME": directory}
            checkout = home / "runtime/repo"
            checkout.mkdir(parents=True)
            _git(checkout, "init")
            _git(checkout, "config", "user.email", "acceptance@test.invalid")
            _git(checkout, "config", "user.name", "Acceptance Test")
            (checkout / "tracked").write_text("original\n")
            _git(checkout, "add", "tracked")
            _git(checkout, "commit", "-m", "original")
            original = _git(checkout, "rev-parse", "HEAD")
            (home / "alias").symlink_to(checkout, target_is_directory=True)
            holder = subprocess.Popen(
                ["/bin/sh", "-c", _remote_git_source_lease_script(
                    "one-slave", "original-owner", "runtime/repo",
                )], env=environment, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            )
            try:
                self.assertEqual(holder.stdout.readline().strip(), "READY")
                for path in ("runtime/repo", "alias"):
                    for mode, expected in (("acquire", 73), ("held", 80)):
                        with self.subTest(path=path, mode=mode):
                            result = subprocess.run(
                                [sys.executable, "-c", _remote_checkout_script(),
                                 "one", path, "url", str(home / "unavailable.git"),
                                 "refs/heads/main", "main", original,
                                 _git_tree_digest(checkout, original), "original-owner", mode],
                                env=environment, capture_output=True, text=True, timeout=5,
                            )
                            self.assertEqual(result.returncode, expected, result.stderr)
                            self.assertEqual(_git(checkout, "rev-parse", "HEAD"), original)
                            self.assertEqual((checkout / "tracked").read_text(), "original\n")
            finally:
                holder.stdin.close()
                holder.wait(timeout=5)
                holder.stdout.close()
                holder.stderr.close()

    @unittest.skipUnless(os.name == "posix", "persistent remote POSIX process locks")
    def test_persistent_lease_uses_the_same_checkout_and_cannot_release_sibling_owner(self):
        import time

        with tempfile.TemporaryDirectory() as directory:
            environment = {**os.environ, "HOME": directory}
            acquired = subprocess.run(
                ["/bin/sh", "-c", _persistent_remote_git_source_lease_script(
                    "one-slave", "persistent-owner", int(time.time()) + 30, "runtime/repo",
                )], env=environment, capture_output=True, text=True, timeout=5,
            )
            self.assertEqual(acquired.returncode, 0, acquired.stderr)
            self.assertTrue(acquired.stdout.startswith("READY:"), acquired.stdout)
            try:
                wrong_release = subprocess.run(
                    ["/bin/sh", "-c", _persistent_remote_git_source_lease_release_script(
                        "one", "persistent-owner", "runtime/repo",
                    )], env=environment, capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(wrong_release.returncode, 73)
                competing = subprocess.run(
                    ["/bin/sh", "-c", _remote_git_source_lease_script(
                        "one", "other-owner", "runtime/repo",
                    )], env=environment, input="", capture_output=True, text=True, timeout=5,
                )
                self.assertEqual(competing.returncode, 73)
            finally:
                released = subprocess.run(
                    ["/bin/sh", "-c", _persistent_remote_git_source_lease_release_script(
                        "one-slave", "persistent-owner", "runtime/repo",
                    )], env=environment, capture_output=True, text=True, timeout=15,
                )
                self.assertEqual(released.returncode, 0, released.stderr)
                self.assertEqual(released.stdout.strip(), "RELEASED")


if __name__ == "__main__":
    unittest.main()
