"""Native Settings observations shared by development and the navigation Gate.

This is attach-only: the caller owns source binding, process, Station, identity
and cleanup. Geometry is executable; visual quality remains a separate review.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import time
from pathlib import Path
from typing import Any

from selenium.webdriver.support.ui import WebDriverWait

SETTINGS_CATALOG = {
    "general": ("account", "security", "general"),
    "ai": ("models", "discover", "knowledge", "memory", "skills", "mcp", "voice", "cron", "agent-growth"),
    "channels": ("channels", "bots"),
    "advanced": ("network", "storage", "oss", "logs", "tools", "command-menu", "applets", "help"),
}

PROFILE_COVER_MEASURE = """
const el = document.querySelector('.ptc-profile-cover');
if (!el) return null;
const rect = e => { const r=e.getBoundingClientRect();
  return {x:r.x,y:r.y,width:r.width,height:r.height}; };
const frame = el.querySelector('.ptc-profile-cover-frame');
const media = frame?.querySelector('[data-empty-profile-cover]') || frame?.querySelector('img:last-of-type');
if (!frame || !media) return null;
const outer=rect(el), inner=rect(frame);
return {outer,inner,media:rect(media),radius:getComputedStyle(frame).borderRadius,
  gaps:[inner.x-outer.x,inner.y-outer.y,outer.width-inner.width-(inner.x-outer.x),
    outer.height-inner.height-(inner.y-outer.y)],
  uploading:el.dataset.uploading==='true',empty:!!frame.querySelector('[data-empty-profile-cover]'),
  horizontalOverflow:document.querySelector('.sc-settings__scroll')?.scrollWidth >
    document.querySelector('.sc-settings__scroll')?.clientWidth+1};
"""


def observe_profile_cover(session: Any) -> dict[str, Any]:
    """Measure only the current Account cover; the caller owns file actions."""
    data = session.execute_script(PROFILE_COVER_MEASURE)
    if not isinstance(data, dict):
        raise RuntimeError("Account cover frame is not rendered")
    if data["horizontalOverflow"] or any(abs(value - 12) > 1 for value in data["gaps"]):
        raise RuntimeError(f"Account cover has unequal insets: {data}")
    if any(abs(data["inner"][key] - data["media"][key]) > 1 for key in ("x", "y", "width", "height")):
        raise RuntimeError(f"Account cover image does not align with its frame: {data}")
    if data["radius"] == "0px":
        raise RuntimeError("Account cover lost its shared corner radius")
    return data


SETTINGS_BOTTOM_MEASURE = """
const scroll=document.querySelector('.ptc-settings-scroll');
const host=scroll?.querySelector(`[data-pt-section-host="${arguments[0]}"]`);
if (!scroll || !host || !host.getClientRects().length) return null;
scroll.scrollTop=scroll.scrollHeight;
const rect=scroll.getBoundingClientRect();
const style=getComputedStyle(scroll);
const column=host.querySelector('.sc-settings-column');
const available=scroll.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
const blocks=[...host.children].filter(el=>el.getClientRects().length);
if (!blocks.length) return null;
const bottom=Math.max(...blocks.map(el=>el.getBoundingClientRect().bottom));
return {section:arguments[0],viewport:rect.toJSON(),
  bottomGap:rect.top+scroll.clientHeight-bottom,
  paddingBottom:parseFloat(style.paddingBottom),
  columnWidth:column?.getBoundingClientRect().width,
  expectedColumnWidth:column && Math.min(available,parseFloat(getComputedStyle(column).maxWidth)),
  scrollTop:scroll.scrollTop,scrollHeight:scroll.scrollHeight,clientHeight:scroll.clientHeight,
  atEnd:Math.abs(scroll.scrollHeight-scroll.clientHeight-scroll.scrollTop)<=1,
  horizontalOverflow:scroll.scrollWidth>scroll.clientWidth+1,
  documentVisible:!document.hidden,windowFocused:document.hasFocus()};
