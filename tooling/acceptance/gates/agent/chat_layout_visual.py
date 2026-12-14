"""Theme and geometry review attached to the original Native layout Suite."""

from __future__ import annotations

from contextlib import contextmanager
import json
from typing import Any, Callable, Iterator

from tooling.acceptance.drivers.native import NativeKey
from tooling.acceptance.gates.agent.chat_layout_scenarios import capture_layout, resize
from tooling.acceptance.gates.agent.native_agent_runner import AgentNativeJourney, require, wait_until
from tooling.acceptance.provisioners.native_desktop_linux import NativeDesktopLinuxProvisioner


@contextmanager
def native_theme(runner: AgentNativeJourney) -> Iterator[Callable[[str], None]]:
    """Publish real GTK preferences; never replace matchMedia or paint test CSS."""
    require(runner.runtime_binding is not None
            and runner.runtime_binding.cell_id == "desktop-linux-native",
            "Theme review requires the original isolated Linux cell")
    cell = NativeDesktopLinuxProvisioner()
    state = json.loads(cell.state_path.read_text())
    require(state["sourceCommit"] == runner.runtime_manifest["source"]["commit"],
            "Theme review target has different source identity")
    script = """
import json, os, pathlib, signal, sys
root = pathlib.Path('/workspace/run')
ready = json.loads((root / 'ready.json').read_text())
pid = int(ready['processes']['settings'])
if pid <= 0:
    raise ValueError('The original session has no XSettings process')
config = root / 'xsettings.conf'
previous = config.read_text()
if sys.argv[1] == 'set':
    theme = sys.argv[2]
    if theme not in ('light', 'dark'):
        raise ValueError('Invalid theme preference')
    lines = [line for line in previous.splitlines() if not line.startswith('Net/ThemeName ')]
    lines.append('Net/ThemeName "' + ('Adwaita-dark' if theme == 'dark' else 'Adwaita') + '"')
    value = '\\n'.join(lines) + '\\n'
elif sys.argv[1] == 'restore':
    value = sys.argv[2]
else:
    print(json.dumps(previous))
    raise SystemExit(0)
temporary = config.with_suffix('.tmp')
temporary.write_text(value)
temporary.replace(config)
os.kill(pid, signal.SIGHUP)
print(json.dumps(value))
"""

    def preference(*args: str) -> str:
        return json.loads(cell.transport.run_argv(
            ("docker", "exec", state["containerName"], "python3", "-c", script, *args),
            timeout=15, check=True,
        ).stdout)

    previous = preference("get")
    observation: dict[str, Any] = {"preference": "Net/ThemeName", "themes": []}
    runner.dom_evidence["layoutThemePreference"] = observation

    def select(theme: str) -> None:
        preference("set", theme)
        wait_until(lambda: runner.driver.execute_script(
            "return matchMedia('(prefers-color-scheme: dark)').matches === (arguments[0] === 'dark')"
            " && document.querySelector('.pt-ui.ds-theme')?.dataset.ptTheme === arguments[0];",
            theme,
        ), f"real system {theme} theme reaches the original UIProvider", timeout=15)
        observation["themes"].append(theme)

    try:
        yield select
    finally:
        observation["restored"] = preference("restore", previous) == previous
        require(observation["restored"], "Native theme preference was not restored")


def overlay_geometry(runner: AgentNativeJourney, selector: str) -> dict[str, Any]:
    observed = runner.driver.execute_script(
        """
        const p=document.querySelector(arguments[0]);
        if (!p) return null;
        const r=p.getBoundingClientRect();
        const rows=[...p.querySelectorAll('[role=option]')];
        const text=[...p.querySelectorAll('.pt-conversation-index-row-text')];
        const menu=p.querySelector('.pt-conversation-index-menu') || p;
        return {within:r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1,
          width:r.width,height:r.height,rows:rows.length,
          scrollable:menu.scrollHeight>menu.clientHeight+1,
          rowHeight:rows[0]?.getBoundingClientRect().height,
          layoutHeight:rows[0]?.offsetHeight,
          truncated:text.some(e=>e.scrollWidth>e.clientWidth),
          textBounded:text.every(e=>getComputedStyle(e).textOverflow==='ellipsis'),
          focused:p.contains(document.activeElement)};
        """, selector,
    )
    require(observed and observed["within"], "Task overlay escaped the actual viewport")
    return observed


def validate_palette(observed: dict[str, Any], theme: str) -> None:
    """Check painted reading surfaces and WCAG normal-text contrast."""
    require(observed["documentScheme"] == theme,
            "Outer component theme did not follow the real system preference")
    conversation = observed["conversation"]
    require(conversation and all(
        abs(actual - expected) <= 1
        for actual, expected in zip(conversation["background"], conversation["reading"], strict=True)
    ), "Conversation rail did not paint the canonical reading surface")

    def luminance(rgb: list[int]) -> float:
        channels = [value / 255 for value in rgb]
        linear = [value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4
                  for value in channels]
        return sum(value * weight for value, weight in zip(linear, (.2126, .7152, .0722), strict=True))

    require(observed["texts"] and {row["surface"] for row in observed["texts"]} == {"message", "overlay"},
            "Native palette review has no visible message or overlay text")
    for row in observed["texts"]:
        background = luminance(row["background"])
        foreground = luminance(row["foreground"])
        row["contrast"] = (max(background, foreground) + .05) / (min(background, foreground) + .05)
        require(background < .3 if theme == "dark" else background > .7,
                f"{theme} {row['surface']} retained the opposite theme's painted background")
        require(row["contrast"] >= 4.5,
                f"Unreadable {theme} {row['surface']} text: contrast {row['contrast']:.2f} < 4.5")


