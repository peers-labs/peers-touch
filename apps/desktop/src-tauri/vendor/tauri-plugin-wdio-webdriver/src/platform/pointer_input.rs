use super::PointerEventType;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PointerInputState {
    /// DOM `buttons` bitmask of the buttons held once the event applies
    pub buttons: u32,
    /// Set while a canceled `pointerdown` suppresses compatibility mouse events
    pub suppress_mouse_events: bool,
    /// Another button stays held across this press or release, so the pointer
    /// reports it as a `pointermove` instead of `pointerdown`/`pointerup`
    pub chorded: bool,
    /// This primary release lands where its press did, so it also fires click
    pub clicks: bool,
}

/// Script that dispatches one pointer action's events at (`x`, `y`) and returns
/// whether its `pointerdown` was canceled.
pub fn pointer_event_script(
    event_type: PointerEventType,
    x: i32,
    y: i32,
    button: u32,
    input_state: PointerInputState,
) -> String {
    let PointerInputState {
        buttons,
        suppress_mouse_events,
        chorded,
        clicks,
    } = input_state;
    let (pointer_event_name, mouse_event_name) = match event_type {
        PointerEventType::Down if chorded => ("pointermove", "mousedown"),
        PointerEventType::Down => ("pointerdown", "mousedown"),
        PointerEventType::Up if chorded => ("pointermove", "mouseup"),
        PointerEventType::Up => ("pointerup", "mouseup"),
        PointerEventType::Move => ("pointermove", "mousemove"),
    };

    // Pointer Events: a `pointermove` that doesn't change a button reports -1.
    let pointer_button = if matches!(event_type, PointerEventType::Move) {
        -1
    } else {
        i64::from(button)
    };
    let pressure = if buttons == 0 { "0" } else { "0.5" };
    let pointer_init = format!(
        r"{{
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            bubbles: true,
            cancelable: true,
            composed: true,
            clientX: {x},
            clientY: {y},
            button: {pointer_button},
            buttons: {buttons},
            pressure: {pressure},
        }}"
    );
    // Only a canceled pointerdown starts suppression, never a chorded pointermove.
    let pointer_dispatch = if pointer_event_name == "pointerdown" {
        format!("pointerDownCanceled = !el.dispatchEvent(new PointerEvent('pointerdown', {pointer_init}));")
    } else {
        format!("el.dispatchEvent(new PointerEvent('{pointer_event_name}', {pointer_init}));")
    };

    let mouse_event = |name: &str| {
        let detail = u8::from(name != "mousemove");
        format!(
            r"new MouseEvent('{name}', {{
                bubbles: true,
                cancelable: true,
                composed: true,
                view: window,
                detail: {detail},
                clientX: {x},
                clientY: {y},
                button: {button},
                buttons: {buttons},
            }})"
        )
    };
    let mouse_dispatch = if suppress_mouse_events {
        String::new()
    } else {
        format!(
            r"if (!pointerDownCanceled) {{
                el.dispatchEvent({});
            }}",
            mouse_event(mouse_event_name)
        )
    };

    let is_primary_button = button == 0;
    let starts_primary_gesture =
        matches!(event_type, PointerEventType::Down) && !chorded;
    let ends_primary_gesture = matches!(event_type, PointerEventType::Up) && !chorded;
    // Script-dispatched PointerEvents never join the browser's active-pointer
    // set, so `setPointerCapture()` does not establish real retargeting
    // (`hasPointerCapture()` stays false even though the call does not throw).
    // Emulate capture like the input pipeline does: a fresh press owns later
    // move/up delivery until its release. Retaining the deepest press target is
    // enough because events dispatched on it still bubble through the capturing
    // ancestor's listeners. Without this, thin resize handles (e.g. a 10px hit
    // strip) lose held moves as soon as the pointer leaves the strip.
    let target_resolution = if starts_primary_gesture {
        format!(
            r"var el = document.elementFromPoint({x}, {y});
            if (!el) {{
                el = document.body;
            }}
            window.__wdioPointerCaptureEl = el;"
        )
    } else {
        format!(
            r"var __captureEl = window.__wdioPointerCaptureEl;
            var el = (__captureEl && __captureEl.isConnected)
                ? __captureEl
                : document.elementFromPoint({x}, {y});
            if (!el) {{
                el = document.body;
            }}"
        )
    };
    let capture_release: &str = if ends_primary_gesture {
        "window.__wdioPointerCaptureEl = null;"
    } else {
        ""
    };
    // The press's ancestor path lets click find the nearest ancestor of the press target
    // that is still connected and contains the release target, as browsers do.
    let press_path = if matches!(event_type, PointerEventType::Down) && is_primary_button {
        r"var path = [];
            for (var node = el; node; node = node.parentNode) {
                path.push(node);
            }
            window.__wdioPointerDownPath = path;"
            .to_string()
    } else {
        String::new()
    };
    // click is not a compatibility mouse event, so suppression never drops it.
    let click_dispatch = if clicks {
        format!(
            r"var path = window.__wdioPointerDownPath || [];
            for (var i = 0; i < path.length; i++) {{
                if (path[i].isConnected && path[i].contains(el)) {{
                    path[i].dispatchEvent({});
                    break;
                }}
            }}",
            mouse_event("click")
        )
    } else {
        String::new()
    };
    format!(
        r"(function() {{
            {target_resolution}
            {press_path}
            var pointerDownCanceled = false;
            {pointer_dispatch}
            {mouse_dispatch}
            {click_dispatch}
            {capture_release}
            return pointerDownCanceled;
        }})()"
    )
}

