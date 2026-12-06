# UI System Probe Gates

Runtime evidence for peers-ui specimens. Every gate participates in the runner
exit code and the evidence-envelope rollup; a gate failure is never a silent
pass. Gates are ordered by what they can honestly decide.

The existing review entry also runs `composite-layer-guard.mjs` and its negative
regressions. This source check enforces the accepted composite dependency
allowlist and `.ptc-*` style ownership; it is not rendered UI or product evidence.

The raw-control debt baseline includes three unchanged files already present
in accepted base `5792cc34465b48c7058f13422d5f697eb09c4f8f` that its baseline
omitted: Workbench (2 buttons), AccessGateView (1 button), and app/screens
(5 buttons, 2 inputs). Their implementations entered through `1e24b3c0`,
`eb66638e5`, and `8b6099fea`, respectively. These counts come from those accepted
Git objects, not a fresh scan of PR changes. This reconciles recorded historical
debt; it does not admit additional controls or relax training-board rules.

## Gate ① Physics — token color & WCAG (machine)

- `computedStyle` / `computedStyleNone` oracles assert the **resolved** paint
  on real DOM nodes (CTA fill, accent-color, focus ring, avatar/selection
  fills, canvas background) in light and dark, and scan the whole board for
  retired brand-hue residues.
- Contrast numbers (WCAG ratios) are computed from token values before a
  color change lands; the rendered value is verified after.
- Suite: token physics are asserted through the north-star frame and the
  `suites/boards.suite.json` element board (resolved `--pt-*` values).

## Gate ② Runtime — structure, interaction, overflow (machine)

- Entry gate (visible reach from nav), card counts, real component
  interactions (dialog/menu/select/toast/form/tag removal), keyboard
  semantics, 1360 and 390 overflow, console-error gate.
- Suites: `suites/north-star.suite.json` (desktop prototype) and
  `suites/boards.suite.json` (the six Frontend Eles tabs).
- Specimen baseline (`--baseline-foundation`): every `[data-specimen]` vetted
  component × 标准/长文案/禁用 conditions.
- `geometryStableAcross` 的 `sampleFrames: true` 在真实点击前开始、点击后继续
  按动画帧检查外框和固定区域；`settings-lark` 用它约束 Tab／认证切换的
  对称性。更多内容在 body 滚动，标题、Tab 与 footer 保持原位。

## Gate ③ Geometry craft — native leakage & composition (machine)

`craft-battery.mjs` is a fixed invariant battery executed against the
rendered board; `craft-gate.mjs` runs it standalone and the
`craftBattery` oracle runs it inside evidence envelopes.

Rules (C1–C8):

1. `native-control-chrome` — visible `input[type=file|color|submit|button|reset]`
   is forbidden; the OS control must be `.pt-sr-only` behind custom chrome.
2. `switch-intrinsic-geometry` — the track stays 34–60 × 20–30 px inside
   stretchy parents (no full-width bars).
3. `switch-thumb-outside-track` — the thumb rect is contained by the track.
4. `counter-text-wraps` — corner meta (`13 / 200`) stays one line.
5. `counter-grip-collision` — the counter sits below the textarea, never over
   the native resize grip.
6. `control-outside-frame` — buttons embedded in a field frame stay inside it.
7. `hit-target-too-small` — interactive controls ≥ 24 CSS px (WCAG 2.5.8 AA;
   coarse pointer raises to 44 via CSS); inline text actions are exempt.
8. `card-horizontal-overflow` — nothing escapes card horizontal bounds.
9. `embedded-control-square-focus` — a radius-0 text-like control inside a
   radius-≥8 host must not paint a visible `:focus-visible` outline; focus
   feedback belongs on the rounded host (`:focus-within`).
10. `chrome-zone-hairline` — app-frame chrome zones (`.sk-rail`,
    `.sk-feed-head`, `.sk-chats`) separate by material, never by borders.
11. `ua-button-chrome` — a visible custom `<button>` must not keep the UA
    `outset` border.
12. `dead-affordance-not-a-control` — interactive-looking frame elements
    (rail icons, stacked identities, conversation rows, moment actions) must
    be real controls (button/a/input or wrapped by one).
13. `focus-ring-transitioned` — a field that paints its focus ring via
    box-shadow must not transition box-shadow with a non-zero duration; the
    keyboard focus indicator must be present immediately (a delayed ring
    also reads as zero-spread right after focus).

C9–C13 govern the evolving desktop-prototype frame
(`suites/north-star.suite.json`, anchor `.sk-shell`); they are no-ops on
boards without those elements.

The battery is mutation-tested: injecting a stretched switch or a raw file
input must fail the gate.

Normal search height follows the pointer policy: the normal control height
for fine pointers, with the comfortable minimum for coarse pointers. The
focused CSS-and-oracle regression uses the public control tokens and checks
both supported sizes plus an incorrectly enlarged frame:

```sh
python3 tooling/scripts/ui-system/craft_battery_search_test.py
```

This check requires Playwright Chromium and Node. It does not prove React
interaction, native input or a business Journey.

## Gate ④ Signature craft — product argument & Peers identity

Taste, hierarchy and the product argument require a reasoned review of actual
rendering and interaction, using the craft-quality.md §10 format. Follow the
[design philosophy](../../../docs/architecture/platform/client/ui-system/prototype/self-training-methodology.md#2-自训练宪章硬规则):
an Agent may record its rule references, source snapshot and judgment in the
existing admission gate, then continue production verification. An explicitly
requested user review still requires that user's confirmation. Agent admission
does not mean user acceptance. If user acceptance fails, revise the philosophy
from the concrete finding and repeat the same feedback flow. Promote repeatable
geometry defects into Gate ③ battery rules.

## Usage

```bash
# Frontend Eles board gate (elements/specimens/kits/philosophy/mobile)
node tooling/scripts/ui-system/evaluate-specimens.mjs \
  --suite tooling/scripts/ui-system/suites/boards.suite.json

# Desktop-prototype north-star frame gate
node tooling/scripts/ui-system/evaluate-specimens.mjs \
  --suite tooling/scripts/ui-system/suites/north-star.suite.json

# Vetted specimen overflow baseline across shared conditions
node tooling/scripts/ui-system/evaluate-specimens.mjs --baseline-foundation

# Prototype no-hand-rolled-primitives gate (debt may only shrink)
node tooling/scripts/ui-system/prototype-import-guard.mjs

# Geometry craft gate alone (CI-friendly, JSON to stdout)
node tooling/scripts/ui-system/craft-gate.mjs
```
