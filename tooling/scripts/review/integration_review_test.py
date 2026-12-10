#!/usr/bin/env python3
"""Integration admission regressions using real Git objects and branch topology."""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import zlib
import zipfile
from pathlib import Path
from contextlib import ExitStack
from unittest.mock import patch

from integration_review import (
    IntegrationError, current, digest, prepare, run_checks,
    validate_plan, validate_results, validate_review, case_counts,
)
from merge_scope import embedded_rust_standard, git, inventory, source_fence
from integration_evidence import (
    MAX_CHUNK, MAX_DECODED, MAX_DISPATCH, MAX_PART_JSON, MAX_PART_ZIP,
    assemble, binding, decode, finalize, pack_parts, part_download, part_name,
    read_part, recheck_parents, stage, validate_dispatch, write_bundle,
)

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS.parents[2]))
from tooling.acceptance.tests.synthetic_git import (
    run_synthetic_git, synthetic_git_environment,
)


REGISTRY = (
    "docs/architecture/engineering/architecture-governance/architecture-modules.json"
)


class EvidenceTransportRegressions(unittest.TestCase):
    def setUp(self):
        self.bundle = {"plan": {"scope": ["original"]},
                       "results": {"records": [{"stdout": "kept\n", "stderr": "",
                                                "counts": {"tests": 1560}}]},
                       "review": {"findings": [], "phase": "delivery"}}
        self.dispatches = pack_parts(self.bundle, 198)
        metadata = self.dispatches[-1]
        self.trusted = binding("peers-labs/peers-touch", 198, "a" * 40, "b" * 40,
                               "c" * 40, int(metadata["total"]), metadata["bundle_sha256"])

    def archive(self, inputs=None, *, extra=False, mutate=None, member="part.json", mode=0):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            stage(inputs or self.dispatches[0], self.trusted, output)
            record = json.loads((output / "part.json").read_text())
            if mutate:
                record.update(mutate)
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as archive:
                item = zipfile.ZipInfo(member)
                if mode:
                    item.external_attr = mode << 16
                archive.writestr(item, json.dumps(record))
                if extra:
                    archive.writestr("unexpected.json", "{}")
            return data.getvalue()

    def assertBlocked(self, code, action, *args, **kwargs):
        with self.assertRaisesRegex(IntegrationError, code):
            action(*args, **kwargs)

    def test_complete_large_original_outputs_roundtrip(self):
        # Realistic incompressible output makes the full bundle need multiple dispatches.
        self.bundle["results"]["records"][0]["stdout"] = base64.b64encode(
            bytes(hashlib.sha256(str(i).encode()).digest()[0] for i in range(150000))
        ).decode() + "\n"
        dispatches = pack_parts(self.bundle, 198)
        self.assertGreater(len(dispatches), 2)
        metadata = dispatches[-1]
        trusted = {**self.trusted, "total": int(metadata["total"]),
                   "bundleSha256": metadata["bundle_sha256"]}
        chunks = []
        with tempfile.TemporaryDirectory() as directory:
            for index, inputs in enumerate(dispatches[:-1]):
                output = Path(directory) / str(index)
                output.mkdir()
                self.assertEqual(stage(inputs, trusted, output), part_name(trusted, index))
                data = io.BytesIO()
                with zipfile.ZipFile(data, "w") as archive:
                    archive.write(output / "part.json", "part.json")
                chunks.append(read_part(data.getvalue(), trusted, index))
                self.assertLessEqual(len(json.dumps(inputs).encode()), MAX_DISPATCH)
            restored = assemble(chunks, trusted)
            self.assertEqual(restored, self.bundle)
            write_bundle(restored, Path(directory))
            for key, original in self.bundle.items():
                self.assertEqual(json.loads((Path(directory) / f"{key}.json").read_text()), original)
        self.assertBlocked("EVIDENCE_TOO_LARGE", decode, "".join(chunks))

    def test_dispatch_modes_bounds_and_canonical_metadata(self):
        for inputs in self.dispatches:
            self.assertEqual(validate_dispatch(inputs), inputs["mode"])
        for mutation in ({"mode": "other"}, {"bundle": "unexpected"}, {"index": "00"},
                         {"total": "17"}, {"pr": "0198"}, {"bundle_sha256": "X" * 64},
                         {"chunk": "a" * (MAX_CHUNK + 1)}, {"chunk": "\u00e9"},
                         {"chunk": ""}, {"extra": ""}, {"total": 1}):
            with self.subTest(mutation=mutation):
                self.assertBlocked("INVALID", validate_dispatch, {**self.dispatches[0], **mutation})
        self.assertBlocked("INVALID_DISPATCH", validate_dispatch,
                           {**self.dispatches[-1], "chunk": "abc"})
        self.assertBlocked("EVIDENCE_TOO_LARGE", validate_dispatch,
                           {**self.dispatches[0], "chunk": "x" * MAX_DISPATCH})
        for mutation in ({"pr": True}, {"total": True}, {"repository": "../repo"},
                         {"head": "A" * 40}, {"transportRevision": ""}):
            values = {**self.trusted, **mutation}
            self.assertBlocked("INVALID_EVIDENCE", binding,
                               values["repository"], values["pr"], values["head"], values["base"],
                               values["transportRevision"], values["total"], values["bundleSha256"])

    def test_checkpoint_rejected_on_both_routes_before_writing(self):
        for key in ("results", "review"):
            value = {**self.bundle, key: {"phase": "checkpoint"}}
            self.assertBlocked("DELIVERY_PROOF_REQUIRED", pack_parts, value, 198)
            encoded = base64.b64encode(zlib.compress(json.dumps(value).encode())).decode()
            self.assertBlocked("DELIVERY_PROOF_REQUIRED", decode, encoded, multipart=True)

    def test_bounded_shared_decoder_rejects_invalid_and_trailing_data(self):
        encoded = self.dispatches[0]["chunk"]
        compressed = base64.b64decode(encoded)
        for data in (compressed[:-1], compressed + b"trailing",
                     zlib.compress(b"x" * (MAX_DECODED + 1))):
            self.assertBlocked("INVALID_EVIDENCE", decode,
                               base64.b64encode(data).decode(), multipart=True)
        for value in ({}, {"plan": {}, "results": {}, "review": []},
                      {**self.bundle, "unexpected": {}}):
            self.assertBlocked("INVALID_EVIDENCE", decode,
                               base64.b64encode(zlib.compress(json.dumps(value).encode())).decode())
        with self.assertRaises(ValueError):
            decode("!!!!", multipart=True)

    def test_archive_requires_exact_regular_member_and_matching_binding(self):
        self.assertEqual(read_part(self.archive(), self.trusted, 0), self.dispatches[0]["chunk"])
        for options in ({"extra": True}, {"member": "../part.json"}, {"member": "part.json/"},
                        {"mode": 0o120777}, {"mutate": {"head": "d" * 40}},
                        {"mutate": {"transportRevision": "d" * 40}},
                        {"mutate": {"pr": True}}, {"mutate": {"index": True}},
                        {"mutate": {"total": 2}}, {"mutate": {"extra": "x"}}):
            with self.subTest(options=options):
                self.assertBlocked("INVALID_EVIDENCE", read_part, self.archive(**options), self.trusted, 0)
        self.assertBlocked("EVIDENCE_TOO_LARGE", read_part, b"x" * (MAX_PART_ZIP + 1), self.trusted, 0)
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("part.json", b"x" * (MAX_PART_JSON + 1))
        self.assertBlocked("EVIDENCE_TOO_LARGE", read_part, data.getvalue(), self.trusted, 0)
        self.assertBlocked("EVIDENCE_UNAVAILABLE", assemble, [], self.trusted)
        self.assertBlocked("INVALID_EVIDENCE", assemble, ["AAAA"], self.trusted)

    def publication_api(self, *, artifact_mutation=None, run_mutation=None, duplicate=False):
        artifact = {"id": 17, "name": part_name(self.trusted, 0), "expired": False,
                    "size_in_bytes": len(self.archive()), "workflow_run": {"id": 23}}
        artifact.update(artifact_mutation or {})
        run = {"id": 23, "workflow_id": 5, "event": "workflow_dispatch", "status": "completed",
               "conclusion": "success", "head_sha": self.trusted["transportRevision"],
               "repository": {"full_name": self.trusted["repository"]}}
        run.update(run_mutation or {})

        def api(*args):
            endpoint = args[-1]
            if "workflows/" in endpoint:
                value = {"id": 5}
            elif "artifacts?" in endpoint:
                value = {"artifacts": [artifact, artifact] if duplicate else [artifact]}
            elif "runs/" in endpoint:
                value = run
            else:
                raise AssertionError(endpoint)
            return json.dumps(value).encode()
        return api

    def test_finalization_trusts_successful_pinned_origin_and_never_selects_duplicates(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            with patch("integration_evidence.gh", side_effect=self.publication_api()), \
                    patch("integration_evidence.part_download", return_value=self.archive()):
                finalize(self.trusted, output)
            self.assertEqual(json.loads((output / "bundle.json").read_text()), self.bundle)
            for mutation in ({"workflow_id": 9}, {"event": "push"}, {"conclusion": "failure"},
                             {"status": "in_progress"}, {"head_sha": "d" * 40}, {"id": 99},
                             {"repository": {"full_name": "foreign/repo"}}):
                with self.subTest(mutation=mutation), patch(
                        "integration_evidence.gh", side_effect=self.publication_api(run_mutation=mutation)):
                    self.assertBlocked("INVALID_EVIDENCE_ORIGIN", finalize, self.trusted, output)
            for options, code in (({"duplicate": True}, "EVIDENCE_UNAVAILABLE"),
                                  ({"artifact_mutation": {"expired": True}}, "INVALID_EVIDENCE_ORIGIN"),
                                  ({"artifact_mutation": {"name": "wrong"}}, "EVIDENCE_UNAVAILABLE")):
                with patch("integration_evidence.gh", side_effect=self.publication_api(**options)):
                    self.assertBlocked(code, finalize, self.trusted, output)

    def test_download_bound_before_api_and_actual_read_and_final_parent_fence(self):
        with patch("integration_evidence.subprocess.Popen") as runner:
            self.assertBlocked("EVIDENCE_TOO_LARGE", part_download, self.trusted["repository"],
                               {"id": 17, "size_in_bytes": MAX_PART_ZIP + 1})
            runner.assert_not_called()

        original_popen = subprocess.Popen
        children = []

        def oversized(argv, **kwargs):
            child = original_popen([
                sys.executable, "-c",
                "import sys,time;sys.stdout.buffer.write(b'x'*1048576);"
                "sys.stdout.flush();time.sleep(60)",
            ], **kwargs)
            children.append(child)
            return child
        original_read = os.read
        consumed = []

        def bounded_read(fd, size):
            data = original_read(fd, size)
            consumed.append(len(data))
            return data
        with patch("integration_evidence.subprocess.Popen", side_effect=oversized), \
                patch("integration_evidence.os.read", side_effect=bounded_read):
            self.assertBlocked("EVIDENCE_TOO_LARGE", part_download, self.trusted["repository"],
                               {"id": 17, "size_in_bytes": 100})
        self.assertLessEqual(sum(consumed), MAX_PART_ZIP + 1)
        self.assertTrue(children and all(child.poll() is not None for child in children))
        self.assertTrue(all(child.stdout.closed for child in children))
        with patch("integration_evidence.gh", return_value=json.dumps(
                {"head": {"sha": "d" * 40}, "base": {"sha": self.trusted["base"]}}).encode()):
            self.assertBlocked("STALE_SOURCE", recheck_parents, self.trusted["repository"], 198,
                               self.trusted["head"], self.trusted["base"])


class Repository:
    def __init__(self):
        self.context = ExitStack()
        try:
            # Source readers and Runner children need the same isolation as
            # fixture writes. Keep it active through terminal directory removal.
            self.context.enter_context(
                patch.dict(os.environ, synthetic_git_environment(), clear=True))
            self.temp = tempfile.TemporaryDirectory(prefix="pt-integration-fixture-")
            self.context.enter_context(self.temp)
            self.root = Path(self.temp.name) / "repo"
            self.root.mkdir()
            run_synthetic_git(self.root, "init", "-q", "--template=")
            self.env = dict(os.environ, GIT_AUTHOR_NAME="Integration Fixture",
                            GIT_AUTHOR_EMAIL="fixture@example.invalid",
                            GIT_COMMITTER_NAME="Integration Fixture",
                            GIT_COMMITTER_EMAIL="fixture@example.invalid",
                            GIT_INDEX_FILE=str(Path(self.temp.name) / "fixture-index"))
            for key, value in (("core.hooksPath", "/dev/null"),
                               ("maintenance.auto", "false"), ("gc.auto", "0")):
                self.command("config", key, value)
        except BaseException:
            self.context.close()
            raise

    def command(self, *args: str, text: str = "") -> str:
        return subprocess.check_output(
            ["git", "-c", "core.hooksPath=/dev/null",
             "-c", "maintenance.auto=false", "-c", "gc.auto=0", *args],
            cwd=self.root, env=self.env, input=text, text=True, timeout=5
        ).strip()

    def commit(self, files: dict[str, str], parents=(), name=None, modes=None) -> str:
        self.command("read-tree", "--empty")
        entries = []
        for path, content in files.items():
            blob = self.command("hash-object", "-w", "--stdin", text=content)
            entries.append(f"{(modes or {}).get(path, '100644')} blob {blob}\t{path}\n")
        self.command("update-index", "--index-info", text="".join(entries))
        tree = self.command("write-tree")
        argv = ["commit-tree", tree]
        for parent in dict.fromkeys(parents):
            argv.extend(("-p", parent))
        commit = self.command(*argv, text=f"Integration regression fixture {name or tree}\n")
        if name:
            self.command("update-ref", f"refs/heads/{name}", commit)
        return commit

    def checkout(self, commit: str) -> None:
        run_synthetic_git(self.root, "checkout", "-q", "--detach", commit)

    def close(self) -> None:
        self.context.close()


def manifest(repo: Repository, ours: str, theirs: str, candidate: str) -> dict:
    plan = prepare(repo.root, ours, theirs, candidate)
    plan.update(executor="fixture-integrator",
                intent={"ours": "Retain accepted behavior",
                        "theirs": "Integrate peer-owned changes"})
    plan["checks"] = [{
        "id": "behavior", "classification": "required",
        "rationale": "Execute the affected contract's original assertion",
        "kind": "test", "format": "unittest",
        "argv": [sys.executable, "-m", "unittest", "test_behavior.py"],
        "cwd": ".", "covers": [entry["path"] for entry in plan["scope"]["files"]] or ["service.py"],
    }]
    plan["checks"].append({
        "id": "build", "classification": "required", "kind": "build", "format": "exit",
        "rationale": "Parse every candidate Python source", "cwd": ".",
        "argv": [sys.executable, "-m", "compileall", "-q", "."],
        "covers": plan["checks"][0]["covers"],
    })
    plan["outcomes"] = [
        {"path": entry["path"], "decision": "PRESERVED",
         "reason": "The accepted behavior remains supported",
         "checks": ["behavior", "build"]}
        for entry in plan["scope"]["files"]
    ]
    for entry in plan["scope"]["files"]:
        if entry["ui"]:
            # Used only for validation schema fixtures, never executed or
            # reported as actual UI evidence.
            plan["checks"][0]["kind"] = "functional"
    plan["standardDecisions"] = [
        {"path": entry["path"], "decision": "equivalent",
         "reason": "No accepted assertion was removed",
         "retainedAssertions": "Original behavior assertion must still pass",
         "checks": ["behavior"]}
        for entry in plan["scope"]["files"] if entry["standard"] and entry["differsFrom"]
    ]
    for decision in plan["standardDecisions"]:
        entry = next(e for e in plan["scope"]["files"] if e["path"] == decision["path"])
        for side in entry["differsFrom"]:
            key = f"baseline-{side}-{len(plan['checks'])}"
            plan["checks"].append({
                "id": key, "classification": "required", "kind": "test",
                "format": "unittest", "rationale": "Execute unchanged original assertion",
                "cwd": ".", "covers": [decision["path"]],
                "baselineInputs": [{"side": side, "path": decision["path"]}],
                "argv": [sys.executable, "-c",
                         "import runpy,unittest,types,sys;"
                         "m=types.ModuleType('baseline');"
                         "m.__dict__.update(runpy.run_path(sys.argv[1]));"
                         "r=unittest.TextTestRunner().run("
                         "unittest.defaultTestLoader.loadTestsFromModule(m));"
                         "sys.exit(not r.wasSuccessful())",
                         f"{{baseline:{side}:{decision['path']}}}"],
            })
            decision["checks"].append(key)
    plan["bundles"] = [
        {"id": owner["id"], "contract": "Original registered contract",
         "checks": ["behavior", "build"],
         **{facet: "Checked in the affected contract"
            for facet in ("callers", "consumers", "registration", "protocol",
                          "persistence", "runtime")},
         "gateDispositions": [
             {"gate": gate, "classification": "required",
              "reason": "Original contract proof", "check": "behavior"}
             for gate in owner["gates"]
         ]}
        for owner in plan["scope"]["architecture"]
    ]
    return plan


def review_for(plan: dict, results: dict) -> dict:
    return {
        "planDigest": digest(plan), "reviewer": "fixture-reviewer",
        "resultsDigest": digest(results),
        "reviewedPaths": [entry["path"] for entry in plan["scope"]["files"]],
        "reviewedOwners": [owner["id"] for owner in plan["scope"]["architecture"]],
        "standardsDecisions": [
            {"path": decision["path"], "verdict": "supported",
             "reason": "Fixture baseline result checked"}
            for decision in plan["standardDecisions"]],
        "findings": [], "standardsAnalysis": "Baseline assertions remain intact",
        "dependencyAnalysis": "Both ends agree on the contract",
        "counterexamples": [
            {"scenario": "A mismatched response must fail the original assertion",
             "whyRejected": "The original test checks the consumer result",
             "check": "behavior"}
        ],
    }


class IntegrationRegressions(unittest.TestCase):
    def setUp(self):
        self.repo = Repository()
        self.base_files = {
            ".gitignore": "__pycache__/\n",
            "service.py": "def value():\n    return 1\n",
            "test_behavior.py": (
                "import unittest\nfrom service import value\n"
                "class Contract(unittest.TestCase):\n"
                "    def test_value(self):\n        self.assertEqual(value(), 1)\n"
            ),
            "docs/accepted.md": "# Accepted contract\nValue remains one.\n",
        }
        self.base = self.repo.commit(self.base_files, name="base")

    def tearDown(self):
        self.repo.close()

    def pair(self, left=None, right=None, candidate=None):
        ours_files = {**self.base_files, **(left or {})}
        theirs_files = {**self.base_files, **(right or {})}
        ours = self.repo.commit(ours_files, (self.base,), name="ours")
        theirs = self.repo.commit(theirs_files, (self.base,), name="theirs")
        tip = (self.repo.commit(candidate, (ours, theirs), name="candidate")
               if candidate is not None else "auto")
        return ours, theirs, tip

    def assertBlocked(self, code, action, *args):
        with self.assertRaisesRegex(IntegrationError, code):
            action(*args)

    def test_fixture_readers_and_runner_do_not_invoke_operator_hooks_or_trace2(self):
        with tempfile.TemporaryDirectory(prefix="pt-integration-operator-") as directory:
            operator = Path(directory)
            hooks = operator / "hooks"
            hooks.mkdir()
            hook_marker = operator / "hook-ran"
            trace_marker = operator / "trace.jsonl"
            for name in ("post-checkout", "post-commit"):
                hook = hooks / name
                hook.write_text(f"#!/bin/sh\nprintf touched >> '{hook_marker}'\n")
                hook.chmod(0o755)
            config = operator / "global.gitconfig"
            config.write_text(
                f"[core]\n\thooksPath = {hooks}\n"
                f"[trace2]\n\teventTarget = {trace_marker}\n")
            with patch.dict(os.environ, {
                "GIT_CONFIG_GLOBAL": str(config),
                "GIT_TRACE2_EVENT": str(trace_marker),
                "GIT_AI_INTEGRATION_FIXTURE": "operator-observer",
            }):
                ambient = dict(os.environ)
                repo = Repository()
                try:
                    original = dict(self.base_files)
                    base = repo.commit(original, name="base")
                    ours = repo.commit({**original, "left.py": "left=1\n"},
                                       (base,), name="ours")
                    theirs = repo.commit({**original, "right.py": "right=1\n"},
                                         (base,), name="theirs")
                    plan = manifest(repo, ours, theirs, "auto")
                    tip = repo.command(
                        "commit-tree", plan["source"]["candidateTree"],
                        "-p", ours, "-p", theirs, text="Isolated integration\n")
                    repo.checkout(tip)
                    results = run_checks(
                        plan, repo.root, Path(repo.temp.name) / "results.json")
                    validate_results(plan, results)
                    self.assertEqual(git(repo.root, "rev-parse", "HEAD"), tip)
                    self.assertNotIn("GIT_AI_INTEGRATION_FIXTURE", os.environ)
                    self.assertFalse((repo.root / ".git/ai").exists())
                finally:
                    repo.close()
                self.assertFalse(Path(repo.temp.name).exists())
                self.assertEqual(dict(os.environ), ambient)
                self.assertFalse(hook_marker.exists())
                self.assertFalse(trace_marker.exists())
                self.assertIn(str(hooks), config.read_text())

    def test_silent_ui_historical_reversion_is_mandatory_review(self):
        path = "apps/desktop/src/pages/SettingsPage.tsx"
        old = {**self.base_files, path: "<main>old</main>\n"}
        old_tip = self.repo.commit(old)
        modern = {**old, path: "<main><nav>groups</nav>modern</main>\n"}
        accepted = self.repo.commit(modern, (old_tip,), name="accepted")
        ours = self.repo.commit({**modern, "rail.py": "rail = True\n"},
                                (accepted,), name="ours")
        theirs = self.repo.commit(old, (accepted,), name="theirs")
        plan = manifest(self.repo, ours, theirs, "auto")
        entry = next(e for e in plan["scope"]["files"] if e["path"] == path)
        self.assertEqual(entry["baseBlob"], entry["oursBlob"])
        self.assertEqual(entry["candidateBlob"], entry["theirsBlob"])
        self.assertTrue(entry["historicalReversion"])
        self.assertBlocked("HISTORICAL_REVERSION_UNPROVEN",
                           validate_plan, plan, self.repo.root)

    def test_historic_bad_merge_propagation_is_visible(self):
        old = {**self.base_files, "surface.py": "legacy = True\n"}
        old_tip = self.repo.commit(old)
        new = {**old, "surface.py": "legacy = False\n"}
        accepted = self.repo.commit(new, (old_tip,))
        upstream = self.repo.commit({**new, "api.py": "version = 1\n"}, (accepted,))
        bad_merge = self.repo.commit(old, (accepted, upstream), name="bad-merge")
        ours = self.repo.commit({**new, "unrelated.py": "ok = True\n"},
                                (accepted,), name="ours")
        plan = manifest(self.repo, ours, bad_merge, "auto")
        self.assertTrue(next(e for e in plan["scope"]["files"]
                             if e["path"] == "surface.py")["historicalReversion"])
        self.assertBlocked("HISTORICAL_REVERSION_UNPROVEN",
                           validate_plan, plan, self.repo.root)

    def test_bilateral_paths_cannot_be_removed_from_scope(self):
        ours, theirs, tip = self.pair({"left.py": "left=1\n"}, {"right.py": "right=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        self.assertEqual({e["path"] for e in plan["scope"]["files"]},
                         {"left.py", "right.py"})
        plan["scope"]["files"].pop()
        self.assertBlocked("SCOPE_TAMPERED", current, plan, self.repo.root,
                           ours, theirs, tip)

    def test_embedded_rust_discovery_excludes_comments_and_literals(self):
        for source in (
            "#[cfg(test)] mod tests { #[test] fn original() {} }",
            "#[tokio::test] async fn original() {}",
            "#[cfg(any(test, feature = \"native\"))] mod original {}",
            "#[rstest::rstest] fn original() {}",
        ):
            with self.subTest(source=source):
                self.assertTrue(embedded_rust_standard(source.encode()))
        for source in (
            "// #[test]\nfn ordinary() {}",
            "/* nested /* #[test] */ #[cfg(test)] */ fn ordinary() {}",
            'const TEXT: &str = "#[test] \\" #[cfg(test)]";',
            'const TEXT: &str = r###"#[cfg(test)]"###;',
            'const TEXT: &[u8] = br##"#[test]"##;',
            "#[cfg(feature = \"test\")] fn ordinary<'test>() {}",
            "const QUOTE: char = '\\''; fn ordinary() {}",
        ):
            with self.subTest(source=source):
                self.assertFalse(embedded_rust_standard(source.encode()))
        for source in ("/* #[test]", 'r##"#[test]', '"#[test]'):
            with self.subTest(source=source):
                self.assertBlocked("INVALID_STANDARD_SOURCE", embedded_rust_standard, source.encode())

    def test_embedded_original_rust_assertions_remain_in_bilateral_scope(self):
        path = "src/receipt_ledger.rs"
        original = "fn value() -> u8 { 1 }\n#[cfg(test)] mod tests { #[test] fn original() { assert_eq!(super::value(), 1); } }\n"
        replacement = "fn value() -> u8 { 2 }\n"
        for original_side in ("ours", "theirs"):
            with self.subTest(original_side=original_side):
                left = {path: original if original_side == "ours" else replacement}
                right = {path: original if original_side == "theirs" else replacement}
                ours, theirs, candidate = self.pair(
                    left, right, {**self.base_files, path: replacement}
                )
                plan = manifest(self.repo, ours, theirs, candidate)
                entry = next(e for e in plan["scope"]["files"] if e["path"] == path)
                self.assertTrue(entry["standard"])
                self.assertIn(original_side, entry["differsFrom"])
                self.assertEqual(entry[f"{original_side}Blob"], git(
                    self.repo.root, "rev-parse", f"{locals()[original_side]}:{path}"
                ))
                # Schema-only fixture: no Rust baseline runner or product proof.
                validate_plan(plan, self.repo.root)
                baseline_checks = [
                    check for check in plan["checks"]
                    if {"side": original_side, "path": path} in check.get("baselineInputs", [])
                ]
                self.assertEqual(len(baseline_checks), 1)
                baseline_checks[0]["baselineInputs"] = []
                self.assertBlocked("BASELINE_REQUIRED", validate_plan, plan, self.repo.root)

    def test_deleted_embedded_rust_standard_cannot_disappear(self):
        path = "src/receipt_ledger.rs"
        original = "#[cfg(test)] mod tests { #[test] fn original() {} }\n"
        ours, theirs, candidate = self.pair(
            {path: original}, {"other.rs": "fn ordinary() {}\n"}, dict(self.base_files)
        )
        scope = inventory(self.repo.root, source_fence(self.repo.root, ours, theirs, candidate))
        entry = next(e for e in scope["files"] if e["path"] == path)
        self.assertTrue(entry["standard"])
        self.assertIsNone(entry["candidateBlob"])
        self.assertEqual(entry["differsFrom"], ["ours"])
        self.assertFalse(next(e for e in scope["files"] if e["path"] == "other.rs")["standard"])

    def test_cross_file_protocol_mismatch_executes_and_fails(self):
        ours, theirs, _ = self.pair(
            {"service.py": "def value():\n    return {'number': 1}\n"},
            {"consumer.py": "from service import value\ndef read(): return value()['value']\n"},
        )
        candidate = self.repo.commit({
            **self.base_files, "service.py": "def value():\n    return {'number': 1}\n",
            "consumer.py": "from service import value\ndef read(): return value()['value']\n",
            "test_behavior.py": (
                "import unittest\nfrom consumer import read\n"
                "class Contract(unittest.TestCase):\n"
                "    def test_value(self):\n        self.assertEqual(read(), 1)\n"
            ),
        }, (ours, theirs))
        plan = manifest(self.repo, ours, theirs, candidate)
        self.repo.checkout(candidate)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        self.assertBlocked("REQUIRED_CHECK_FAILED", validate_results, plan, results)

    def test_weakening_standards_cannot_hide_in_an_auto_merge(self):
        ours, theirs, tip = self.pair(right={"test_behavior.py": (
            "import unittest\nclass Contract(unittest.TestCase):\n"
            "    def test_value(self):\n        self.assertTrue(True)\n"
        )})
        plan = manifest(self.repo, ours, theirs, tip)
        plan["standardDecisions"] = []
        self.assertBlocked("STANDARDS_CHANGE_UNREVIEWED", validate_plan, plan, self.repo.root)

    def test_deleted_standards_need_separate_decision(self):
        ours, theirs, _ = self.pair()
        files = dict(self.base_files)
        del files["test_behavior.py"]
        tip = self.repo.commit(files, (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        plan["standardDecisions"] = []
        self.assertBlocked("STANDARDS_CHANGE_UNREVIEWED", validate_plan, plan, self.repo.root)

    def test_target_advancement_invalidates_old_green(self):
        ours, theirs, tip = self.pair(right={"peer.py": "value=1\n"})
        plan = manifest(self.repo, ours, "theirs", tip)
        self.repo.commit({**self.base_files, "peer.py": "value=2\n"}, (theirs,), name="theirs")
        self.assertBlocked("STALE_SOURCE", current, plan, self.repo.root,
                           ours, "theirs", tip)

    def test_zero_cases_fail_even_when_runner_exits_zero(self):
        ours, theirs, _ = self.pair()
        tip = self.repo.commit({**self.base_files, "test_behavior.py": "import unittest\n"},
                               (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        # Python 3.13 itself returns exit 5 on empty discovery. Exercise the
        # dangerous runner variant that still exits zero with zero cases.
        plan["checks"][0]["argv"] = [
            sys.executable, "-c",
            "import unittest; unittest.main(module='test_behavior', exit=False)",
        ]
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        self.assertBlocked("ZERO_CASES", validate_results, plan, results)

    def test_skipped_cases_fail_even_when_runner_exits_zero(self):
        ours, theirs, _ = self.pair()
        tip = self.repo.commit({**self.base_files, "test_behavior.py": (
            "import unittest\n@unittest.skip('environment unavailable')\n"
            "class Contract(unittest.TestCase):\n"
            "    def test_value(self): pass\n"
        )}, (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        self.assertBlocked("REQUIRED_CHECK_SKIPPED_OR_FAILED", validate_results, plan, results)

    def test_missing_mandatory_check_is_blocked(self):
        ours, theirs, tip = self.pair(right={"peer.py": "value=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        self.assertBlocked("REQUIRED_CHECK_MISSING", validate_results, plan,
                           {"planDigest": digest(plan), "records": []})

    def test_real_runner_passes_preservation_and_independent_review(self):
        ours, theirs, _ = self.pair({"left.py": "left=1\n"}, {"right.py": "right=1\n"})
        candidate = source_fence(self.repo.root, ours, theirs, "auto")["candidateTree"]
        # Make the exact Git merge tree addressable without altering its bytes.
        tip = self.repo.command("commit-tree", candidate, "-p", ours, "-p", theirs,
                                text="Legitimate integration\n")
        plan = manifest(self.repo, ours, theirs, tip)
        validate_plan(plan, self.repo.root)
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        validate_results(plan, results)
        validate_review(plan, review_for(plan, results), results)
        review = review_for(plan, results)
        review["reviewer"] = plan["executor"]
        self.assertBlocked("INDEPENDENT_REVIEW_REQUIRED", validate_review, plan, review, results)
        review = review_for(plan, results)
        review["counterexamples"] = []
        self.assertBlocked("COUNTEREXAMPLE_REQUIRED", validate_review, plan, review, results)

    def test_accepted_complete_replacement_is_allowed(self):
        ours, theirs, _ = self.pair()
        tip = self.repo.commit({**self.base_files, "service.py": "def value():\n    return 2\n",
                               "test_behavior.py": (
                                   "import unittest\nfrom service import value\n"
                                   "class Contract(unittest.TestCase):\n"
                                   "    def test_value(self):\n        self.assertEqual(value(), 2)\n"
                               ),
                               "docs/accepted.md": "# Accepted replacement\nValue is two.\n"},
                              (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        ref = {"revision": tip, "path": "docs/accepted.md",
               "rationale": "Fixture owner accepted complete value replacement"}
        for outcome in plan["outcomes"]:
            outcome.update(decision="INTENTIONALLY_SUPERSEDED", acceptedChange=ref)
        for decision in plan["standardDecisions"]:
            decision.update(decision="requirement-change", acceptedChange=ref)
        plan["checks"] = [check for check in plan["checks"] if not check.get("baselineInputs")]
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        validate_results(plan, results)
        validate_review(plan, review_for(plan, results), results)

    def test_local_checkpoint_retains_unexecuted_committed_source_journey(self):
        ours, theirs, _ = self.pair({"left.py": "left=1\n"}, {"right.py": "right=1\n"})
        candidate = source_fence(self.repo.root, ours, theirs, "auto")["candidateTree"]
        tip = self.repo.command("commit-tree", candidate, "-p", ours, "-p", theirs,
                                text="Integration source checkpoint fixture\n")
        plan = manifest(self.repo, ours, theirs, tip)
        native = {
            "id": "native", "classification": "required", "kind": "functional",
            "format": "unittest", "rationale": "Remote Journey needs the new committed protocol",
            "requiredBefore": "delivery", "checkpointDependency": "committed-source",
            "deferReason": "Remote source transport synchronizes commits, not an unresolved merge index",
            "cwd": ".", "covers": plan["checks"][0]["covers"],
            "argv": [sys.executable, "-m", "unittest", "missing_runtime_test"],
        }
        plan["checks"].append(native)
        self.repo.checkout(tip)
        output = Path(self.repo.temp.name) / "checkpoint.json"
        results = run_checks(plan, self.repo.root, output, "checkpoint")
        self.assertEqual(results["phase"], "checkpoint")
        self.assertNotIn("native", {record["id"] for record in results["records"]})
        self.assertIn(native, plan["checks"])
        validate_results(plan, results, "checkpoint")
        self.assertBlocked("WRONG_PROOF_PHASE", validate_results, plan, results)
        review = review_for(plan, results)
        self.assertBlocked("WRONG_PROOF_PHASE", validate_review, plan, review, results)
        review["phase"] = "checkpoint"
        validate_review(plan, review, results)
        delivery = run_checks(plan, self.repo.root,
                              Path(self.repo.temp.name) / "delivery.json")
        self.assertIn("native", {record["id"] for record in delivery["records"]})
        self.assertBlocked("REQUIRED_CHECK_FAILED", validate_results, plan, delivery)

    def test_checkpoint_cannot_defer_unit_build_or_original_baseline(self):
        ours, theirs, tip = self.pair(right={"peer.py": "value=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        for kind in ("build", "test"):
            with self.subTest(kind=kind):
                check = plan["checks"][0]
                check.update(kind=kind, requiredBefore="delivery",
                             checkpointDependency="committed-source",
                             deferReason="Invalid attempt to omit the local verification")
                self.assertBlocked("INVALID_CHECK", validate_plan, plan, self.repo.root)
        check.update(kind="functional", baselineInputs=[{"side": "ours", "path": "peer.py"}])
        self.assertBlocked("INVALID_CHECK", validate_plan, plan, self.repo.root)

    def test_checkpoint_cannot_leave_affected_code_without_local_behavior(self):
        ours, theirs, tip = self.pair(right={"peer.py": "value=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        plan["checks"][0].update(kind="functional", requiredBefore="delivery",
                                checkpointDependency="committed-source",
                                deferReason="Runtime needs the new commit")
        self.repo.checkout(self.repo.command(
            "commit-tree", plan["source"]["candidateTree"], "-p", ours, "-p", theirs,
            text="Checkpoint coverage negative fixture\n"))
        self.assertBlocked("CHECKPOINT_PROOF_MISSING", run_checks, plan, self.repo.root,
                           Path(self.repo.temp.name) / "results.json", "checkpoint")

    def test_checkpoint_phase_is_rejected_at_external_release_entrypoints(self):
        for action in ("fanout", "github-merge"):
            with self.subTest(action=action):
                result = subprocess.run(
                    [sys.executable, str(SCRIPTS / "integration_gate.py"), action,
                     "--repo-root", str(self.repo.root), "--theirs", self.base,
                     "--phase", "checkpoint", "--plan", "/missing-plan",
                     "--results", "/missing-results", "--review", "/missing-review"],
                    capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("DELIVERY_PROOF_REQUIRED", result.stderr)

    def test_structural_success_cannot_replace_build_and_behavior(self):
        ours, theirs, tip = self.pair(right={"peer.py": "value=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        plan["checks"][0].update(kind="structural", format="exit",
                                 argv=[sys.executable, "-c", "pass"])
        self.assertBlocked("AFFECTED_BEHAVIOR_UNPROVEN", validate_plan, plan, self.repo.root)

    def test_populated_equivalence_claim_still_runs_original_assertion(self):
        ours, theirs, _ = self.pair(
            right={"test_behavior.py": (
                "import unittest\nclass Contract(unittest.TestCase):\n"
                "    def test_value(self): self.assertTrue(True)\n")})
        tip = self.repo.commit({**self.base_files,
                               "service.py": "def value(): return 9\n",
                               "test_behavior.py": (
                                   "import unittest\nclass Contract(unittest.TestCase):\n"
                                   "    def test_value(self): self.assertTrue(True)\n")},
                              (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        self.assertEqual(results["records"][0]["exitCode"], 0)
        self.assertBlocked("REQUIRED_CHECK_FAILED", validate_results, plan, results)

    def test_fabricated_counts_cannot_mask_original_zero_output(self):
        ours, theirs, _ = self.pair(right={"peer.py": "value=1\n"})
        tip = self.repo.commit({**self.base_files, "peer.py": "value=1\n"}, (ours, theirs))
        plan = manifest(self.repo, ours, theirs, tip)
        self.repo.checkout(tip)
        results = run_checks(plan, self.repo.root, Path(self.repo.temp.name) / "results.json")
        results["records"][0]["output"] = "Ran 0 tests in 0.001s\nOK\n"
        self.assertBlocked("RESULT_COUNTS_MISMATCH", validate_results, plan, results)

    def test_registered_consumer_survives_registry_deletion(self):
        registry = {"modules": [
            {"id": "producer", "root": "docs/producer", "governedPaths": ["service.py"],
             "capabilities": [{"id": "api", "contractRoots": ["service.py"],
                               "allowedDependencies": [], "consumers": [],
                               "evidenceGates": ["api-contract"]}]},
            {"id": "consumer", "root": "docs/consumer", "governedPaths": ["consumer.py"],
             "capabilities": [{"id": "client", "contractRoots": ["consumer.py"],
                               "allowedDependencies": ["api"], "consumers": [],
                               "evidenceGates": ["client-contract"]}]}]}
        self.base_files[REGISTRY] = json.dumps(registry)
        self.base = self.repo.commit(self.base_files, name="base")
        ours, theirs, _ = self.pair({"service.py": "def value(): return 1\n"},
                                   {REGISTRY: json.dumps({"modules": []})})
        plan = manifest(self.repo, ours, theirs, "auto")
        self.assertEqual({o["id"] for o in plan["scope"]["architecture"]},
                         {"producer", "consumer"})
        disposition = plan["bundles"][0]["gateDispositions"][0]
        disposition.update(classification="conditional", triggered=True, check="absent")
        self.assertBlocked("GATE_SELECTION_UNREVIEWED", validate_plan, plan, self.repo.root)
        plan["bundles"][0]["checks"] = ["behavior"]
        self.assertBlocked("DEPENDENCY_BUILD_OR_BEHAVIOR_UNPROVEN",
                           validate_plan, plan, self.repo.root)
        left, right, _ = self.pair(right={REGISTRY: json.dumps({"modules": []})})
        scope = inventory(self.repo.root, source_fence(self.repo.root, left, right, "auto"))
        self.assertEqual([entry["path"] for entry in scope["files"]], [REGISTRY])
        self.assertEqual({owner["id"] for owner in scope["architecture"]}, {"producer", "consumer"})

    def test_submit_entry_rejects_missing_evidence_and_skip(self):
        self.repo.checkout(self.base)
        for extra, expected in (([], "source-bound integration"), (["--skip-ci-gates"], "cannot produce")):
            result = subprocess.run(["bash", str(SCRIPTS / "submit-pipeline.sh"), *extra],
                                    cwd=self.repo.root, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(expected, result.stderr)
            self.assertEqual(git(self.repo.root, "rev-parse", "HEAD"), self.base)

    def test_submit_uses_immutable_target_policy_instead_of_changed_candidate(self):
        policy = "tooling/scripts/review/integration_review.py"
        accepted = {**self.base_files, policy: (
            "import sys\nprint('original accepted target policy')\nsys.exit(97)\n"
        )}
        for path in ("tooling/scripts/review/merge_scope.py",
                     "tooling/scripts/review/integration_gate.py",
                     "tooling/scripts/review/integration_evidence.py",
                     "docs/architecture/engineering/quality/integration-review.md"):
            accepted[path] = "fixture policy input\n"
        inputs = Path(self.repo.temp.name) / "evidence.json"
        inputs.write_text("{}")
        temporary = Path(self.repo.temp.name) / "submit-temp"
        temporary.mkdir()
        for original_exit in (97, 0):
            with self.subTest(original_exit=original_exit):
                accepted[policy] = (
                    f"import sys\nprint('original accepted target policy')\nsys.exit({original_exit})\n"
                )
                base = self.repo.commit(accepted, (self.base,))
                candidate = self.repo.commit(
                    {**accepted, policy: "import sys\nprint('candidate policy must not run')\nsys.exit(91)\n",
                     "tooling/scripts/execution-plan.py": (
                         "import sys\nprint('controlled post-verification failure',file=sys.stderr)\n"
                         "sys.exit(96)\n"
                     )}, (base,))
                self.repo.checkout(candidate)
                result = subprocess.run(
                    ["bash", str(SCRIPTS / "submit-pipeline.sh"), "--base", base,
                     "--integration-plan", str(inputs), "--integration-results", str(inputs),
                     "--integration-review", str(inputs)],
                    cwd=self.repo.root, env={**os.environ, "TMPDIR": str(temporary)},
                    capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, original_exit or 96, result.stderr)
                self.assertIn("original accepted target policy", result.stdout)
                self.assertNotIn("candidate policy must not run", result.stdout)
                if not original_exit:
                    self.assertIn("controlled post-verification failure", result.stderr)
                self.assertEqual(list(temporary.glob("pt-submit-policy.*")), [])

    def test_all_release_entries_reject_missing_review_before_mutation(self):
        ours, theirs, _ = self.pair({"left.py": "left=1\n"}, {"right.py": "right=1\n"})
        candidate = source_fence(self.repo.root, ours, theirs, "auto")["candidateTree"]
        tip = self.repo.command("commit-tree", candidate, "-p", ours, "-p", theirs,
                                text="Candidate fixture\n")
        plan = manifest(self.repo, ours, theirs, tip)
        self.repo.checkout(tip)
        output = Path(self.repo.temp.name)
        results = run_checks(plan, self.repo.root, output / "results.json")
        (output / "plan.json").write_text(json.dumps(plan))
        for action in ("commit", "fanout", "github-merge"):
            result = subprocess.run(
                [sys.executable, str(SCRIPTS / "integration_gate.py"), action,
                 "--ours", ours, "--theirs", theirs, "--candidate", tip,
                 "--plan", str(output / "plan.json"), "--results", str(output / "results.json"),
                 "--review", str(output / "absent-review.json"), "--execute"],
                cwd=self.repo.root, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("MISSING_OR_INVALID_EVIDENCE", result.stderr)
            self.assertEqual(git(self.repo.root, "rev-parse", "HEAD"), tip)
        validate_results(plan, results)

    def test_external_evidence_roundtrip_preserves_original_results(self):
        ours, theirs, tip = self.pair(right={"peer.py": "peer=1\n"})
        plan = manifest(self.repo, ours, theirs, tip)
        results = {"planDigest": digest(plan), "records": []}
        bundle = {"plan": plan, "results": results, "review": review_for(plan, results)}
        encoded = base64.b64encode(zlib.compress(json.dumps(bundle).encode())).decode()
        restored = decode(encoded)
        self.assertEqual(restored, bundle)
        output = Path(self.repo.temp.name)
        write_bundle(restored, output)
        self.assertEqual(json.loads((output / "results.json").read_text()), results)
        self.assertBlocked("INVALID_EVIDENCE", decode,
                           base64.b64encode(zlib.compress(b"{}")).decode())

    def test_evidence_pack_rejects_checkpoint_before_writing_output(self):
        output = Path(self.repo.temp.name)
        inputs = {}
        for key in ("plan", "results", "review"):
            inputs[key] = output / f"{key}.json"
        for key in ("results", "review"):
            with self.subTest(checkpoint=key):
                for name, path in inputs.items():
                    path.write_text(json.dumps({"phase": "checkpoint" if name == key
                                                else "delivery"}))
                target = output / f"{key}-dispatch.json"
                argv = [sys.executable, str(SCRIPTS / "integration_evidence.py"), "pack",
                        "--pr", "1", "--output", str(target)]
                for name, path in inputs.items():
                    argv.extend((f"--{name}", str(path)))
                result = subprocess.run(argv, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("DELIVERY_PROOF_REQUIRED", result.stderr)
                self.assertFalse(target.exists())
                target.write_text("Existing delivery artifact must survive\n")
                result = subprocess.run(argv, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(target.read_text(), "Existing delivery artifact must survive\n")

    def test_real_commit_and_fanout_use_same_final_source_evidence(self):
        ours, theirs, _ = self.pair({"left.py": "left=1\n"}, {"right.py": "right=1\n"})
        self.repo.checkout(ours)
        env = {key: value for key, value in self.repo.env.items() if key != "GIT_INDEX_FILE"}
        subprocess.run(["git", "merge", "--no-commit", "--no-ff", theirs],
                       cwd=self.repo.root, env=env, capture_output=True, text=True, check=True)
        plan = manifest(self.repo, ours, theirs, "index")
        output = Path(self.repo.temp.name)
        results = run_checks(plan, self.repo.root, output / "results.json")
        (output / "plan.json").write_text(json.dumps(plan))
        (output / "review.json").write_text(json.dumps(review_for(plan, results)))
        (output / "message.txt").write_text("test: integrate approved fixture behavior\n")
        common = ["--plan", str(output / "plan.json"), "--results", str(output / "results.json"),
                  "--review", str(output / "review.json")]
        result = subprocess.run(
            [sys.executable, str(SCRIPTS / "integration_gate.py"), "commit",
             "--ours", "HEAD", "--theirs", "MERGE_HEAD", "--candidate", "index",
             "--message-file", str(output / "message.txt"), *common, "--execute"],
            cwd=self.repo.root, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        final = git(self.repo.root, "rev-parse", "HEAD")
        self.assertEqual(git(self.repo.root, "rev-parse", "HEAD^{tree}"),
                         plan["source"]["candidateTree"])
        target = output / "target"
        subprocess.run(["git", "worktree", "add", "-q", "--detach", str(target), ours],
                       cwd=self.repo.root, check=True)
        try:
            result = subprocess.run(
                [sys.executable, str(SCRIPTS / "integration_gate.py"), "fanout",
                 "--ours", ours, "--theirs", theirs, "--candidate", "HEAD",
                 "--target", str(target), "--target-head", ours, *common, "--execute"],
                cwd=self.repo.root, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(git(target, "rev-parse", "HEAD"), final)
            # A stale inventoried target must be refused even if all proof is green.
            result = subprocess.run(
                [sys.executable, str(SCRIPTS / "integration_gate.py"), "fanout",
                 "--ours", ours, "--theirs", theirs, "--candidate", "HEAD",
                 "--target", str(target), "--target-head", ours, *common, "--execute"],
                cwd=self.repo.root, env=env, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("CONCURRENT_CHANGE_DETECTED", result.stderr)
            self.assertEqual(git(target, "rev-parse", "HEAD"), final)
        finally:
            subprocess.run(["git", "worktree", "remove", str(target)],
                           cwd=self.repo.root, check=True)

    def test_report_level_errors_never_become_passed_cases(self):
        bad_reports = [
            ("junit", '<testsuites errors="1"><testsuite tests="1">'
             '<testcase name="ok"/></testsuite><testsuite errors="1"><error/>'
             '</testsuite></testsuites>'),
            ("vitest", json.dumps({"success": True, "numPassedTests": 1,
                                  "numFailedTests": 0, "numTotalTests": 1,
                                  "numFailedTestSuites": 1})),
            ("vitest", json.dumps({"success": False, "numPassedTests": 1,
                                  "numFailedTests": 0, "numTotalTests": 1,
                                  "numRuntimeErrorTestSuites": 1})),
        ]
        for fmt, report in bad_reports:
            check = {"id": "report", "classification": "required", "format": fmt}
            plan = {"checks": [check], "scope": {"files": []}}
            results = {"planDigest": digest(plan), "records": [{
                "id": "report", "checkDigest": digest(check), "exitCode": 0,
                "output": "", "reportOutput": report,
                "counts": case_counts(check, "", report),
            }]}
            self.assertBlocked("REQUIRED_CHECK_SKIPPED_OR_FAILED", validate_results, plan, results)
        for fmt, report in [
                ("junit", '<testsuite tests="1" errors="0" failures="0"><testcase name="ok"/></testsuite>'),
                ("vitest", json.dumps({"success": True, "numPassedTests": 1,
                                      "numFailedTests": 0, "numTotalTests": 1}))]:
            self.assertEqual(case_counts({"id": "good", "format": fmt}, "", report),
                             {"executed": 1, "failed": 0, "skipped": 0})

    def test_file_mode_change_is_part_of_original_standards_review(self):
        path = "tests/check.sh"
        files = {**self.base_files, path: "#!/bin/sh\nexit 0\n"}
        self.base_files = files
        self.base = self.repo.commit(files, modes={path: "100755"})
        ours = self.repo.commit(files, (self.base,), modes={path: "100755"})
        theirs = self.repo.commit(files, (self.base,), modes={path: "100755"})
        tip = self.repo.commit(files, (ours, theirs), modes={path: "100644"})
        plan = manifest(self.repo, ours, theirs, tip)
        entry = next(e for e in plan["scope"]["files"] if e["path"] == path)
        self.assertEqual(entry["oursBlob"], entry["candidateBlob"])
        self.assertNotEqual(entry["oursEntry"]["mode"], entry["candidateEntry"]["mode"])
        self.assertTrue(entry["differsFrom"])
        plan["standardDecisions"] = []
        self.assertBlocked("STANDARDS_CHANGE_UNREVIEWED", validate_plan, plan, self.repo.root)

    def test_mjs_shell_and_unknown_executables_need_real_build_and_behavior(self):
        for path in ("scripts/rule.mjs", "scripts/rule.cjs", "scripts/check.sh", "scripts/tool"):
            ours, theirs, _ = self.pair()
            tip = self.repo.commit({**self.base_files, path: "exit 0\n"}, (ours, theirs),
                                   modes={path: "100755"})
            plan = manifest(self.repo, ours, theirs, tip)
            plan["checks"] = [{
                "id": "syntax", "classification": "required", "kind": "structural",
                "format": "exit", "argv": ["bash", "-n", path], "covers": [path],
                "rationale": "Only syntax was checked",
            }]
            for outcome in plan["outcomes"]:
                outcome["checks"] = ["syntax"]
            self.assertBlocked("AFFECTED_BUILD_UNPROVEN", validate_plan, plan, self.repo.root)

    def test_last_merge_proof_cannot_deliver_unreviewed_earlier_changes(self):
        original = self.base
        self.base_files["auth.py"] = "def permit(actor): return actor == 'owner'\n"
        self.base = self.repo.commit(self.base_files, (original,))
        ours, theirs, _ = self.pair({"docs/left.md": "Left documentation\n"},
                                   {"docs/right.md": "Right documentation\n"})
        tree = source_fence(self.repo.root, ours, theirs, "auto")["candidateTree"]
        tip = self.repo.command("commit-tree", tree, "-p", ours, "-p", theirs,
                                text="Documentation merge\n")
        plan = manifest(self.repo, ours, theirs, tip)
        self.assertNotIn("auth.py", {e["path"] for e in plan["scope"]["files"]})
        self.repo.checkout(tip)
        output = Path(self.repo.temp.name)
        results = run_checks(plan, self.repo.root, output / "results.json")
        (output / "plan.json").write_text(json.dumps(plan))
        (output / "review.json").write_text(json.dumps(review_for(plan, results)))
        target = output / "target"
        subprocess.run(["git", "worktree", "add", "-q", "--detach", str(target), original],
                       cwd=self.repo.root, check=True)
        try:
            result = subprocess.run(
                [sys.executable, str(SCRIPTS / "integration_gate.py"), "fanout",
                 "--ours", ours, "--theirs", theirs, "--candidate", tip,
                 "--target", str(target), "--target-head", original,
                 "--plan", str(output / "plan.json"), "--results", str(output / "results.json"),
                 "--review", str(output / "review.json"), "--execute"],
                cwd=self.repo.root, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("UNREVIEWED_TARGET_SOURCE", result.stderr)
            self.assertEqual(git(target, "rev-parse", "HEAD"), original)
        finally:
            subprocess.run(["git", "worktree", "remove", str(target)],
                           cwd=self.repo.root, check=True)


def historical_replay(root: Path) -> dict:
    fixture = json.loads((Path(__file__).resolve().parents[3] /
                          "tooling/review-fixtures/integration-settings-history.json").read_text())
    path = fixture["path"]
    # Isolate just the exact historical file blobs in real topology, avoiding
    # unrelated thousands of files and keeping the original repo read-only.
    with tempfile.TemporaryDirectory(prefix="pt-settings-history-"):
        repo = Repository()
        try:
            old = subprocess.check_output(
                ["git", "show", fixture["oldBlob"]], cwd=root, text=True)
            new = subprocess.check_output(
                ["git", "show", fixture["acceptedBlob"]], cwd=root, text=True)
            old_tip = repo.commit({path: old})
            accepted = repo.commit({path: new}, (old_tip,))
            ours = repo.commit({path: new, "left.py": "left=1\n"}, (accepted,))
            prior_branch = repo.commit({path: new, "api.py": "api=1\n"}, (accepted,))
            bad = repo.commit({path: old}, (accepted, prior_branch))
            fence = source_fence(repo.root, ours, bad, "auto")
            entry = next(e for e in inventory(repo.root, fence)["files"] if e["path"] == path)
            assert entry["baseBlob"] == fixture["acceptedBlob"]
            assert entry["candidateBlob"] == fixture["oldBlob"]
            assert entry["historicalReversion"]
            actual = source_fence(root, fixture["ours"], fixture["theirs"],
                                  fixture["propagationMerge"])
            assert actual["mergeBase"] == fixture["mergeBase"]
            assert git(root, "rev-parse", f"{actual['mergeBase']}:{path}") == fixture["acceptedBlob"]
            assert git(root, "rev-parse", f"{actual['ours']}:{path}") == fixture["acceptedBlob"]
            assert git(root, "rev-parse", f"{actual['theirs']}:{path}") == fixture["oldBlob"]
            plan = manifest(repo, ours, bad, "auto")
            try:
                validate_plan(plan, repo.root)
            except IntegrationError as error:
                assert fixture["expected"] in str(error), str(error)
                return {"case": "actual-settings-history", "status": "REJECTED",
                        "reason": str(error), "actualSource": actual}
            raise AssertionError("Settings regression was incorrectly admitted")
        finally:
            repo.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--historical-repo", type=Path)
    args = parser.parse_args()
    result = unittest.TextTestRunner(verbosity=2).run(
        unittest.TestSuite(
            unittest.defaultTestLoader.loadTestsFromTestCase(case)
            for case in (IntegrationRegressions, EvidenceTransportRegressions)))
    if args.historical_repo and result.wasSuccessful():
        print(json.dumps(historical_replay(args.historical_repo), indent=2))
    raise SystemExit(0 if result.wasSuccessful() else 1)
