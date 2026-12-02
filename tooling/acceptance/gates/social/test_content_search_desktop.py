"""Regression signals for the original Social native comment audit."""
import copy
import unittest

from tooling.acceptance.gates.social.content_search_desktop import original_comment_audit_violation


def rect(top, bottom):
    return {"top": top, "bottom": bottom, "left": 60, "right": 860,
            "width": 800, "height": bottom - top}


def acquired_audit():
    sample = {
        "elapsedMs": 500, "reason": "focusin", "visibilityState": "visible",
        "searchOpen": False, "targetPresent": True, "highlighted": True, "focused": True,
        "target": rect(640, 693),
        "scroller": {"rect": rect(37, 799), "clientHeight": 762, "scrollTop": 215, "scrollHeight": 977},
        "ancestors": [{"classes": ["ds-stage"], "rect": rect(1, 799)}],
    }
    acquired = {**copy.deepcopy(sample), "elapsedMs": 2000, "reason": "acquisition-complete"}
    final = {**copy.deepcopy(sample), "elapsedMs": 2200, "reason": "final"}
    return {"postId": "original-post", "commentId": "original-comment",
            "records": [sample, acquired], "final": final, "dropped": 0,
            "acquisition": {"postId": "original-post", "acquired": True, "generation": 1},
            "cleanupComplete": True}


class OriginalCommentAuditTest(unittest.TestCase):
    def test_completed_acquisition_and_continuous_target_pass(self):
        self.assertIsNone(original_comment_audit_violation(acquired_audit()))

    def test_middle_clipping_fails_even_when_final_target_recovers(self):
        audit = acquired_audit()
        audit["records"][1]["target"] = rect(1524, 1577)
        self.assertIn("clipped at 2000ms", original_comment_audit_violation(audit))

    def test_middle_container_growth_fails_even_after_recovery(self):
        audit = acquired_audit()
        audit["records"][1]["scroller"]["rect"] = rect(37, 1800)
        self.assertIn("escaped its container", original_comment_audit_violation(audit))

    def test_intermediate_target_removal_and_focus_loss_are_not_filtered_out(self):
        for key in ("targetPresent", "focused", "highlighted"):
            with self.subTest(key=key):
                audit = acquired_audit()
                audit["records"][1][key] = False
                self.assertIn("was lost", original_comment_audit_violation(audit))

    def test_hidden_or_reopened_destination_fails(self):
        for key, value in (("visibilityState", "hidden"), ("searchOpen", True)):
            audit = acquired_audit()
            audit["records"][1][key] = value
            self.assertIn("was lost", original_comment_audit_violation(audit))

    def test_missing_acquisition_receipt_cannot_close_early(self):
        audit = acquired_audit()
        del audit["acquisition"]
        self.assertIn("completion is missing", original_comment_audit_violation(audit))

    def test_receipt_without_observation_boundary_fails(self):
        audit = acquired_audit()
        audit["records"] = audit["records"][:1]
        self.assertIn("ended before", original_comment_audit_violation(audit))

    def test_wrong_parent_and_failed_original_acquisition_fail(self):
        for patch in ({"postId": "another-post"}, {"acquired": False}, {"generation": None}):
            audit = acquired_audit()
            audit["acquisition"].update(patch)
            self.assertIn("completion is missing", original_comment_audit_violation(audit))

    def test_missing_geometry_and_dropped_samples_fail(self):
        audit = acquired_audit()
        audit["records"][1]["target"]["top"] = float("nan")
        self.assertIn("geometry is missing", original_comment_audit_violation(audit))
        audit = acquired_audit()
        audit["dropped"] = 1
        self.assertIn("dropped", original_comment_audit_violation(audit))

    def test_final_frame_and_cleanup_are_required(self):
        for patch in ({"final": None}, {"cleanupComplete": False}):
            audit = acquired_audit()
            audit.update(patch)
            self.assertIsNotNone(original_comment_audit_violation(audit))


if __name__ == "__main__":
    unittest.main()
