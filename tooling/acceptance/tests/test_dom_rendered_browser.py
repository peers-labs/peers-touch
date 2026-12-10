"""Opt-in actual Chromium self-validation; it supplies no product proof."""

from __future__ import annotations

import os
import time
import threading
import unittest
from unittest.mock import Mock

from tooling.acceptance.core import DriverError
from tooling.acceptance.drivers.dom import (
    DOM_CLICK, DOM_OBSERVE, DOM_SET_VALUE, DOM_TARGET, DOMObservation,
)
from tooling.acceptance.gates.chat.mixed_native_text import _exercise_typing
from tooling.acceptance.gates.mobile.simulator_runtime_binding import MobileSimulatorRuntimeBinding
from tooling.acceptance.provisioners.mobile_simulator import MobileSimulatorAppiumCapabilityHandler


@unittest.skipUnless(os.environ.get("PT_DOM_BROWSER_SELF_TEST") == "1", "Explicit browser equipment required")
class RenderedDOMBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        from playwright.sync_api import sync_playwright

        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self) -> None:
        self.page = self.browser.new_page(viewport={"width": 640, "height": 480})
        self.page.set_content("""
        <style>
          body {margin: 0}
          #field {position: absolute; left: 20px; top: 20px; width: 180px; height: 60px}
          #status {position: absolute; left: 20px; top: 130px; width: 180px; height: 40px}
          #act {position: absolute; left: 20px; top: 90px}
          #overlay {position: fixed; inset: 0; z-index: 10; background: white}
        </style>
        <textarea id="field">retained</textarea><button id="act">Act</button>
        <div id="status">Idle</div>
        <script>
          window.inputCount = 0; window.clickCount = 0;
          field.addEventListener('input', () => inputCount++);
          act.addEventListener('click', () => clickCount++);
        </script>
        """)
        self.page.wait_for_load_state("networkidle")

    def tearDown(self) -> None:
        self.page.close()

    def execute_script(self, script, *args):
        return self.page.evaluate(
            "args => (function() {" + script + "}).apply(null, args)", list(args),
        )

    def test_modal_blocks_underlying_events_and_observations_until_visible_choice(self) -> None:
        self.page.evaluate("""() => {
          document.body.insertAdjacentHTML('beforeend',
            '<div id="overlay" role="dialog" aria-modal="true"><button id="restore">Restore</button></div>');
          restore.onclick = () => overlay.remove();
        }""")
        self.assertFalse(self.execute_script(DOM_SET_VALUE, "#field", "lost")["updated"])
        self.assertFalse(self.execute_script(DOM_CLICK, "#act")["activated"])
        self.assertFalse(self.execute_script(DOM_OBSERVE, "#status", "Idle", None)["visible"])
        self.assertEqual(self.page.evaluate("[field.value, inputCount, clickCount]"), ["retained", 0, 0])
        self.assertTrue(self.execute_script(DOM_CLICK, "#restore")["activated"])
        self.assertTrue(self.execute_script(DOM_SET_VALUE, "#field", "new")["updated"])
        self.assertTrue(self.execute_script(DOM_CLICK, "#act")["activated"])
        self.assertEqual(self.page.evaluate("[field.value, inputCount, clickCount]"), ["new", 1, 1])

    def test_modal_scope_blocks_background_even_with_pointer_events_none(self) -> None:
        self.page.evaluate("""
          document.body.insertAdjacentHTML('beforeend',
            '<div id="overlay" role="dialog" aria-modal="true" style="pointer-events:none">Decision</div>');
        """)
        self.assertFalse(self.execute_script(DOM_SET_VALUE, "#field", "lost")["updated"])
        self.assertEqual(self.page.evaluate("inputCount"), 0)

    def test_readonly_disabled_inert_transparent_and_foreign_hit_do_not_receive_input(self) -> None:
        for attribute in ("readonly", "disabled", "inert", 'aria-disabled="true"', 'style="opacity:0"'):
            with self.subTest(attribute=attribute):
                self.page.evaluate("(attribute) => {field.outerHTML = '<textarea id=\"field\" ' + attribute + '>retained</textarea>';}", attribute)
                self.assertFalse(self.execute_script(DOM_SET_VALUE, "#field", "lost")["updated"])
                self.assertEqual(self.page.evaluate("field.value"), "retained")
        self.page.evaluate("""
          field.removeAttribute('style');
          document.body.insertAdjacentHTML('beforeend',
            '<div style="position:absolute;left:0;top:0;width:220px;height:85px;background:red;z-index:10"></div>');
        """)
        self.assertFalse(self.execute_script(DOM_SET_VALUE, "#field", "lost")["updated"])

    def test_scroll_reveals_clipped_control_but_never_in_final_native_geometry_read(self) -> None:
        self.page.set_content("""
          <style>body{margin:0} #clip{height:80px;width:100px;overflow:auto}
          #space{height:500px;padding-top:300px} button{height:30px;width:80px}</style>
          <div id="clip"><div id="space"><button id="target">Target</button></div></div>
        """)
        geometry = DOM_TARGET + "return domTarget(document.querySelector('#target'), {action:'click', allowScroll:arguments[0]});"
        self.assertIsNone(self.execute_script(geometry, False))
        self.assertEqual(self.page.evaluate("clip.scrollTop"), 0)
        target = self.execute_script(geometry, True)
        self.assertIsInstance(target, dict)
        self.assertGreater(self.page.evaluate("clip.scrollTop"), 0)
        self.assertEqual(target, self.execute_script(geometry, False))

    def test_ambiguous_controls_are_refused_before_any_event(self) -> None:
        self.page.evaluate("""
          act.className = 'same';
          document.body.insertAdjacentHTML('beforeend', '<button class="same" style="position:absolute;left:260px;top:90px">Other</button>');
        """)
        with self.assertRaisesRegex(Exception, "ambiguous"):
            self.execute_script(DOM_CLICK, ".same")
        self.assertEqual(self.page.evaluate("clickCount"), 0)

    def test_compact_auth_requires_original_veil_release_and_current_footer_hit(self) -> None:
        from tooling.acceptance.gates.chat.drawer_layout import COMPACT_AUTH_SURFACE_SCRIPT

        self.page.set_viewport_size({"width": 360, "height": 640})
        self.page.set_content("""
          <style>
            body{margin:0} button{position:absolute;left:20px;top:580px;width:100px;height:30px}
            #pt-boot-fallback{position:fixed;inset:0;z-index:99;background:white}
            #pt-boot-fallback[data-hidden]{visibility:hidden;pointer-events:none}
          </style>
          <button data-action-id="auth.language">Language</button>
          <div id="pt-boot-fallback" aria-busy="true"></div>
        """)
        self.assertFalse(self.execute_script(COMPACT_AUTH_SURFACE_SCRIPT))
        self.page.evaluate("document.getElementById('pt-boot-fallback').setAttribute('data-hidden', '')")
        self.assertTrue(self.execute_script(COMPACT_AUTH_SURFACE_SCRIPT))
        self.page.evaluate("""document.body.insertAdjacentHTML('beforeend',
          '<div id="foreign" style="position:fixed;inset:0;z-index:100;background:white"></div>')""")
        self.assertFalse(self.execute_script(COMPACT_AUTH_SURFACE_SCRIPT))
        self.page.evaluate("foreign.remove(); document.getElementById('pt-boot-fallback').remove()")
        self.assertFalse(self.execute_script(COMPACT_AUTH_SURFACE_SCRIPT))

    def test_delayed_transport_retains_a_real_transient_paint_before_read(self) -> None:
        with DOMObservation(self, "#status", ["Busy"], 2) as observation:
            self.page.evaluate("""
              setTimeout(() => document.getElementById('status').textContent = 'Busy', 30);
              setTimeout(() => document.getElementById('status').textContent = 'Idle', 200);
            """)
            self.page.wait_for_timeout(350)
            self.assertFalse(self.execute_script(DOM_OBSERVE, "#status", "Busy", None)["matched"])
            state = observation.read()
            self.assertIsNotNone(state["matchedAtMs"])
            self.assertGreater(state["clearedAtMs"], state["matchedAtMs"])
            self.assertFalse(state["visible"])
        self.assertIsNone(self.page.evaluate("(key) => window[key] ?? null", observation.observation_id))

    def test_covered_transient_and_stale_positive_cannot_establish_fresh_proof(self) -> None:
        self.page.evaluate("document.body.insertAdjacentHTML('beforeend', '<div id=\"overlay\">Covered</div>');")
        with DOMObservation(self, "#status", ["Busy"], 1) as observation:
            self.page.evaluate("document.getElementById('status').textContent = 'Busy';")
            self.page.wait_for_timeout(100)
            self.assertIsNone(observation.read()["matchedAtMs"])
        self.page.evaluate("overlay.remove()")
        with self.assertRaisesRegex(DriverError, "fresh baseline"):
            DOMObservation(self, "#status", ["Busy"], 1)

    def test_expiry_and_navigation_fail_closed_and_remove_scope(self) -> None:
        with DOMObservation(self, "#status", ["Busy"], 0.05) as observation:
            self.page.wait_for_timeout(100)
            with self.assertRaisesRegex(DriverError, "expired"):
                observation.read()
        with DOMObservation(self, "#status", ["Busy"], 1) as observation:
            self.page.goto("about:blank")
            with self.assertRaisesRegex(DriverError, "document scope"):
                observation.read()

    def test_original_typing_helper_observes_before_input_and_never_sends_after_missing_paint(self) -> None:
        writes = []

        def wait(predicate, label):
            deadline = time.monotonic() + 0.6
            while time.monotonic() < deadline:
                if predicate():
                    return True
                self.page.wait_for_timeout(20)
            raise DriverError(label)

        def write(text):
            writes.append(text)
            if text:
                self.page.evaluate("""
                  document.getElementById('status').textContent = 'Busy';
                  setTimeout(() => document.getElementById('status').textContent = 'Idle', 100);
                """)
                self.page.wait_for_timeout(200)

        result = _exercise_typing(
            write=write, observe=lambda: DOMObservation(self, "#status", ["Busy"], 1),
            wait=wait, text="sample", direction="synthetic",
        )
        self.assertEqual(writes, ["draft-sample", ""])
        self.assertIsNotNone(result["matchedAtMs"])
        writes.clear()
        with self.assertRaisesRegex(DriverError, "visible typing"):
            _exercise_typing(
                write=lambda text: writes.append(text),
                observe=lambda: DOMObservation(self, "#status", ["Busy"], 1),
                wait=wait, text="missing", direction="synthetic",
            )
        self.assertEqual(writes, ["draft-missing"])

    def test_existing_mobile_capability_transports_the_same_document_scope(self) -> None:
        handler = object.__new__(MobileSimulatorAppiumCapabilityHandler)
        handler._sessions = {"receiver": self}
        handler._dom_observations = {}
        handler._require_active = Mock()
        handler._assert_native_recovery_scopes = Mock()
        client = Mock()
        client.invoke.side_effect = lambda _capability, operation, payload, **_kwargs: (
            handler._invoke_session_operation(
                operation, payload, deadline_monotonic=time.monotonic() + 2,
                cancellation=threading.Event(),
            )
        )
        binding = MobileSimulatorRuntimeBinding(client)
        with binding.observe_rendered_state("receiver", "#status", ["Busy"], 1) as observation:
            with self.assertRaisesRegex(DriverError, "already has"):
                binding.observe_rendered_state("receiver", "#status", ["Busy"], 1)
            with self.assertRaisesRegex(DriverError, "does not match"):
                client.invoke(None, "semantic_observation_read",
                    {"clientId": "receiver", "observationId": "foreign"})
            self.page.evaluate("document.getElementById('status').textContent = 'Busy'")
            self.page.wait_for_timeout(60)
            self.assertIsNotNone(observation.read()["matchedAtMs"])
        self.assertEqual(handler._dom_observations, {})
        with self.assertRaisesRegex(DriverError, "closed"):
            observation.read()

    def test_parent_session_stop_releases_scope_even_when_close_fails(self) -> None:
        handler = object.__new__(MobileSimulatorAppiumCapabilityHandler)
        session = Mock()
        session.session_id = "synthetic-session"
        observation = Mock()
        observation.close.side_effect = DriverError("original observation cleanup failure")
        handler._sessions = {"receiver": session}
        handler._dom_observations = {"receiver": observation}
        handler._native_recovery_scopes = {}
        handler._recovery_native_io_aborted = False
        handler._native_recovery_prompt_clients = set()
        handler._known_services = {}
        handler._active_binding_roles = {}
        handler._binding_proofs = {}
        handler._session_order = ["receiver"]
        with self.assertRaisesRegex(DriverError, "original observation cleanup"):
            handler._stop_session("receiver")
        session.stop.assert_called_once()
        self.assertEqual(handler._dom_observations, {})
        self.assertEqual(handler._sessions, {})