#[cfg(test)]
mod tests {
    use super::{pointer_event_script, PointerEventType, PointerInputState};

    fn state(buttons: u32, suppress_mouse_events: bool, chorded: bool) -> PointerInputState {
        PointerInputState {
            buttons,
            suppress_mouse_events,
            chorded,
            clicks: false,
        }
    }

    fn position(script: &str, needle: &str) -> usize {
        script
            .find(needle)
            .unwrap_or_else(|| panic!("`{needle}` missing from:\n{script}"))
    }

    #[test]
    fn press_dispatches_pointerdown_before_a_mousedown_gated_on_its_cancellation() {
        let script = pointer_event_script(PointerEventType::Down, 5, 6, 0, state(1, false, false));

        let pointer = position(
            &script,
            "pointerDownCanceled = !el.dispatchEvent(new PointerEvent('pointerdown'",
        );
        let gate = position(&script, "if (!pointerDownCanceled) {");
        let mouse = position(&script, "new MouseEvent('mousedown'");
        assert!(pointer < gate && gate < mouse);
        assert!(script.contains("pointerType: 'mouse',"));
        assert!(script.contains("isPrimary: true,"));
        assert!(script.contains("clientX: 5,"));
        assert!(script.contains("clientY: 6,"));
        assert!(script.contains("button: 0,"));
        assert!(script.contains("buttons: 1,"));
        assert!(script.contains("return pointerDownCanceled;"));
        assert!(script.contains("window.__wdioPointerDownPath = path;"));
        assert!(script.contains("view: window,"));
        assert!(script.contains("detail: 1,"));
        assert_eq!(script.matches("composed: true,").count(), 2);
    }

    #[test]
    fn move_reports_button_minus_one_on_the_pointer_event_only() {
        let script = pointer_event_script(PointerEventType::Move, 0, 0, 0, state(1, false, false));

        assert!(script.contains("new PointerEvent('pointermove'"));
        assert!(script.contains("new MouseEvent('mousemove'"));
        assert_eq!(script.matches("button: -1,").count(), 1);
        assert_eq!(script.matches("button: 0,").count(), 1);
        assert!(!script.contains("pointerDownCanceled = !"));
    }

    #[test]
    fn fresh_press_records_the_capture_target() {
        let script = pointer_event_script(PointerEventType::Down, 7, 9, 0, state(1, false, false));

        assert!(script.contains("document.elementFromPoint(7, 9)"));
        assert!(script.contains("window.__wdioPointerCaptureEl = el;"));
        // A press must not clear a capture it is establishing.
        assert!(!script.contains("window.__wdioPointerCaptureEl = null;"));
    }

    #[test]
    fn held_move_retargets_to_the_capture_target_when_still_connected() {
        let script = pointer_event_script(PointerEventType::Move, 12, 4, 0, state(1, false, false));

        assert!(script.contains("var __captureEl = window.__wdioPointerCaptureEl;"));
        assert!(script.contains("__captureEl.isConnected"));
        assert!(script.contains("? __captureEl"));
        // Coordinates still resolve through elementFromPoint as a fallback.
        assert!(script.contains("document.elementFromPoint(12, 4)"));
        // A move must not overwrite the press capture target.
        assert!(!script.contains("window.__wdioPointerCaptureEl = el;"));
    }

