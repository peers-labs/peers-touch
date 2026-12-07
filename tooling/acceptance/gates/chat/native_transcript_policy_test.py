"""Regressions for native transcript observation boundaries, not product proof."""
import json
from pathlib import Path
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from tooling.acceptance.gates.chat import native_transcript_policy as policy


class NativeScrollTimingTests(unittest.TestCase):
    @staticmethod
    def require(condition, reason):
        if not condition:
            raise AssertionError(reason)

    def test_long_native_motion_can_hide_after_its_last_scroll(self):
        motion = {"scrollEvents": 30, "firstActiveMs": 100,
                  "lastScrollMs": 7000, "hiddenMs": 7600}
        self.assertTrue(policy.scroll_has_hidden(motion))
        self.assertFalse(policy.scroll_has_hidden({**motion, "lastScrollMs": 7700}))

    def test_missing_activity_or_hidden_transition_is_not_stopping_proof(self):
        motion = {"scrollEvents": 1, "firstActiveMs": 100,
                  "lastScrollMs": 200, "hiddenMs": 800}
        for value in (None, {}, {**motion, "scrollEvents": 0},
                      {**motion, "firstActiveMs": None}, {**motion, "hiddenMs": None},
                      {**motion, "lastScrollMs": "200"}):
            with self.subTest(value=value):
                self.assertFalse(policy.scroll_has_hidden(value))

    def test_original_dom_observer_records_motion_and_releases_its_listeners(self):
        harness = r"""
          const fs = require('fs');
          const {JSDOM} = require(require.resolve('jsdom', {
            paths: [require.resolve('vitest/package.json')],
          }));
          const input = JSON.parse(fs.readFileSync(0, 'utf8'));
          const dom = new JSDOM('<div id="scroll" data-scrollbar-active="false"></div>');
          global.window = dom.window;
          global.document = window.document;
          global.MutationObserver = window.MutationObserver;
          let clock = 100;
          global.performance = {now: () => clock};
          const node = document.querySelector('#scroll');
          const timerOwners = [window.setTimeout, window.clearTimeout,
            window.requestAnimationFrame, window.cancelAnimationFrame];
          const timersUnchanged = () => timerOwners.every((owner, index) =>
            owner === [window.setTimeout, window.clearTimeout,
              window.requestAnimationFrame, window.cancelAnimationFrame][index]);
          (async () => {
            new Function(input.start)('#scroll');
            const nonintrusive = timersUnchanged();
            node.scrollTop = 4500;
            node.dispatchEvent(new window.Event('scroll'));
            node.dataset.scrollbarActive = 'true';
            await Promise.resolve();
            clock = 7000;
            node.scrollTop = 0;
            node.dispatchEvent(new window.Event('scroll'));
            clock = 7600;
            node.dataset.scrollbarActive = 'false';
            await Promise.resolve();
            const observed = new Function(input.stop)();
            clock = 9000;
            node.dispatchEvent(new window.Event('scroll'));
            node.dataset.scrollbarActive = 'true';
            await Promise.resolve();
            process.stdout.write(JSON.stringify({
              observed, released: !window.__ptTranscriptScroll,
              nonintrusive, timersUnchanged: timersUnchanged(),
            }));
          })().catch(error => { console.error(error); process.exitCode = 1; });
        """
        completed = subprocess.run(
            ["node", "-e", harness],
            input=json.dumps({"start": policy.OBSERVE_SCROLL,
                              "stop": policy.STOP_SCROLL_OBSERVATION}),
            cwd=Path(__file__).resolve().parents[4] / "apps/desktop",
            text=True, capture_output=True, timeout=10,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        result = json.loads(completed.stdout)
        self.assertTrue(result["nonintrusive"])
        self.assertTrue(result["timersUnchanged"])
        self.assertTrue(result["released"])
        self.assertEqual(result["observed"]["scrollEvents"], 2)
        self.assertEqual(result["observed"]["lastScrollMs"], 7000)
        self.assertEqual(result["observed"]["hiddenMs"], 7600)
        self.assertEqual(result["observed"]["terminal"], {
            "ms": 7600, "connected": True, "active": "false", "top": 0,
        })

    def run_scroll(self, hidden_ms, *, changed_width=False):
        resting = {"height": 500, "scrollHeight": 6000, "top": 5000,
                   "width": 550, "active": "false", "thumb": "transparent", "motion": None}
        active = {**resting, "active": "true", "top": 4500, "thumb": "painted"}
        motion = {"scrollEvents": 30, "firstActiveMs": 100,
                  "lastScrollMs": 7000, "hiddenMs": hidden_ms}
        idle = {**resting, "top": 0, "motion": motion,
                "width": 549 if changed_width else 550}
        runner = SimpleNamespace(driver=MagicMock(), press_native_key=MagicMock(),
                                 screenshots={}, dom_evidence={})
        runner.driver.execute_script.side_effect = [None, None, motion]
        waits = []

        def wait(operation, description, **kwargs):
            waits.append((description, kwargs["timeout"]))
            value = operation()
            self.require(value is not None, description)
            return value

        with patch.object(policy, "scroll_snapshot", side_effect=[
            resting, resting, resting, active, idle,
        ]), patch.object(policy, "hover"):
            try:
                result = policy.prove_scroll(
                    runner, "#original-scroll", "long", wait, self.require, overflow=True,
                )
            except AssertionError:
                self.assertEqual(runner.dom_evidence["longScrollTiming"], motion)
                self.assertEqual(len(runner.dom_evidence["longScrollFrames"]), 2)
                self.assertEqual(runner.dom_evidence["longScrollFrames"][-1], idle)
                raise
        self.assertEqual(runner.dom_evidence["longScrollTiming"], motion)
        self.assertIn(("long scrollbar hides after native scrolling stops", 15), waits)
        return result

    def test_driver_wait_keeps_native_hide_deadline_after_motion(self):
        result = self.run_scroll(7600)
        self.assertEqual(result["idle"]["motion"]["hiddenMs"], 7600)

    def test_hide_over_five_seconds_remains_a_failure_and_releases_observer(self):
        with self.assertRaisesRegex(AssertionError, "within five seconds"):
            self.run_scroll(12001)

    def test_width_change_remains_a_failure_and_releases_observer(self):
        with self.assertRaisesRegex(AssertionError, "resized"):
            self.run_scroll(7600, changed_width=True)

    def test_missing_idle_transition_preserves_current_dom_observations(self):
        with self.assertRaisesRegex(AssertionError, "hides after native scrolling stops"):
            self.run_scroll(None)


class NativeChatPreparationTests(unittest.TestCase):
    def test_missing_self_conversation_stops_before_native_navigation(self):
        runner = SimpleNamespace(driver=MagicMock(), actor_ptid="fixture-self",
                                 click_visible=MagicMock())
        with patch.object(policy, "call_async_harness", return_value={}) as call:
            with self.assertRaisesRegex(AssertionError, "returned no conversation"):
                policy.prove_saved_messages_scroll(
                    runner, MagicMock(), NativeScrollTimingTests.require,
                )
        self.assertEqual(call.call_args.kwargs["namespace"], "chat")
        runner.click_visible.assert_not_called()


if __name__ == "__main__":
    unittest.main()