"""


def observe_settings_bottom(session: Any, section: str) -> dict[str, Any]:
    """Measure the real content end without replaying unrelated Settings actions."""
    _settle(session, section)
    data = session.execute_script(SETTINGS_BOTTOM_MEASURE, section)
    if not isinstance(data, dict):
        raise RuntimeError(f"Settings section is not rendered: {section}")
    if (not data["atEnd"] or data["horizontalOverflow"]
            or data["paddingBottom"] != 48 or data["bottomGap"] < 47):
        raise RuntimeError(f"Settings bottom inset is lost: {data}")
    if data["scrollTop"] > 0 and abs(data["bottomGap"] - 48) > 1:
        raise RuntimeError(f"Scrollable Settings page has an unequal bottom gap: {data}")
    if (data.get("columnWidth") is not None and data.get("expectedColumnWidth") is not None
            and abs(data["columnWidth"] - data["expectedColumnWidth"]) > 1):
        raise RuntimeError(f"Settings content lost its width tier: {data}")
    return data


OVERLAY_CASES = (
    ("general", "general", "security-set-pin"),
    ("ai", "discover", "marketplace-add-source"),
    ("ai", "skills", "skills-create-open"),
    ("ai", "skills", "skills-from-url"),
    ("ai", "skills", "skills-upload-zip"),
    ("ai", "mcp", "mcp-add-open"),
    ("ai", "mcp", "mcp-import-open"),
    ("ai", "cron", "cron-new"),
    ("channels", "channels", "channel-create"),
    ("channels", "bots", "bots-create-open"),
)

MEASURE = r"""
const section = arguments[0];
const root = document.querySelector('.sc-settings');
const scroll = root.querySelector('.sc-settings__scroll');
const host = scroll.querySelector(`[data-pt-section-host="${section}"]`);
const column = host?.querySelector('.sc-settings-column');
const rect = el => el.getBoundingClientRect().toJSON();
const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
const cards = [...(host?.querySelectorAll('.sc-settings-card,.pt-card') || [])]
  .filter(visible).map(el => {
    const s = getComputedStyle(el);
    return {class: el.className, rect: rect(el), background: s.backgroundColor,
      border: s.borderTopWidth, radius: s.borderTopLeftRadius, shadow: s.boxShadow,
      plain: el.dataset.appearance === 'plain'};
  });
const ss = getComputedStyle(scroll);
const cr = column && rect(column);
const sr = rect(scroll);
const offenders = [];
if (!column) offenders.push('missing-shared-column');
if (scroll.scrollWidth > scroll.clientWidth + 1) offenders.push('horizontal-scroll');
if (cr && (cr.left < sr.left + 12 || cr.right > sr.right - 12)) offenders.push('column-edge-inset');
if (cr && cr.width > parseFloat(getComputedStyle(column).maxWidth) + 1) offenders.push('column-tier');
for (const el of host?.querySelectorAll('.sc-settings-card .sc-agent-card') || []) {
  const s = getComputedStyle(el);
  if (parseFloat(s.borderLeftWidth) || s.backgroundColor !== 'rgba(0, 0, 0, 0)') offenders.push('nested-agent-frame');
}
for (const el of host?.querySelectorAll('.pt-card .pt-card') || []) {
  const s = getComputedStyle(el);
  if (visible(el) && (parseFloat(s.borderLeftWidth) || s.boxShadow !== 'none')) offenders.push('nested-card-frame');
}
const controls = [...(host?.querySelectorAll('button,input,textarea,[role="combobox"]') || [])].filter(visible);
for (const el of controls) {
  const r = rect(el);
  const table = el.closest('.pt-table-container');
  if (table && table.scrollWidth > table.clientWidth + 1) continue;
  if (r.width && (r.left < sr.left - 1 || r.right > sr.right + 1)) offenders.push('control-horizontal-overflow');
}
const tables = [...(host?.querySelectorAll('.pt-table-container') || [])].map(el => ({
  width: el.clientWidth, scrollWidth: el.scrollWidth,
  columns: [...el.querySelectorAll('th')].map(th => ({
    label: th.innerText, width: rect(th).width, minimum: parseFloat(th.style.minWidth) || 0,
  })),
}));
for (const el of host?.querySelectorAll('.pt-table-empty') || []) {
  const r = rect(el);
  if (r.left < sr.left - 1 || r.right > sr.right + 1) offenders.push('empty-table-message-clipped');
}
for (const table of tables) for (const th of table.columns) {
  if (th.width + 1 < th.minimum) offenders.push('table-column-compressed');
}
return {section, viewport:{width:innerWidth,height:innerHeight}, scroll:sr, column:cr,
  documentVisible:!document.hidden,windowFocused:document.hasFocus(),
  padding:{left:ss.paddingLeft,right:ss.paddingRight,top:ss.paddingTop,bottom:ss.paddingBottom},
  scrollHeight:scroll.scrollHeight,clientHeight:scroll.clientHeight,cards,tables,
  text:host?.innerText?.slice(0,6000) || '',offenders:[...new Set(offenders)]};