    #[test]
    fn primary_release_retargets_and_clears_the_capture_target() {
        let script = pointer_event_script(PointerEventType::Up, 12, 4, 0, state(0, false, false));

        assert!(script.contains("var __captureEl = window.__wdioPointerCaptureEl;"));
        assert!(script.contains("window.__wdioPointerCaptureEl = null;"));
    }

    #[test]
    fn chorded_press_keeps_the_existing_capture_target() {
        let input = state(3, false, true);
        let script = pointer_event_script(PointerEventType::Down, 1, 2, 2, input);

        // A chorded press is emitted as pointermove and must resolve via capture,
        // not install a new target.
        assert!(script.contains("var __captureEl = window.__wdioPointerCaptureEl;"));
        assert!(!script.contains("window.__wdioPointerCaptureEl = el;"));
        assert!(!script.contains("window.__wdioPointerCaptureEl = null;"));
    }

    #[test]
    fn pressure_is_half_while_a_button_is_held() {
        let held = pointer_event_script(PointerEventType::Move, 0, 0, 0, state(1, false, false));
        let hovering =
            pointer_event_script(PointerEventType::Move, 0, 0, 0, state(0, false, false));

        assert!(held.contains("pressure: 0.5,"));
        assert!(hovering.contains("pressure: 0,"));
    }

    #[test]
    fn suppression_drops_compatibility_mouse_events_but_not_click() {
        let suppressed = state(1, true, false);
        for event_type in [PointerEventType::Down, PointerEventType::Move] {
            let script = pointer_event_script(event_type, 0, 0, 0, suppressed);
            assert!(script.contains("new PointerEvent("));
            assert!(!script.contains("new MouseEvent("));
        }
        let release = PointerInputState {
            clicks: true,
            ..state(0, true, false)
        };
        let script = pointer_event_script(PointerEventType::Up, 0, 0, 0, release);
        assert!(script.contains("new PointerEvent('pointerup'"));
        assert!(!script.contains("new MouseEvent('mouseup'"));
        assert!(script.contains("new MouseEvent('click'"));
    }

    #[test]
    fn chorded_press_is_a_pointermove_that_cannot_start_suppression() {
        let script = pointer_event_script(PointerEventType::Down, 0, 0, 2, state(3, false, true));

        assert!(script.contains("el.dispatchEvent(new PointerEvent('pointermove'"));
        assert!(!script.contains("pointerdown"));
        assert!(!script.contains("pointerDownCanceled = !"));
        assert!(script.contains("new MouseEvent('mousedown'"));
        assert_eq!(script.matches("button: 2,").count(), 2);
        assert_eq!(script.matches("buttons: 3,").count(), 2);
    }

    #[test]
    fn only_the_last_release_is_a_pointerup() {
        let chorded = pointer_event_script(PointerEventType::Up, 0, 0, 2, state(1, false, true));
        assert!(chorded.contains("new PointerEvent('pointermove'"));
        assert!(!chorded.contains("pointerup"));
        assert!(chorded.contains("new MouseEvent('mouseup'"));
        assert_eq!(chorded.matches("button: 2,").count(), 2);

        let last = pointer_event_script(PointerEventType::Up, 0, 0, 0, state(0, false, false));
        assert!(last.contains("new PointerEvent('pointerup'"));
        assert!(last.contains("new MouseEvent('mouseup'"));
        assert!(!last.contains("new MouseEvent('click'"));
    }

    #[test]
    fn a_clicking_release_clicks_the_nearest_connected_press_ancestor_after_mouseup() {
        let release = PointerInputState {
            clicks: true,
            ..state(0, false, false)
        };
        let script = pointer_event_script(PointerEventType::Up, 0, 0, 0, release);

        let mouseup = position(&script, "el.dispatchEvent(new MouseEvent('mouseup'");
        let lookup = position(
            &script,
            "if (path[i].isConnected && path[i].contains(el)) {",
        );
        let click = position(&script, "path[i].dispatchEvent(new MouseEvent('click'");
        assert!(mouseup < lookup && lookup < click);
        assert_eq!(script.matches("detail: 1,").count(), 2);
    }
}
