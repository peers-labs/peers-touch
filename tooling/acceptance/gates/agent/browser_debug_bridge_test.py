"""Source regression of the actual page bridge; this is not native proof."""
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[4]
BRIDGE = ROOT / "apps/desktop/src-tauri/src/application/embedded_browser/page_bridge.js"


class PageBridgeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(channel="chrome", headless=True,
            ignore_default_args=["--disable-back-forward-cache"])

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.page = self.browser.new_page()
        self.page.add_init_script("(() => { const __ptDocumentStart = true; " + BRIDGE.read_text() + " })()")
        self.page.route("https://bridge.test/page", lambda route: route.fulfill(body=
            '<button id="button"><span>original</span></button><input id="input"><div class="duplicate"></div><div class="duplicate"></div>',
            content_type="text/html"))
        self.page.goto("https://bridge.test/page")

    def tearDown(self):
        self.page.close()

    def command(self, **args):
        return self.page.evaluate("args => window.__ptBrowserDebug.command(args)", args)

    def test_text_rollback_preserves_original_nodes_and_listeners(self):
        self.page.evaluate("document.querySelector('#button span').addEventListener('click', () => window.clicked = true)")
        edit = self.command(command="mutate", operation="text", selector="#button", value="repaired")
        self.assertEqual(self.page.locator("#button").inner_text(), "repaired")
        self.command(command="rollback", mutation_id=edit["mutation_id"])
        self.page.locator("#button span").click()
        self.assertTrue(self.page.evaluate("window.clicked"))
        self.assertEqual(self.page.locator("#button").inner_text(), "original")

    def test_ambiguous_selector_and_missing_value_refuse_before_edit(self):
        for args in [
            {"operation": "text", "selector": ".duplicate", "value": "changed"},
            {"operation": "text", "selector": "#button"},
        ]:
            with self.assertRaises(Exception):
                self.command(command="mutate", **args)
        self.assertEqual(self.page.locator("#button").inner_text(), "original")
        self.assertEqual(self.page.evaluate("window.__ptBrowserDebug.mutations.length"), 0)

    def test_reverse_order_rollback_and_navigation_expiration(self):
        first = self.command(command="mutate", operation="style", selector="#button", name="color", value="red")
        second = self.command(command="mutate", operation="attribute", selector="#button", name="title", value="fixed")
        with self.assertRaises(Exception):
            self.command(command="rollback", mutation_id=first["mutation_id"])
        self.command(command="rollback", mutation_id=second["mutation_id"])
        self.command(command="rollback", mutation_id=first["mutation_id"])
        self.assertIsNone(self.page.locator("#button").get_attribute("title"))
        self.assertEqual(self.page.locator("#button").evaluate("el => el.style.color"), "")
        self.page.goto("about:blank")
        self.page.evaluate(BRIDGE.read_text())
        with self.assertRaises(Exception):
            self.command(command="rollback", mutation_id=first["mutation_id"])

    def test_shorthand_rollback_preserves_exact_inline_style_and_absence(self):
        for original in ["margin-left: 5px !important; color: blue", "", None]:
            self.page.locator("#button").evaluate(
                "(el, value) => value === null ? el.removeAttribute('style') : el.setAttribute('style', value)", original)
            edit = self.command(command="mutate", operation="style", selector="#button", name="margin", value="10px")
            self.command(command="rollback", mutation_id=edit["mutation_id"])
            self.assertEqual(self.page.locator("#button").get_attribute("style"), original)

    def test_console_network_and_async_result_use_actual_page(self):
        self.page.route("https://bridge.test/data", lambda route: route.fulfill(status=201, body="ok", headers={"Access-Control-Allow-Origin": "*"}))
        self.page.evaluate("console.error('fixture error')")
        result = self.page.evaluate("async () => { const response = await fetch('https://bridge.test/data'); return await response.text(); }")
        self.assertEqual(result, "ok")
        self.assertIn("fixture error", self.command(command="console")["messages"][-1]["text"])
        request = self.command(command="network")["requests"][-1]
        self.assertEqual((request["url"], request["status"]), ("https://bridge.test/data", 201))

    def test_picker_blocks_navigation_and_reports_actual_element(self):
        self.page.evaluate("document.querySelector('#input').addEventListener('click', () => window.clicked = true)")
        self.command(command="pick", action="start")
        self.page.locator("#input").click()
        self.page.wait_for_function("!window.__ptBrowserDebug.picker")
        picked = self.command(command="pick", action="result")
        self.assertFalse(picked["active"])
        self.assertEqual(picked["picked"]["id"], "input")
        self.assertIsNone(self.page.evaluate("window.clicked ?? null"))

    def test_picker_intercepts_earlier_window_and_document_capture_handlers(self):
        self.page.evaluate("""() => {
          window.effects = [];
          for (const owner of [window, document]) {
            for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
              owner.addEventListener(type, () => window.effects.push(type), true);
            }
          }
        }""")
        self.command(command="pick", action="start")
        self.page.locator("#input").click()
        self.assertEqual(self.page.evaluate("window.effects"), [])
        self.assertEqual(self.command(command="pick", action="result")["picked"]["id"], "input")
        self.page.locator("#input").click()
        self.assertTrue(self.page.evaluate("window.effects.length > 0"))

    def test_picker_holds_double_click_activation_until_result_is_read(self):
        self.page.evaluate("""() => {
          window.effects = [];
          for (const type of ['mousedown', 'click', 'dblclick']) {
            window.addEventListener(type, () => window.effects.push(type), true);
          }
        }""")
        self.command(command="pick", action="start")
        self.page.locator("#input").dblclick(delay=100)
        self.assertEqual(self.page.evaluate("window.effects"), [])
        picked = self.command(command="pick", action="result")
        self.assertEqual(picked["picked"]["id"], "input")
        self.page.locator("#input").click()
        self.assertTrue(self.page.evaluate("window.effects.length > 0"))

    def test_document_departure_expires_undo_and_picker_without_replaying_edits(self):
        edit = self.command(command="mutate", operation="text", selector="#button", value="changed")
        self.command(command="pick", action="start")
        self.page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true}))")
        self.page.evaluate("window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))")
        with self.assertRaisesRegex(Exception, "BROWSER_MUTATION_STALE"):
            self.command(command="rollback", mutation_id=edit["mutation_id"])
        self.assertFalse(self.command(command="pick", action="result")["active"])
        self.assertEqual(self.page.locator("#button").inner_text(), "changed")

    def test_picker_refuses_existing_frames_and_blocks_later_child_activation(self):
        self.page.route("https://child.test/frame", lambda route: route.fulfill(body=
            "<button id='post' onclick='window.sideEffect=true'>Submit</button>", content_type="text/html"))
        self.page.evaluate("document.body.insertAdjacentHTML('beforeend', '<iframe src=\"https://child.test/frame\"></iframe>')")
        with self.assertRaisesRegex(Exception, "BROWSER_UNSUPPORTED_ON_BACKEND"):
            self.command(command="pick", action="start")
        self.page.locator("iframe").evaluate("el => el.remove()")
        self.command(command="pick", action="start")
        self.page.evaluate("document.body.insertAdjacentHTML('beforeend', '<iframe src=\"https://child.test/frame\"></iframe>')")
        frame = self.page.frame_locator("iframe")
        frame.locator("#post").click()
        child = next(frame for frame in self.page.frames if frame.url == "https://child.test/frame")
        self.assertIsNone(child.evaluate("window.sideEffect ?? null"))
        self.page.wait_for_function("window.__ptBrowserDebug.frameError")
        result = self.command(command="pick", action="result")
        self.assertIn("BROWSER_PICK_FRAME_UNSUPPORTED", result["error"])
        child.wait_for_function("window.__ptBrowserDebug && true")
        frame.locator("#post").click()
        self.assertTrue(child.evaluate("window.sideEffect"))

    def test_idle_child_inline_click_reaches_the_actual_form_receiver(self):
        received = []

        class Receiver(BaseHTTPRequestHandler):
            def do_GET(self):
                content = b"""<form method="post" action="/submitted">
                  <input name="value" value="inline-startup">
                  <button id="submit">Submit</button></form>
                  <script>document.querySelector('#submit').click()</script>"""
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

            def do_POST(self):
                received.append(self.rfile.read(int(self.headers["Content-Length"])))
                content = b"<p id='received'>submitted</p>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

            def log_message(self, *_args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                self.page.evaluate("""url => {
                  const frame = document.createElement('iframe');
                  frame.src = url; document.body.append(frame);
                }""", f"http://127.0.0.1:{server.server_port}/form")
                self.page.frame_locator("iframe").locator("#received").wait_for()
                self.assertEqual(received, [b"value=inline-startup"])
                self.assertFalse(self.page.evaluate("window.__ptBrowserDebug.picker"))
            finally:
                server.shutdown()
                worker.join(timeout=5)

    def test_cached_history_does_not_restore_expired_actions(self):
        class Page(BaseHTTPRequestHandler):
            def do_GET(self):
                content = b"<button id='button'>original</button>" if self.path == "/a" else b"<p>next document</p>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)

            def log_message(self, *_args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            page = self.browser.new_page()
            try:
                page.add_init_script("(() => { const __ptDocumentStart = true; " + BRIDGE.read_text() + " })()")
                page.add_init_script("window.addEventListener('pageshow', e => window.cacheRestored = e.persisted)")
                page.goto(f"http://127.0.0.1:{server.server_port}/a")
                edit = page.evaluate("window.__ptBrowserDebug.command({command:'mutate', operation:'text', selector:'#button', value:'changed'})")
                page.evaluate("window.__ptBrowserDebug.command({command:'pick', action:'start'})")
                page.goto(f"http://127.0.0.1:{server.server_port}/b")
                page.go_back(wait_until="commit")
                page.wait_for_function("window.cacheRestored === true")
                self.assertEqual(page.locator("#button").inner_text(), "changed")
                self.assertFalse(page.evaluate("window.__ptBrowserDebug.picker"))
                with self.assertRaisesRegex(Exception, "BROWSER_MUTATION_STALE"):
                    page.evaluate("id => window.__ptBrowserDebug.command({command:'rollback', mutation_id:id})", edit["mutation_id"])
            finally:
                page.close()
                server.shutdown()
                worker.join(timeout=5)

    def test_lazy_cdp_picker_refuses_even_when_document_is_loading(self):
        page = self.browser.new_page()
        try:
            page.add_init_script(BRIDGE.read_text())  # no document-start owner declaration
            page.goto("about:blank")
            with self.assertRaisesRegex(Exception, "BROWSER_UNSUPPORTED_ON_BACKEND"):
                page.evaluate("window.__ptBrowserDebug.command({command:'pick', action:'start'})")
        finally:
            page.close()


if __name__ == "__main__":
    unittest.main()
