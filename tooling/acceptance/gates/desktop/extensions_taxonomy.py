"""Rev50 Extensions taxonomy observation for the native Desktop Gate.

Attach-only: the caller owns source binding, process, Station identity and
navigation to Settings → Advanced → Extensions. This verifies the real
WebView DOM contract confirmed by prototype revision 50
(user:20261221-rev50-confirm):

* Applets are the `applet` subgroup of the single installed-extensions browser;
* a storefront is the market-capable app inside that group (market badge),
  never a separate ``storefront`` category;
* Dashboard is an ordinary applet row with no special section;
* the legacy duplicate Applets card block is gone.

Source-string/SSR checks are a separate static test; this module only observes
the rendered native surface.
"""
from __future__ import annotations

from typing import Any

EXTENSIONS_TAXONOMY_JS = """
const q = (sel, root=document) => root.querySelector(sel);
const qa = (sel, root=document) => Array.from(root.querySelectorAll(sel));
const browser = q('[data-pt-installed-browser]');
const appletGroup = q('[data-pt-installed-group="applet"]');
const storefrontGroup = q('[data-pt-installed-group="storefront"]');
const legacyAppletCards = qa('[data-pt-applet-card]');
const marketBadge = q('[data-pt-market-badge="peers.storefront"]');
const storeRow = q('[data-pt-installed-plugin="peers.storefront"]');
const dashboardRow = q('[data-pt-installed-plugin="peers.dashboard"]');
const defaultStore = q('[data-pt-default-store="true"]');
const inAppletGroup = el => !!el && !!appletGroup && appletGroup.contains(el);
return {
  browserPresent: !!browser,
  appletGroupPresent: !!appletGroup,
  storefrontGroupCount: qa('[data-pt-installed-group="storefront"]').length,
  legacyAppletCardCount: legacyAppletCards.length,
  marketBadgePresent: !!marketBadge,
  storeRowPresent: !!storeRow,
  storeInAppletGroup: inAppletGroup(storeRow),
  dashboardRowPresent: !!dashboardRow,
  dashboardInAppletGroup: inAppletGroup(dashboardRow),
  defaultStoreControlPresent: !!defaultStore,
  appletRowIds: qa('[data-pt-installed-group="applet"] [data-pt-installed-plugin]')
    .map(el => el.getAttribute('data-pt-installed-plugin')),
};
"""


def verify_extensions_taxonomy(session: Any) -> dict[str, Any]:
    """Assert the rev50 taxonomy in the attached native WebView session."""
    data = session.execute_script(EXTENSIONS_TAXONOMY_JS)
    if not isinstance(data, dict):
        raise RuntimeError("Extensions taxonomy observation returned no object")

    checks = {
        "unified installed browser rendered": data.get("browserPresent") is True,
        "App group rendered": data.get("appletGroupPresent") is True,
        "no separate Storefront group": data.get("storefrontGroupCount") == 0,
        "legacy Applets card block removed": data.get("legacyAppletCardCount") == 0,
        "store carries market badge": data.get("marketBadgePresent") is True,
        "store row exists": data.get("storeRowPresent") is True,
        "store is inside App group": data.get("storeInAppletGroup") is True,
        "dashboard row exists": data.get("dashboardRowPresent") is True,
        "dashboard is inside App group": data.get("dashboardInAppletGroup") is True,
    }
    failures = [name for name, ok in checks.items() if not ok]
    if failures:
        raise RuntimeError(
            f"Extensions taxonomy contract failed: {failures}; observed={data}"
        )
    return {"ok": True, "checks": checks, "observed": data}
