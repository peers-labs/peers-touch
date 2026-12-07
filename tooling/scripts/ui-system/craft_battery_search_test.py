"""Real CSS and pointer-policy regressions; not a React or native Journey."""
from pathlib import Path
import re
import subprocess
import unittest

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]


class SearchPointerCraftTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tokens = (ROOT / "packages/ui/tokens/src/index.ts").read_text()
        control = re.search(r"control:\s*\{([^}]+)\}", tokens)
        if not control:
            raise AssertionError("Public control geometry was not found")
        cls.controls = dict(
            (name, int(value)) for name, value in re.findall(r"(\w+):\s*(\d+)", control.group(1))
        )
        cls.source = subprocess.check_output([
            "node", "--input-type=module", "-e",
            "import {craftBatterySource} from './tooling/scripts/ui-system/craft-battery.mjs';"
            "process.stdout.write(craftBatterySource('#fixture'));",
        ], cwd=ROOT, text=True)
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def render(self, coarse):
        context = self.browser.new_context(
            viewport={"width": 620, "height": 420}, has_touch=coarse, is_mobile=coarse,
        )
        self.addCleanup(context.close)
        page = context.new_page()
        # Public TextField's frame/input structure; values come from its token owner.
        page.set_content(f"""
            <main id="fixture" class="pt-ui" style="width:280px;
              --pt-control-normal:{self.controls['normal']}px;
              --pt-control-comfortable:{self.controls['comfortable']}px">
              <div class="pt-field-frame" data-appearance="search" data-density="normal">
                <input class="pt-input" data-density="normal" aria-label="Search tasks">
              </div>
            </main>
        """)
        page.add_style_tag(path=str(ROOT / "packages/ui/web/src/styles.css"))
        self.assertEqual(page.evaluate("matchMedia('(pointer: coarse)').matches"), coarse)
        return page

    def test_normal_search_on_fine_pointer(self):
        page = self.render(False)
        self.assertAlmostEqual(page.locator(".pt-field-frame").bounding_box()["height"],
                               self.controls["normal"], delta=0.01)
        self.assertTrue(page.evaluate(self.source)["pass"])

    def test_normal_search_on_coarse_pointer(self):
        page = self.render(True)
        self.assertAlmostEqual(page.locator(".pt-field-frame").bounding_box()["height"],
                               self.controls["comfortable"], delta=0.01)
        self.assertTrue(page.evaluate(self.source)["pass"])

    def test_wrong_height_remains_rejected_for_both_pointers(self):
        for coarse in (False, True):
            with self.subTest(coarse=coarse):
                page = self.render(coarse)
                page.locator(".pt-field-frame").evaluate(
                    "(el, height) => { el.style.height = height; el.style.minHeight = height; }",
                    f"{self.controls['comfortable'] + 8}px",
                )
                result = page.evaluate(self.source)
                self.assertFalse(result["pass"])
                self.assertIn("search-normal-control-height",
                              [row["rule"] for row in result["offenders"]])


if __name__ == "__main__":
    unittest.main(verbosity=2)
