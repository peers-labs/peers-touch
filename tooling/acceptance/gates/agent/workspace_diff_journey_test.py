"""Reject false file disclosure and motion proof at the original Journey owner."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from tooling.acceptance.gates.agent import workspace_diff_journey as journey
from tooling.acceptance.gates.agent.workspace_diff_oracle import reconstruct_changed_lines


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class WorkspaceDiffOracleTests(unittest.TestCase):
    def test_standard_single_line_and_original_explicit_hunks_reconstruct_exact_bytes(self):
        for before, patch, after in (
            (b"", "@@ -0,0 +1 @@\n+one\n", b"one\n"),
            (b"one\n", "@@ -1 +0,0 @@\n-one\n", b""),
            (b"one\n", "@@ -1 +1 @@\n-one\n+two\n", b"two\n"),
            (b"one\ntwo\n", "@@ -1,2 +1,2 @@\n one\n-two\n+three\n", b"one\nthree\n"),
        ):
            with self.subTest(patch=patch):
                self.assertEqual(reconstruct_changed_lines(
                    before, "--- a/a.txt\n+++ b/a.txt\n" + patch, "a.txt"), after)

    def test_standard_hunks_still_reject_wrong_source_or_line_counts(self):
        for patch in (
            "@@ -1 +1 @@\n-wrong\n+two\n",
            "@@ -1,2 +1 @@\n-one\n+two\n",
            "@@ -invalid +1 @@\n-one\n+two\n",
        ):
            with self.subTest(patch=patch), self.assertRaises(AssertionError):
                reconstruct_changed_lines(
                    b"one\n", "--- a/a.txt\n+++ b/a.txt\n" + patch, "a.txt")

    def row(self, *, reduced=False, counts="", shimmer="", entrance=0):
        return {
            "toolCallId": "write-1", "reducedMotion": reduced, "counts": counts,
            "shimmerAnimation": shimmer, "valueAnimations": entrance,
        }

    def test_actual_reduced_motion_accepts_static_exact_count_arrival(self):
        journey._verify_file_tool_motion([
            self.row(reduced=True), self.row(reduced=True, counts="+1−1"),
        ], require)

    def test_reduced_motion_rejects_either_animation_and_missing_counts(self):
        for rows in (
            [self.row(reduced=True, counts="+1−1", shimmer="pt-text-shimmer")],
            [self.row(reduced=True, counts="+1−1", entrance=1)],
            [self.row(reduced=True)],
        ):
            with self.subTest(rows=rows), self.assertRaises(AssertionError):
                journey._verify_file_tool_motion(rows, require)

    def test_normal_motion_still_requires_running_shimmer_and_actual_count_entrance(self):
        shimmer = self.row(shimmer="pt-text-shimmer")
        counts = self.row(counts="+1−1", entrance=1)
        journey._verify_file_tool_motion([shimmer, counts], require)
        for rows in ([shimmer], [counts], [self.row(counts="+1−1")]):
            with self.subTest(rows=rows), self.assertRaises(AssertionError):
                journey._verify_file_tool_motion(rows, require)

    def test_missing_actual_preference_cannot_qualify_motion(self):
        row = self.row(counts="+1−1")
        del row["reducedMotion"]
        with self.assertRaisesRegex(AssertionError, "actual media preference"):
            journey._verify_file_tool_motion([row], require)

    def runner(self, *, expanded=False, patch_visible=False):
        state = {
            "counts": "+1−1", "sameLine": True, "height": 24,
            "shimmer": False, "expanded": "true" if expanded else "false",
        }
        driver = Mock()
        driver.execute_script.side_effect = lambda script, *_: dict(state) if "counts:" in script else None
        runner = SimpleNamespace(
            driver=driver, screenshots={}, journey_evidence={},
            click_visible=Mock(side_effect=lambda *_: state.update(
                expanded="false" if state["expanded"] == "true" else "true")),
            visible_element_state=Mock(side_effect=lambda selector:
                bool(state["expanded"] == "true" or patch_visible)
                if "workspace-file" in selector else {"visible": True}),
        )
        return runner

    def wait(self, predicate, *_):
        self.assertTrue(predicate())

    def test_default_open_or_visible_patch_is_rejected_before_any_click(self):
        for inputs in ({"expanded": True}, {"patch_visible": True}):
            with self.subTest(inputs=inputs):
                runner = self.runner(**inputs)
                with self.assertRaisesRegex(AssertionError, "initially be collapsed"):
                    journey._verify_file_tool_header(
                        runner, {}, {"toolCallId": "write-1"}, (1, 1), self.wait, require)
                runner.click_visible.assert_not_called()

    def test_collapsed_header_exercises_both_open_and_close(self):
        runner = self.runner()
        journey._verify_file_tool_header(
            runner, {}, {"toolCallId": "write-1"}, (1, 1), self.wait, require)
        self.assertEqual(runner.click_visible.call_count, 2)
        self.assertEqual(runner.journey_evidence["fileToolHeaders"][0]["collapsed"]["expanded"], "false")


if __name__ == "__main__":
    unittest.main()
