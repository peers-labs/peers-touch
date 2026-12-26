from __future__ import annotations

import json
import unittest
from pathlib import Path

from tooling.acceptance.gates.desktop.extensions_taxonomy import (
    EXTENSIONS_TAXONOMY_JS,
    verify_extensions_taxonomy,
)

ROOT = Path(__file__).resolve().parents[4]


class ExtensionsTaxonomyStaticContractTest(unittest.TestCase):
    def source(self, path: str) -> str:
        return (ROOT / path).read_text(encoding="utf-8")

    def test_storefront_folds_into_applet_group(self) -> None:
        groups = self.source("apps/desktop/src/components/settings/installedGroups.ts")
        self.assertIn("storefront: 'applet'", groups)
        self.assertIn("isMarketRecord", groups)
        self.assertIn("mergeBuiltinApplets", groups)
        # The standalone storefront group key is gone.
        self.assertNotIn("| 'storefront'", groups)

    def test_tab_uses_unified_panel_and_drops_duplicate_applets_block(self) -> None:
        tab = self.source("apps/desktop/src/components/settings/ExtensionsSettingsTab.tsx")
        self.assertIn("ExtensionsInstalledPanel", tab)
        self.assertIn("PluginEntrySection", tab)
        self.assertNotIn("AppletsSettingsSection", tab)

    def test_duplicate_applets_section_component_is_removed(self) -> None:
        self.assertFalse(
            (ROOT / "apps/desktop/src/components/settings/AppletsSettingsSection.tsx").exists()
        )

    def test_default_store_chooser_lives_in_entry_section(self) -> None:
        entry = self.source("apps/desktop/src/components/settings/PluginEntrySection.tsx")
        self.assertIn("data-pt-default-store", entry)
        store = self.source("apps/desktop/src/store/pluginEntry.ts")
        self.assertIn("defaultStorefrontId", store)

    def test_rows_render_market_and_builtin_badges(self) -> None:
        panel = self.source("apps/desktop/src/components/settings/ExtensionsInstalledPanel.tsx")
        self.assertIn("data-pt-market-badge", panel)
        self.assertIn("data-pt-builtin-badge", panel)
        # Built-in rows keep Open but must not expose lifecycle controls.
        self.assertIn("!record.builtin", panel)

    def test_locale_keys_exist_in_en_and_zh(self) -> None:
        for locale in ("en", "zh-CN"):
            data = json.loads(
                (ROOT / f"packages/locales/{locale}/settings.json").read_text(encoding="utf-8")
            )
            for key in (
                "settings.extensions.marketBadge",
                "settings.extensions.builtinBadge",
                "settings.extensions.defaultStoreTitle",
            ):
                self.assertTrue(data.get(key, "").strip(), f"{locale} missing {key}")

    def test_prototype_rev50_expresses_subset_model(self) -> None:
        proto = self.source(
            "packages/prototypes/shared/ui-system/settings/sections/ExtensionsSettingsSection.tsx"
        )
        self.assertIn("data-extension-market", proto)
        # The separate installed-store section attribute is no longer rendered.
        self.assertNotIn('data-extension-storefront="peers.storefront"', proto)

    def test_native_gate_js_is_self_contained(self) -> None:
        self.assertIn('data-pt-installed-group="applet"', EXTENSIONS_TAXONOMY_JS)
        self.assertIn("storefrontGroupCount", EXTENSIONS_TAXONOMY_JS)

    def test_native_gate_passes_on_contract_dom(self) -> None:
        class FakeSession:
            def execute_script(self, script: str):  # noqa: D401
                assert script == EXTENSIONS_TAXONOMY_JS
                return {
                    "browserPresent": True,
                    "appletGroupPresent": True,
                    "storefrontGroupCount": 0,
                    "legacyAppletCardCount": 0,
                    "marketBadgePresent": True,
                    "storeRowPresent": True,
                    "storeInAppletGroup": True,
                    "dashboardRowPresent": True,
                    "dashboardInAppletGroup": True,
                    "defaultStoreControlPresent": True,
                    "appletRowIds": ["peers.storefront", "peers.dashboard"],
                }

        result = verify_extensions_taxonomy(FakeSession())
        self.assertTrue(result["ok"])


if __name__ == "__main__":
    unittest.main()