"""


def _click(session: Any, selector: str) -> None:
    found = session.execute_script("""
      const el = document.querySelector(arguments[0]);
      if (!el || !el.getClientRects().length) return false;
      el.click(); return true;
    """, selector)
    if not found:
        raise RuntimeError(f"Settings action unavailable: {selector}")


def _settle(session: Any, section: str) -> None:
    last_text, stable_since = "", time.monotonic()

    def ready(_: Any) -> bool:
        nonlocal last_text, stable_since
        state = session.execute_script("""
      const el = document.querySelector(`[data-pt-section-host="${arguments[0]}"]`);
      const busy = el?.querySelector('[aria-busy="true"],.pt-spin,.pt-skeleton');
      return {text:el?.getClientRects().length ? el.innerText.trim() : '',busy:!!busy};
        """, section)
        if not state["text"] or state["busy"] or state["text"] != last_text:
            last_text, stable_since = state["text"], time.monotonic()
            return False
        return time.monotonic() - stable_since >= 0.6

    WebDriverWait(session.driver, 15, poll_frequency=0.2).until(ready)
    # Native WebDriver snapshots do not require a foreground rAF. Await stable
    # content and force current layout; preserve visibility in every observation.
    session.execute_script("document.querySelector('.sc-settings').getBoundingClientRect()")

def observe_lark_login(session: Any) -> dict[str, Any] | None:
    """Check the combined account/app panel while login is pending."""
    data = session.execute_script("""
      const d=document.querySelector('.ptc-lark-binding-dialog--account');
      if (!d) return null;
      const rect=e=>e.getBoundingClientRect().toJSON();
      const body=d.querySelector('.pt-dialog-body'),account=d.querySelector('.ptc-lark-binding-account'),
        fields=d.querySelector('.ptc-lark-binding-fields'),band=d.querySelector('.ptc-lark-binding-tab-band'),
        surface=d.querySelector('[data-ui-surface="lark-binding"]');
      if (!body || !account || !fields || !band || !surface) return {offenders:['missing-combined-form']};
      const r=rect(d),a=rect(account),b=rect(body),f=rect(fields),offenders=[];
      if (Math.abs(r.height-Math.min(480,innerHeight-32))>1) offenders.push('changing-panel-height');
      if (!band.contains(account) || a.bottom>b.top+1 || f.top-b.top>17)
        offenders.push('account-and-fields-order');
      const locked=['form','wait_scan','phone_confirm','account_loading'].includes(surface.dataset.phase);
      const controls=[...fields.querySelectorAll('input,button,select')];
      if (locked && controls.some(e=>!e.disabled && e.getAttribute('aria-disabled')!=='true'))
        offenders.push('enabled-fields-before-login');
      for (const id of ['segment.managed','segment.existing','lark-binding.direct','lark-binding.continue']) {
        const e=d.querySelector(`[data-action-id="${id}"]`);
        if (locked && (!e || (!e.disabled && e.getAttribute('aria-disabled')!=='true')))
          offenders.push(`enabled-operation-before-login:${id}`);
      }
      const companion=d.querySelector('.pt-dialog-companion'),q=companion?rect(companion):null;
      if (q && (Math.abs(q.top-r.top)>1 || Math.abs(q.bottom-r.bottom)>1))
        offenders.push('qr-companion-vertical-drift');
      return {rect:r,account:a,body:b,fields:f,companion:q,phase:surface.dataset.phase,locked,offenders};
    """)
    if data is not None and data["offenders"]:
        raise RuntimeError(f"Lark login layout regressed: {data}")
    return data


def _observe_overlays(
    session: Any, output: Path, width: int, rows: list[dict[str, Any]],
    sections: tuple[str, ...] | None = None,
) -> None:
    for group, section, action in OVERLAY_CASES:
        if sections is not None and section not in sections:
            continue
        _click(session, f'[data-settings-group="{group}"]')
        _click(session, f'[data-settings-section="{section}"]')
        _settle(session, section)
        _click(session, f'[data-action-id="{action}"]')
        WebDriverWait(session.driver, 5).until(lambda _: session.execute_script(
            "return !!document.querySelector('[role=\"dialog\"][aria-modal=\"true\"]')"))
        previous_rect, stable_since = None, time.monotonic()

        def dialog_ready(_: Any) -> bool:
            nonlocal previous_rect, stable_since
            rect = session.execute_script("""
              const el=document.querySelector('[role="dialog"][aria-modal="true"]');
              return el?.getBoundingClientRect().toJSON();
            """)
            if not rect or rect != previous_rect:
                previous_rect, stable_since = rect, time.monotonic()
                return False
            return time.monotonic() - stable_since >= 0.6

        WebDriverWait(session.driver, 5, poll_frequency=0.2).until(dialog_ready)
        try:
            row = session.execute_script("""
              const el=document.querySelector('[role="dialog"][aria-modal="true"]');
              const r=el.getBoundingClientRect();
              const offenders=[];
              if(r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1)
                offenders.push('overlay-outside-window');
              const body=el.querySelector('.pt-dialog-body');
              if(body && body.scrollWidth > body.clientWidth+1) offenders.push('overlay-horizontal-scroll');
              return {rect:r.toJSON(),text:el.innerText,offenders,documentVisible:!document.hidden,
                windowFocused:document.hasFocus(),viewport:{width:innerWidth,height:innerHeight}};
            """)
            row.update({"group": group, "section": section, "action": action})
            if section == "channels":
                row["larkLogin"] = observe_lark_login(session)
            shot = output / f"{width}-{section}-{action}-dialog.png"
            session.save_screenshot(shot)
            row["screenshots"] = [str(shot)]
            rows.append(row)
            (output / "partial-overlays.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2))
        finally:
            _click(session, '[role="dialog"] [data-action-id="dialog.close"],[role="dialog"] [data-action-id="drawer.close"]')
            WebDriverWait(session.driver, 5).until(lambda _: session.execute_script(
                "return !document.querySelector('[role=\"dialog\"][aria-modal=\"true\"]')"))


def observe_settings(
    session: Any, output: Path, widths: tuple[int, ...] = (1200, 900),
    *, sections: tuple[str, ...] | None = None,
) -> dict[str, Any]:
    catalog = {section for group in SETTINGS_CATALOG.values() for section in group}
    if sections is not None and (not sections or len(set(sections)) != len(sections)
                                 or not set(sections) <= catalog):
        raise ValueError(f"Select unique Settings sections from {sorted(catalog)}")
    output.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    rows: list[dict[str, Any]] = []
    overlays: list[dict[str, Any]] = []
    original = session.driver.get_window_rect()
    # Embedded native rects may use device pixels; compare with the renderer
    # rather than silently calling a 600 CSS-pixel window "1200px".
    initial_width = session.execute_script("return innerWidth")
    rect_scale = original["width"] / initial_width
    _click(session, '[data-action-id="primary-nav.settings"]')
    try:
        for width in widths:
            session.driver.set_window_rect(width=round(width * rect_scale), height=round(800 * rect_scale))
            for group, expected in SETTINGS_CATALOG.items():
                if sections is not None and not set(sections).intersection(expected):
                    continue
                _click(session, f'[data-settings-group="{group}"]')
                WebDriverWait(session.driver, 5).until(lambda _: session.execute_script("""
                  return document.querySelector('[data-settings-group="' + arguments[0] + '"]')
                    ?.getAttribute('aria-pressed') === 'true';
                """, group))
                actual = session.execute_script("""
                  return [...document.querySelectorAll('.sc-settings__sidebar [data-settings-section]')]
                    .map(el => el.dataset.settingsSection);
                """)
                if actual != list(expected):
                    raise RuntimeError(f"Settings catalog drift: {group}: {actual} != {expected}")
                for section in actual:
                    if sections is not None and section not in sections:
                        continue
                    _click(session, f'[data-settings-section="{section}"]')
                    _settle(session, section)
                    session.execute_script("document.querySelector('.sc-settings__scroll').scrollTop = 0")
                    row = session.execute_script(MEASURE, section)
                    row["group"] = group
                    name = f"{width}-{group}-{section}"
                    top = output / f"{name}-top.png"
                    session.save_screenshot(top)
                    row["screenshots"] = [str(top)]
                    if section == "network":
                        row["network"] = observe_network(session)
                    if row["scrollHeight"] > row["clientHeight"] + 1:
                        session.execute_script("""
                          const el=document.querySelector('.sc-settings__scroll');el.scrollTop=el.scrollHeight;
                        """)
                        bottom = output / f"{name}-bottom.png"
                        session.save_screenshot(bottom)
                        row["screenshots"].append(str(bottom))
                    rows.append(row)
                    (output / "partial-observations.json").write_text(
                        json.dumps(rows, ensure_ascii=False, indent=2)
                    )
            _observe_overlays(session, output, width, overlays, sections)
        result = {
            "evidenceClass": "UX_REVIEW",
            "geometryStatus": "VIOLATED" if any(row["offenders"] for row in (*rows, *overlays)) else "OBSERVED",
            "visualVerdict": "UNPROVEN",
            "sections": len(sections) if sections is not None else sum(map(len, SETTINGS_CATALOG.values())),
            "selectedSections": list(sections) if sections is not None else None,
            "viewports": list(widths),
            "durationSeconds": round(time.monotonic() - started, 3),
            "observations": rows,
            "overlays": overlays,
        }
        (output / "observations.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
        return result
    except Exception as error:
        failure = {"evidenceClass": "UX_REVIEW", "geometryStatus": "INCOMPLETE",
                   "visualVerdict": "UNPROVEN", "error": str(error),
                   "observations": rows, "overlays": overlays}
        (output / "observations.json").write_text(json.dumps(failure, ensure_ascii=False, indent=2))
        session.save_screenshot(output / "failure.png")
        raise
    finally:
        session.driver.set_window_rect(width=original["width"], height=original["height"])


def observe_network(session: Any) -> dict[str, Any]:
    """Read real projection outcomes and exercise only disclosure controls."""
    root = '.ptc-network'
    WebDriverWait(session.driver, 20).until(lambda _: session.execute_script("""
      const root = document.querySelector('.ptc-network');
      return root && !root.querySelector('[data-network-read="loading"]');
    """))
    before = session.execute_script("""
      const root = document.querySelector('.ptc-network');
      const font = e => {const s=getComputedStyle(e);return [s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight]};
      const center = e => {const r=e.getBoundingClientRect();return r.y+r.height/2};
      return {groups: [...root.querySelectorAll('[data-network-group]')].map(e=>e.dataset.networkGroup),
        forbidden: root.querySelectorAll('input,select,textarea,[role="switch"]').length,
        errors: root.querySelectorAll('[data-network-read="error"]').length,
        bodyFont: font(root.querySelector('.pt-list-row-label')),
        routeType: root.querySelector('[data-network-route]')?.dataset.networkRoute || null,
        federationRows: [...root.querySelectorAll('.ptc-network__identity')].map(identity=>{
          const trigger=identity.closest('button'), name=identity.querySelector('.ptc-network__identity-text');
          return {font:font(name), centers:[center(trigger.querySelector('.pt-collapsible-indicator')),
            center(name),center(identity.querySelector('.pt-tag'))]};
        }),
        technicalVisible: [...root.querySelectorAll('code')].some(e=>e.getBoundingClientRect().height>0)};
    """)
    if before["groups"] != ["station", "connection", "federations"] or before["forbidden"]:
        raise RuntimeError(f"Network readonly anatomy drift: {before}")
    if before["errors"]:
        raise RuntimeError("Network could not read the real Station/context projection")
    if before["technicalVisible"]:
        raise RuntimeError("Network technical identifiers are not initially collapsed")
    for row in before["federationRows"]:
        if row["font"] != before["bodyFont"] or max(row["centers"]) - min(row["centers"]) > 1:
            raise RuntimeError(f"Network federation typography or row center drift: {row}")
    triggers = session.driver.find_elements("css selector", root + ' button[aria-expanded="false"]')
    for trigger in triggers:
        trigger.click()
    details = session.execute_script("""
      const root = document.querySelector('.ptc-network');
      return {identifiers:[...root.querySelectorAll('code')].map(e=>e.textContent),
        text:root.textContent, expanded:root.querySelectorAll('button[aria-expanded="true"]').length};
    """)
    if triggers and (details["expanded"] != len(triggers) or not details["identifiers"]):
        raise RuntimeError("Network disclosure did not reveal the technical identifiers")
    # Leave the pane in its original collapsed state for subsequent width tiers.
    for trigger in triggers:
        trigger.click()
    return {"status": "OBSERVED", "readonly": True, "groups": before["groups"],
            "disclosures": len(triggers), "identifiers": details["identifiers"],
            "renderedText": details["text"], "routeType": before["routeType"],
            "federationRows": before["federationRows"]}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--session-id", required=True)
    parser.add_argument("--port", type=int, default=4445)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--section", action="append", choices=sorted(
        section for group in SETTINGS_CATALOG.values() for section in group))
    args = parser.parse_args()
    from tooling.acceptance.drivers.tauri import TauriDriver
    session = TauriDriver(port=args.port)
    session.borrow_session(args.session_id)
    root = Path(__file__).resolve().parents[4]
    loaded_css = {}
    for path in ("apps/desktop/src/ui/northstar.css", "packages/ui/web/src/styles.css"):
        stylesheet = session.execute_script("""
          return [...document.querySelectorAll('style[data-vite-dev-id]')]
            .find(el=>el.dataset.viteDevId.endsWith('/'+arguments[0]))?.textContent;
        """, path)
        if stylesheet != (root / path).read_text():
            raise RuntimeError(f"Loaded {path} differs from current source; restart the owned Desktop through Make")
        loaded_css[path] = hashlib.sha256(stylesheet.encode()).hexdigest()
    result = observe_settings(session, args.output, sections=tuple(args.section) if args.section else None)
    changed = subprocess.check_output(["git", "diff", "--name-only", "HEAD"], cwd=root, text=True).splitlines()
    paths = sorted(path for path in changed if path.startswith(
        ("apps/desktop/src/", "packages/ui/", "packages/locales/")) and (root / path).is_file())
    result["source"] = {
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
        "files": {path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in paths},
        "policy": "DEVELOPMENT_ITERATION",
        "loadedStylesheetDigests": loaded_css,
    }
    (args.output / "observations.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    print(json.dumps({key: value for key, value in result.items() if key not in ("observations", "overlays")}, ensure_ascii=False))
    return 1 if result["geometryStatus"] == "VIOLATED" else 0


if __name__ == "__main__":
    raise SystemExit(main())