def inspect_palette(runner: AgentNativeJourney, selector: str, theme: str) -> dict[str, Any]:
    """Observe computed colors without adding test styles or theme overrides."""
    observed = runner.driver.execute_script(
        """
        const canvas=document.createElement('canvas'); canvas.width=canvas.height=1;
        const context=canvas.getContext('2d',{willReadFrequently:true});
        const rgb=()=>[...context.getImageData(0,0,1,1).data].slice(0,3);
        const fill=color=>{context.fillStyle=color;context.fillRect(0,0,1,1);};
        const background=element=>{
          const ancestors=[]; for(let e=element;e;e=e.parentElement) ancestors.unshift(e);
          context.clearRect(0,0,1,1); fill('white');
          for(const e of ancestors) fill(getComputedStyle(e).backgroundColor);
          return rgb();
        };
        const visible=e=>{
          const r=e.getBoundingClientRect(),s=getComputedStyle(e);
          return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight
            &&r.right>0&&r.left<innerWidth&&s.visibility==='visible';
        };
        const rail=document.querySelector('[data-pt-conversation-rail]');
        const conversation=rail?{background:background(rail)}:null;
        if(rail){
          context.clearRect(0,0,1,1);
          fill(getComputedStyle(rail).getPropertyValue('--pt-reading').trim());
          conversation.reading=rgb();
        }
        const overlay=document.querySelector(arguments[0]);
        const samples=[
          ...[...document.querySelectorAll('[data-pt-agent-message-id] p')]
            .filter(visible).map(e=>({e,surface:'message'})),
          ...[...(overlay?.querySelectorAll(
            '.pt-conversation-index-row-text')??[])]
            .filter(visible).map(e=>({e,surface:'overlay'})),
        ];
        const texts=samples.map(({e,surface})=>{
          const bg=background(e);fill(getComputedStyle(e).color);
          return {surface,background:bg,foreground:rgb()};
        });
        return {documentScheme:getComputedStyle(document.documentElement).colorScheme,
          conversation,texts};
        """, selector,
    )
    require(isinstance(observed, dict), "Native painted palette observation is missing")
    runner.dom_evidence.setdefault("layoutPalettes", []).append({"theme": theme, **observed})
    validate_palette(observed, theme)
    return observed


def history_visuals(
    runner: AgentNativeJourney, open_index: Callable[[AgentNativeJourney], None],
) -> list[dict[str, Any]]:
    """Review both themes at actual wide, compact and narrow window sizes."""
    observations = []
    with native_theme(runner) as select:
        for theme in ("light", "dark"):
            select(theme)
            for width, layout in ((1440, "wide"), (880, "narrow"), (540, "ultra-narrow")):
                resize(runner, width, layout)
                runner.driver.execute_script(
                    "document.querySelector('[data-pt-agent-composer-input]').focus();",
                )
                open_index(runner)
                runner.wait_visible_element(".pt-conversation-index-list [role=listbox]", "themed task list")
                capture_layout(runner, f"task-index-{theme}-{width}-pointer-list")
                pointer_listing = overlay_geometry(runner, ".pt-conversation-index-list")
                pointer_listing["palette"] = inspect_palette(runner, ".pt-conversation-index-list", theme)
                require(pointer_listing["focused"], "Click-opened task list did not own focus")
                runner.press_native_key(NativeKey.ESCAPE)
                wait_until(lambda: runner.driver.execute_script(
                    "return !document.querySelector('.pt-conversation-index-list')"
                    " && document.activeElement===document.querySelector("
                    "'.pt-conversation-index-rail');"
                ), "closing pointer task list restores source focus")
                runner.press_native_key(NativeKey.ARROW_DOWN)
                runner.wait_visible_element(".pt-conversation-index-list [role=listbox]", "keyboard themed task list")
                wait_until(lambda: runner.driver.execute_script(
                    "return document.activeElement===document.querySelector("
                    "'.pt-conversation-index-list [role=listbox]');"
                ), "native keyboard activation enters the original request list")
                capture_layout(runner, f"task-index-{theme}-{width}-list")
                listing = overlay_geometry(runner, ".pt-conversation-index-list")
                listing["palette"] = inspect_palette(runner, ".pt-conversation-index-list", theme)
                observation = {"theme": theme, "width": width,
                               "pointerList": pointer_listing, "list": listing}
                observations.append(observation)
                runner.dom_evidence["layoutHistoryVisuals"] = observations
                require(listing["focused"] and listing["rows"] >= 20 and listing["scrollable"]
                        and abs(listing["rowHeight"] - 34) <= .5
                        and abs(listing["layoutHeight"] - 34) <= .5 and listing["textBounded"],
                        "Themed task list lost focus, scroll completeness, row geometry or bounded text")
                require(listing["truncated"], "Long original task labels did not exercise truncation")
                runner.press_native_key(NativeKey.ESCAPE)
                wait_until(lambda: runner.driver.execute_script(
                    "return !document.querySelector('.pt-conversation-index-list')"
                    " && document.activeElement===document.querySelector("
                    "'.pt-conversation-index-rail');"
                ), "closing themed task list restores source focus")
    resize(runner, 1440, "wide")
    return observations
