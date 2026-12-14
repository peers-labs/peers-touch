/**
 * Craft geometry battery — the machine part of the craft gate (gate ④).
 *
 * It cannot judge taste, signature, or product meaning (those remain an
 * current philosophy-based Agent or user verdict). It enforces the geometry/native-leakage class
 * of craft defects that caused raw "Choose File" buttons, full-width switch
 * tracks, wrapped corner counters and grip collisions: rules that are fully
 * observable from a rendered DOM and must never regress.
 *
 * The function is stringified and executed inside the page, so it must be
 * self-contained (no closure references).
 */
export function craftBatterySource(rootSelector) {
  return `(() => {
    const root = document.querySelector(${JSON.stringify(rootSelector)});
    if (!root) return { pass: false, offenders: [{ rule: 'battery-root-missing' }] };
    const offenders = [];
    const seen = new Set();
    const flag = (rule, node, extra = {}) => {
      const key = rule + '|' + (node || '') + '|' + JSON.stringify(extra);
      if (seen.has(key)) return;
      seen.add(key);
      offenders.push({ rule, node, ...extra });
    };
    const box = el => el.getBoundingClientRect();
    const cs = el => getComputedStyle(el);
    const visible = el => {
      const r = box(el); const s = cs(el);
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
    };
    // Screen-reader-only controls render as a 1px clipped absolute box.
    const screenReaderOnly = el => {
      const s = cs(el); const r = box(el);
      return s.position === 'absolute' && r.width <= 1 && r.height <= 1;
    };
    const describe = el => {
      const id = el.getAttribute('data-action-id') || el.getAttribute('aria-label') || '';
      const cls = (el.getAttribute('class') || '').split(/\\s+/).filter(Boolean).slice(0, 2).join('.');
      return (el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (id ? '#' + id : '')).slice(0, 80);
    };
    // Entity avatars begin at the same top edge as their complete identity copy.
    root.querySelectorAll('.pt-list-row[data-icon-align="start"]').forEach(row => {
      if (!visible(row)) return;
      const main = row.querySelector(':scope > .pt-list-row-main');
      const icon = main?.querySelector(':scope > .pt-list-row-icon');
      const text = main?.querySelector(':scope > .pt-list-row-text');
      if (icon && text && Math.abs(box(icon).top - box(text).top) > 1)
        flag('list-identity-top-alignment', describe(row), { iconTop: box(icon).top, textTop: box(text).top });
    });
    // Plain cards share their parent surface, including when nested.
    root.querySelectorAll('.pt-card[data-appearance="plain"]').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el);
      if (parseFloat(s.borderTopWidth) || parseFloat(s.borderTopLeftRadius) ||
          s.boxShadow !== 'none' || (s.backgroundColor !== 'transparent' &&
          s.backgroundColor !== 'rgba(0, 0, 0, 0)')) {
        flag('plain-card-added-frame', describe(el));
      }
      const body = el.querySelector(':scope > .pt-card-body');
      if (body && ['paddingTop','paddingRight','paddingBottom','paddingLeft'].some(p => parseFloat(cs(body)[p])))
        flag('plain-card-added-inset', describe(el));
    });
    // Numeric columns keep their declared reading width in narrow frames.
    root.querySelectorAll('.pt-table th').forEach(el => {
      if (visible(el) && box(el).width + 1 < parseFloat(el.style.minWidth))
        flag('table-column-compressed', describe(el), { width: box(el).width, minimum: el.style.minWidth });
    });
    // Resolved paint alpha. Engines serialize colors as either rgba(r,g,b,a)
    // or the modern color(srgb r g b / a) form; both must yield a number.
    const rgbaAlpha = value => {
      const m = /rgba?\\(([^)]+)\\)/.exec(value);
      if (!m) return 1;
      const parts = m[1].split(',').map(p => parseFloat(p.trim()));
      return parts.length === 4 ? parts[3] : 1;
    };
    const colorAlpha = value => {
      if (!value || value === 'transparent' || value === 'rgba(0, 0, 0, 0)') return 0;
      const slash = /\\/\\s*([0-9.]+)/.exec(value);
      if (slash) return parseFloat(slash[1]);
      return rgbaAlpha(value);
    };
    root.querySelectorAll('.sk-identity').forEach(identity => {
      const cover = identity.querySelector('.ptc-profile-cover-frame');
      const avatar = identity.querySelector('.sk-identity-avatar');
      const image = avatar?.querySelector('.pt-avatar');
      if (!cover || !avatar || !image || !visible(cover) || !visible(image)) return;
      const firstShadow = cs(image).boxShadow.split(/,(?![^(]*[)])/)[0];
      const spread = Math.max(0, parseFloat(firstShadow.match(/-?[0-9.]+px/g)?.[3] || '0'));
      const leftGap = box(image).left - spread - box(cover).left;
      if (leftGap < 7)
        flag('profile-cover-avatar-left-edge-collision', describe(avatar), { leftGap });
      if (box(image).top >= box(cover).bottom - 1)
        flag('profile-cover-avatar-overlap-missing', describe(avatar), { avatarTop: box(image).top, coverBottom: box(cover).bottom });
    });
    const choices = [...root.querySelectorAll('.pt-select-popover')];
    if (root.matches('.pt-select-popover')) choices.unshift(root);
    choices.forEach(choice => {
      if (visible(choice) && colorAlpha(cs(choice).backgroundColor) < .99)
        flag('select-reading-surface-transparent', describe(choice));
    });
    root.querySelectorAll('.pt-select-trigger').forEach(trigger => {
      if (!visible(trigger)) return;
      const content = trigger.querySelector('.pt-button-content');
      const label = trigger.querySelector('.pt-select-label');
      const indicator = trigger.querySelector('.pt-select-indicator');
      if (!content || !label || !indicator) {
        flag('select-content-tracks-missing', describe(trigger));
        return;
      }
      const t = box(trigger), l = box(label), i = box(indicator), s = cs(trigger);
      const rtl = s.direction === 'rtl';
      const start = rtl ? t.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth)
        : t.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth);
      const end = rtl ? t.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth)
        : t.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth);
      if (Math.abs((rtl ? l.right : l.left) - start) > 1
          || Math.abs((rtl ? i.left : i.right) - end) > 1
          || Math.abs(i.width - Number(indicator.getAttribute('width'))) > 1)
        flag('select-caption-chevron-tracks', describe(trigger), { start, end, label: l.x, indicator: i.x });
      if (Math.abs((i.top + i.bottom - t.top - t.bottom) / 2) > 1)
        flag('select-affordance-off-track', describe(trigger));
      if (rtl ? l.left < i.right - 1 : l.right > i.left + 1)
        flag('select-label-overlaps-affordance', describe(trigger));
      const clear = trigger.closest('.pt-select')?.querySelector('[data-action-id="select.clear"]');
      if (clear && visible(clear)) {
        const c = box(clear);
        if (trigger.contains(clear) || (rtl ? c.left < i.right : c.right > i.left)
            || c.left < t.left || c.right > t.right
            || Math.abs((c.top + c.bottom - t.top - t.bottom) / 2) > 1)
          flag('select-clear-off-track', describe(trigger));
      }
      const listbox = document.getElementById(trigger.getAttribute('aria-controls'));
      if (!listbox || !visible(listbox)) return;
      const options = [...listbox.querySelectorAll('[role="option"]')].filter(visible);
      const axes = new Map();
      options.forEach(option => {
        const os = cs(option), caption = option.querySelector('.pt-select-option-label');
        if (['fontFamily','fontSize','fontWeight','fontStyle','lineHeight'].some(key => os[key] !== s[key]))
          flag('select-option-font-drift', describe(trigger));
        if (!caption) { flag('select-option-label-track-missing', describe(trigger)); return; }
        const leading = option.querySelector('.pt-select-option-leading');
        const key = leading ? Math.round(box(leading).width) : 0;
        const edge = rtl ? box(caption).right : box(caption).left;
        if (axes.has(key) && Math.abs(axes.get(key) - edge) > 1)
          flag('select-option-label-axis-drift', describe(trigger));
        axes.set(key, edge);
      });
      if (listbox.closest('.pt-select-popover')?.querySelector('[data-action-id="select.clear"]'))
        flag('select-clear-menu-row', describe(trigger));
    });
    root.querySelectorAll('.pt-collapsible').forEach(disclosure => {
      const heading = disclosure.querySelector(':scope > .pt-collapsible-heading');
      const trigger = heading?.querySelector(':scope > .pt-collapsible-trigger');
      if (!trigger || !visible(trigger)) return;
      const indicator = trigger.querySelector('.pt-collapsible-indicator');
      const titleAction = heading.querySelector(':scope > .pt-collapsible-title-action');
      const label = trigger.querySelector('.pt-collapsible-label') || titleAction;
      const panel = disclosure.querySelector(':scope > .pt-collapsible-panel');
      if (!indicator || !label) { flag('disclosure-content-tracks-missing', describe(trigger)); return; }
      [heading, trigger, titleAction].filter(Boolean).forEach(control => {
        if (visible(control) && (colorAlpha(cs(control).backgroundColor) > 0 || cs(control).backgroundImage !== 'none'))
          flag('disclosure-heading-added-fill', describe(control));
      });
      const i = box(indicator), l = box(label), t = box(trigger), s = cs(trigger);
      const rtl = s.direction === 'rtl', gap = parseFloat(s.columnGap);
      const titleGap = rtl ? i.left - l.right : l.left - i.right;
      if (Math.abs(i.width - 14) > 1 || (!titleAction && Math.abs(titleGap - gap) > 1) || s.textAlign !== 'start')
        flag('disclosure-title-tracks', describe(trigger), { titleGap, gap, width: i.width });
      if (Math.abs(parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) > 1)
        flag('disclosure-heading-asymmetric-inset', describe(trigger));
      const expanded = disclosure.dataset.open === 'true';
      const motion = disclosure.dataset.disclosureMotion === 'height';
      // Height motion keeps the panel mounted during its exit. Its original
      // aria-hidden/inert boundary, rather than HTML hidden, owns accessibility.
      const hiddenMismatch = panel && (motion
        ? (panel.getAttribute('aria-hidden') === 'true') === expanded || panel.inert === expanded
        : panel.hidden === expanded);
      if (trigger.getAttribute('aria-expanded') !== disclosure.dataset.open || hiddenMismatch)
        flag('disclosure-expanded-state', describe(trigger));
      // Inline disclosures place the indicator outside the prose column;
      // their panel follows the label/content edge, not that external glyph.
      const panelEdge = disclosure.dataset.appearance === 'inline'
        ? (rtl ? l.right : l.left) : (rtl ? box(heading).right : box(heading).left);
      if (expanded && panel && visible(panel) && Math.abs((rtl ? box(panel).right : box(panel).left) - panelEdge) > 1)
        flag('disclosure-panel-edge', describe(trigger));
    });
    if (document.querySelector('.sk-settings details,.sk-settings summary,[data-mcp-form] details,[data-mcp-form] summary'))
      flag('settings-native-disclosure-owner', 'details/summary');
    // Opaque task dialogs must retain readable title/field-label contrast in
    // both themes. Translucent glass needs a composited-background observation.
    const dialogs = [...root.querySelectorAll('.pt-dialog')];
    if (root.matches('.pt-dialog')) dialogs.unshift(root);
    dialogs.forEach(dialog => {
      if (!visible(dialog)) return;
      const geometry = cs(dialog);
      const radius = parseFloat(geometry.getPropertyValue('--pt-dialog-radius'));
      if (Math.abs(parseFloat(geometry.borderTopLeftRadius) - radius) > .5)
        flag('dialog-panel-radius', describe(dialog), { expected: radius, actual: geometry.borderTopLeftRadius });
      dialog.querySelectorAll('.pt-dialog-header,.pt-dialog-footer').forEach(region => {
        const s = cs(region);
        if (parseFloat(s.borderTopWidth) || parseFloat(s.borderBottomWidth))
          flag('dialog-decorative-divider', describe(region));
      });
      dialog.querySelectorAll('.pt-button:not(.pt-icon-button):not(.pt-select-trigger):not([data-appearance="identity"])').forEach(button => {
        if (!visible(button)) return;
        const s = cs(button), content = button.querySelector('.pt-button-content');
        if (content && cs(content).color !== s.color)
          flag('dialog-button-text-override', describe(button), { button: s.color, content: cs(content).color });
        if (button.dataset.emphasis === 'secondary' && colorAlpha(s.backgroundColor) === 0)
          flag('dialog-secondary-without-fill', describe(button));
      });
      const background = cs(dialog).backgroundColor;
      if (!visible(dialog) || colorAlpha(background) < .99) return;
      const context = document.createElement('canvas').getContext('2d');
      const luminance = color => {
        context.fillStyle = color; context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
          .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
      };
      dialog.querySelectorAll('h2,.pt-field-label').forEach(label => {
        if (!visible(label)) return;
        const a = luminance(cs(label).color), b = luminance(background);
        const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        if (ratio < 4.5) flag('dialog-label-contrast', describe(label), { ratio, background });
      });
    });
    // A table has one column schema; headers and cells must share those tracks.
    root.querySelectorAll('.pt-table').forEach(table => {
      if (!visible(table)) return;
      const container = table.closest('.pt-table-container');
      const headers = [...table.querySelectorAll('thead [data-column-id]')].filter(visible);
      const rows = [...table.querySelectorAll('tbody tr')].filter(row => row.querySelector('[data-column-id]'));
      rows.forEach(row => {
        const cells = [...row.querySelectorAll('[data-column-id]')].filter(visible);
        if (headers.map(el => el.dataset.columnId).join('|') !== cells.map(el => el.dataset.columnId).join('|')) {
          flag('table-header-cell-schema', describe(table));
          return;
        }
        headers.forEach((header, index) => {
          const h = box(header), cell = cells[index], r = box(cell);
          if (Math.abs(h.left - r.left) > 1 || Math.abs(h.width - r.width) > 1
              || cs(header).textAlign !== cs(cell).textAlign) {
            flag('table-header-cell-tracks', describe(table), { column: header.dataset.columnId });
          }
        });
        if (container?.dataset.tableResponsive === 'collapse' && box(container).width <= 480
            && table.querySelector('thead [data-compact-hidden="true"]')
            && ![...row.querySelectorAll('.pt-table-compact-summary')].some(visible)) {
          flag('table-collapsed-fields-lost', describe(table));
        }
      });
      if (container?.dataset.tablePresentation === 'embedded'
          && (parseFloat(cs(container).borderTopWidth) > 0 || parseFloat(cs(container).borderRadius) > 0)) {
        flag('table-embedded-double-surface', describe(table));
      }
    });
    // Identity images are the whole control, never padded button cards.
    root.querySelectorAll('button[data-appearance="identity"]').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el), r = box(el);
      if (Math.abs(r.width - 36) > .5 || Math.abs(r.height - 36) > .5 ||
          parseFloat(s.borderTopLeftRadius) !== 6 ||
          ['paddingLeft','paddingRight','paddingTop','paddingBottom',
           'borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth']
            .some(prop => parseFloat(s[prop]) !== 0) || s.boxShadow !== 'none') {
        flag('identity-control-geometry', describe(el));
      }
    });
    // Shared search motion never moves the field; focus tint is UI-owned.
    root.querySelectorAll('[data-appearance="search"]').forEach(el => {
      if (visible(el) && el.classList.contains('pt-field-frame') && el.dataset.density === 'normal') {
        const style = cs(el);
        const normal = parseFloat(style.getPropertyValue('--pt-control-normal'));
        const minimum = matchMedia('(pointer: coarse)').matches
          ? parseFloat(style.getPropertyValue('--pt-control-comfortable')) : normal;
        const expected = Math.max(normal, minimum);
        if (Number.isFinite(expected) && Math.abs(box(el).height - expected) > 1)
          flag('search-normal-control-height', describe(el), { actual: box(el).height, expected });
      }
      if (!visible(el)) return;
      const s = cs(el);
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (s.transform !== 'none') flag('search-must-reveal-in-place', describe(el));
      if (el.dataset.reveal && !reduced &&
          (s.animationName !== 'pt-search-reveal' || s.animationDuration !== '0.16s' || s.animationTimingFunction !== 'ease-out')) {
        flag('search-reveal-contract', describe(el), { animation: s.animationName, duration: s.animationDuration });
      }
      if (reduced && s.animationName !== 'none') flag('search-reduced-motion', describe(el));
      const input = el.querySelector('input');
      if (input && (el.dataset.density === 'comfortable' || matchMedia('(pointer: coarse)').matches)
          && parseFloat(cs(input).fontSize) < 16) flag('search-ios-focus-zoom', describe(input));
    });

    // One writing dock; embedded inputs never acquire a second boundary.
    root.querySelectorAll('.pt-field-frame[data-appearance="composer"]').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el);
      const mobile = el.closest('.ptc-mobile-agent-composer');
      const frameRadius = parseFloat(s.getPropertyValue('--pt-composer-frame-radius'));
      const radius = Number.isFinite(frameRadius) ? frameRadius : parseFloat(s.getPropertyValue('--pt-composer-radius'));
      const inset = parseFloat(s.getPropertyValue(mobile ? '--pt-space-xs' : '--pt-composer-inset'));
      if (Math.abs(parseFloat(s.borderTopLeftRadius) - radius) > 1 ||
          Math.abs(parseFloat(s.paddingLeft) - inset) > 1) flag('composer-frame-geometry', describe(el));
      el.querySelectorAll('[data-framing="embedded"]').forEach(inputFrame => {
        if (parseFloat(cs(inputFrame).borderTopWidth) !== 0 || cs(inputFrame).boxShadow !== 'none')
          flag('composer-double-frame', describe(inputFrame));
      });
      el.querySelectorAll('textarea').forEach(input => {
        if (input.dataset.density === 'comfortable' && parseFloat(cs(input).fontSize) < 16)
          flag('composer-ios-focus-zoom', describe(input));
        if (input.dataset.density === 'comfortable' && box(input).height < 43)
          flag('composer-input-touch-height', describe(input), { height: box(input).height });
        if (box(input).right > box(el).right + 1) flag('composer-input-overflow', describe(input));
      });
    });
    root.querySelectorAll('.pt-icon-button[data-appearance="composer"]').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el), bounds = box(el);
      if (Math.abs(parseFloat(s.borderTopLeftRadius) - 8) > 1
        || Math.abs(bounds.width - bounds.height) > 1) {
        flag('composer-button-geometry', describe(el));
      }
    });

    // Composer actions use the writing radius with the IconButton's zero inset.
    root.querySelectorAll('.pt-icon-button[data-appearance="composer"]').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el);
      const radius = parseFloat(s.getPropertyValue('--pt-composer-radius'));
      if (!Number.isFinite(radius) ||
          Math.abs(parseFloat(s.borderTopLeftRadius) - radius) > 0.5 ||
          Math.abs(parseFloat(s.paddingLeft)) > 0.5)
        flag('composer-action-geometry', describe(el));
    });

    // Writing insets must survive the embedded primitive's specificity.
    root.querySelectorAll('.sk-composer-input, [data-pt-text-input="chat-composer"]').forEach(input => {
      if (!visible(input)) return;
      const s = cs(input);
      const padding = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map(parseFloat);
      if (padding.some((value, index) => Math.abs(value - [12, 16, 8, 16][index]) > 0.5))
        flag('composer-writing-inset', describe(input), { padding });
      const accent = document.createElement('span');
      accent.style.color = 'var(--pt-accent)';
      input.parentElement.appendChild(accent);
      const expectedCaret = cs(accent).color;
      accent.remove();
      if (s.caretColor !== expectedCaret)
        flag('composer-caret-color', describe(input), { actual: s.caretColor, expected: expectedCaret });
    });

    // C1 — Native OS chrome must never be visibly rendered. File/color inputs
    // are always hidden behind a custom affordance; raw submit/reset inputs are
    // forbidden (a real <button> is the only sanctioned trigger).
    root.querySelectorAll("input[type='file'],input[type='color'],input[type='submit'],input[type='button'],input[type='reset']").forEach(el => {
      if (visible(el) && !screenReaderOnly(el)) flag('native-control-chrome', describe(el));
    });

    // C1b — The visually-hidden utility must collapse even when applied on top
    // of a real control (e.g. a .pt-button context-menu anchor). Component
    // chrome rules (min-height, border, relative positioning) must never win
    // the cascade; a leaking sr-only button paints a 36px phantom row.
    root.querySelectorAll('.pt-sr-only').forEach(el => {
      if (!screenReaderOnly(el)) {
        const r = box(el);
        flag('sr-only-leak', describe(el), { width: Math.round(r.width), height: Math.round(r.height) });
      }
    });

    // C2 — The switch is an intrinsic dense 36x20 control (promoted from the
    // old 44x26 iOS pill). Even inside a stretchy parent it must keep its
    // geometry; the old tall/wide bounds are now defects.
    root.querySelectorAll('.pt-switch').forEach(el => {
      const r = box(el);
      if (r.width > 44 || r.width < 32 || r.height < 18 || r.height > 24) {
        flag('switch-intrinsic-geometry', describe(el), { width: Math.round(r.width), height: Math.round(r.height) });
      }
    });

    // C3 — The thumb stays fully inside the track.
    root.querySelectorAll('.pt-switch').forEach(track => {
      const tr = box(track);
      track.querySelectorAll('.pt-switch-thumb').forEach(thumb => {
        const h = box(thumb);
        if (h.left < tr.left - 1 || h.right > tr.right + 1 || h.top < tr.top - 1 || h.bottom > tr.bottom + 1) {
          flag('switch-thumb-outside-track', describe(track));
        }
      });
    });

    // C4 — One-line corner text never wraps.
    root.querySelectorAll('.pt-character-count').forEach(el => {
      if (visible(el) && el.scrollHeight > el.clientHeight + 2) {
        flag('counter-text-wraps', describe(el), { text: el.textContent.trim() });
      }
    });

    // C5 — The character counter sits on its own row below the textarea and
    // never collides with the native resize grip.
    root.querySelectorAll('.pt-character-count').forEach(el => {
      const frame = el.closest('.pt-field-frame');
      const ta = frame && frame.querySelector('textarea');
      if (ta && visible(el)) {
        const tr = box(ta); const cr = box(el);
        if (cr.top < tr.bottom - 8) flag('counter-grip-collision', describe(el));
      }
    });

    // C6 — Buttons embedded in a field frame (clear, search submit) stay
    // visually inside the frame instead of forming a second attached box.
    root.querySelectorAll('.pt-field-frame').forEach(frame => {
      const fr = box(frame);
      frame.querySelectorAll('button').forEach(btn => {
        if (!visible(btn)) return;
        const r = box(btn);
        if (r.right > fr.right + 1 || r.left < fr.left - 1 || r.bottom > fr.bottom + 1 || r.top < fr.top - 1) {
          flag('control-outside-frame', describe(btn));
        }
      });
    });

    // Quick editing covers the retained text slot without changing its box.
    root.querySelectorAll('.ptc-chat-text[data-editing=true]').forEach(editor => {
      const slot = editor.querySelector('.ptc-chat-text__slot');
      const frame = editor.querySelector('.pt-field-frame[data-framing=inline-edit]');
      if (!slot || !frame || !visible(editor)) return;
      const sr = box(slot), fr = box(frame);
      if (Math.abs(sr.width - fr.width) > 1 || Math.abs(sr.height - fr.height) > 1
        || Math.abs(sr.left - fr.left) > 1 || Math.abs(sr.top - fr.top) > 1) {
        flag('quick-edit-changes-text-slot', describe(editor));
      }
      const input = frame.querySelector('input,textarea');
      if (input && (cs(input).fontSize !== cs(slot).fontSize
        || cs(input).fontWeight !== cs(slot).fontWeight)) {
        flag('quick-edit-changes-typography', describe(editor));
      }
    });

    // C7 — Compact hit-target floor. WCAG 2.5.8 AA minimum is 24 CSS px;
    // coarse-pointer contexts raise it to 44 via CSS. Inline text buttons
    // (breadcrumb/link-as-action) are prose, not tap targets, and exempt.
    const TARGET_SELECTOR = [
      '.pt-button', '.pt-switch', '.pt-check-label', '.pt-select-trigger', '.pt-file-button', '.pt-dropzone',
      // increment 12-14 social controls
      '.sk-composer-tool', '.sk-msg-action', '.sk-react-emoji', '.sk-emoji-cell',
      '.sk-draft-op', '.sk-voice-toggle', '.sk-voice-rec-cancel', '.sk-voice-rec-finish',
      '.sk-voice-send', '.sk-voice-discard', '.sk-call-ctl', '.sk-msg-image', '.sk-file-chip',
      '.sk-chat-back', '.sk-contact-back',
    ].join(',');
    root.querySelectorAll(TARGET_SELECTOR).forEach(el => {
      if (!visible(el) || screenReaderOnly(el) || el.matches('[data-emphasis="inline"]')) return;
      const r = box(el);
      if (r.width > 0 && r.height > 0 && r.height < 24) {
        flag('hit-target-too-small', describe(el), { height: Math.round(r.height) });
      }
    });

    // Compact navigation paint must not grow with its touch target.
    root.querySelectorAll('.pt-segmented[data-appearance="navigation"]').forEach(group => {
      if (!visible(group)) return;
      const islandHeight = parseFloat(getComputedStyle(group, '::before').height);
      if (Math.abs(islandHeight - 36) > 1) flag('navigation-tab-island-height', describe(group), { height: islandHeight });
      group.querySelectorAll(':scope > .pt-button').forEach(button => {
        const content = button.querySelector(':scope > .pt-button-content');
        if (!content) return;
        const target = box(button);
        if (target.height < 44 || target.width < 44) flag('navigation-tab-touch-target', describe(button), { width: target.width, height: target.height });
        if (Math.abs(box(content).height - 28) > 1) flag('navigation-tab-paint-height', describe(button), { height: box(content).height });
      });
    });

    // Search replaces navigation without thickening its visible frame.
    root.querySelectorAll('.pt-field-frame[data-appearance="search"][data-framing="navigation"]').forEach(frame => {
      if (!visible(frame)) return;
      const height = parseFloat(getComputedStyle(frame, '::before').height);
      if (Math.abs(height - 28) > 1) flag('navigation-search-paint-height', describe(frame), { height });
      const input = frame.querySelector('input');
      if (input && box(input).height < 44) flag('navigation-search-input-target', describe(input), { height: box(input).height });
      if (input) {
        const style = cs(input);
        const scale = style.transform === 'none' ? 1 : new DOMMatrixReadOnly(style.transform).a;
        const renderedSize = parseFloat(style.fontSize) * scale;
        const renderedLine = parseFloat(style.lineHeight) * scale;
        if (Math.abs(renderedSize - 14) > .1 || Math.abs(renderedLine - 21) > .1
            || style.fontWeight !== '400' || style.fontFamily !== cs(frame).fontFamily) {
          flag('navigation-search-typography', describe(input), { renderedSize, renderedLine, weight: style.fontWeight });
        }
        const cancel = frame.parentElement?.parentElement?.querySelector('button[data-action-id$="cancel"],button[data-action-id$="search-close"]');
        if (cancel && (cs(cancel).fontFamily !== style.fontFamily
            || cs(cancel).fontWeight !== style.fontWeight || Math.abs(parseFloat(cs(cancel).fontSize) - renderedSize) > .1)) {
          flag('navigation-search-action-typography', describe(cancel));
        }
      }
      if (frame.matches(':focus-within') && cs(frame).boxShadow !== 'none') flag('navigation-search-double-focus', describe(frame));
    });

    // Short action menus derive their width from content, not a fixed floor.
    root.querySelectorAll('.pt-menu[data-menu-sizing="content"]').forEach(menu => {
      if (!visible(menu)) return;
      const style = cs(menu);
      const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      const widths = [...menu.querySelectorAll('.pt-menu-item')].filter(visible).map(item => {
        const content = item.querySelector(':scope > .pt-button-content');
        const s = cs(item);
        return (content ? box(content).width : 0) + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight)
          + parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth);
      });
      if (!widths.length) return;
      const required = Math.max(parseFloat(style.getPropertyValue('--pt-menu-anchor-width')) || 0, ...widths) + inset;
      if (box(menu).width > required + 2) flag('menu-empty-width', describe(menu), { width: box(menu).width, required });
    });

    // Mobile writing docks keep one rounded frame without inflating actions.
    root.querySelectorAll('.ptc-mobile-agent-composer > .pt-field-frame').forEach(frame => {
      if (!visible(frame)) return;
      const style = cs(frame);
      const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
      if (corners.some(value => Math.abs(parseFloat(value) - 16) > 1)) flag('mobile-composer-corner-radius', describe(frame), { corners });
      const send = frame.querySelector('[data-action-id="agent.send"],[data-action-id="agent.stop"]');
      if (send && parseFloat(cs(send).borderTopLeftRadius) >= box(send).width / 2)
        flag('mobile-composer-circular-action', describe(send));
      if (frame.querySelector('[aria-label="请求用途"]'))
        flag('mobile-composer-internal-input-mode', describe(frame));
    });

    // Scoped stop choices are portaled, but remain owned by the actual stop icon.
    if (root.querySelector('[data-mobile-agent-surface]') || root.matches('[data-mobile-agent-surface]')) {
      document.querySelectorAll('.ptc-mobile-agent-stop-popover').forEach(el => {
        if (!visible(el)) return;
        const owner = [...root.querySelectorAll('[data-action-id="agent.stop"]')].find(visible);
        const r = box(el), o = owner && box(owner);
        if (!o || Math.abs(o.top - r.bottom - 8) > 1 || o.left < r.left - 1 || o.right > r.right + 1)
          flag('mobile-stop-detached-from-owner', describe(el));
        if (el.querySelectorAll('button').length !== 2
          || !el.querySelector('[data-action-id="agent.stop.current"]')
          || !el.querySelector('[data-action-id="agent.stop.all"]'))
          flag('mobile-stop-scope-choices', describe(el));
      });
    }

    // Pending requests share the opaque reading plane beside the writing dock.
    root.querySelectorAll('[data-mobile-agent-queue]').forEach(queue => {
      if (!visible(queue)) return;
      const frame = queue.parentElement.querySelector(':scope > .pt-field-frame');
      if (!frame || !visible(frame)) return;
      const q = box(queue), f = box(frame), style = cs(queue);
      const gap = f.top - q.bottom;
      if (Math.abs(gap - 8) > 1 || Math.abs(q.left - f.left) > 1 || Math.abs(q.right - f.right) > 1)
        flag('mobile-queue-writing-boundary', describe(queue), { gap, queueLeft: q.left, frameLeft: f.left, queueRight: q.right, frameRight: f.right });
      if (['borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth'].some(p => parseFloat(style[p]))
        || style.boxShadow !== 'none' || colorAlpha(style.backgroundColor) < 1)
        flag('mobile-queue-added-card', describe(queue));
      const rail = queue.querySelector('.ptc-mobile-agent-queue-rail');
      const list = queue.querySelector('.ptc-mobile-agent-queue-list');
      if (!rail || (list && box(rail).top < box(list).bottom - 1))
        flag('mobile-queue-controls-lower-rail', describe(queue));
      if (queue.querySelector('.ptc-mobile-agent-queue-header'))
        flag('mobile-queue-repeated-heading', describe(queue));
      const rows = [...queue.querySelectorAll('[data-reorder-item]')];
      rows.forEach((row, index) => {
        if (!visible(row)) return;
        const r = box(row), previous = index && box(rows[index - 1]);
        if (Math.abs(r.height - 44) > 1 || (previous && Math.abs(r.top - previous.bottom) > 1))
          flag('mobile-queue-row-density', describe(row), { height: r.height, gap: previous ? r.top - previous.bottom : 0 });
        const text = row.querySelector('[data-queue-request]');
        const input = frame.querySelector('textarea');
        if (text && input) {
          const textStart = box(text).left + parseFloat(cs(text).paddingLeft);
          const inputStart = box(input).left + parseFloat(cs(input).paddingLeft);
          // A keyboard-visible drag handle may precede the reading column.
          const handle = row.querySelector('.pt-reorder-handle');
          if ((!handle || screenReaderOnly(handle)) && Math.abs(textStart - inputStart) > 1)
            flag('mobile-queue-text-alignment', describe(text), { textStart, inputStart });
        }
      });
      for (const group of queue.querySelectorAll('.pt-reorder-actions,.ptc-mobile-agent-queue-rail')) {
        const actions = [...group.querySelectorAll(':scope > .pt-icon-button')].filter(visible);
        actions.forEach((action, index) => {
          const r = box(action), previous = index && box(actions[index - 1]);
          if (colorAlpha(cs(action).backgroundColor) > 0)
            flag('mobile-queue-action-plate', describe(action));
          if (r.width < 44 || r.height < 44) flag('mobile-queue-action-touch-target', describe(action));
          if (previous && Math.abs(r.left - previous.right) > 1)
            flag('mobile-queue-action-group-gap', describe(group), { gap: r.left - previous.right });
        });
        if (group.classList.contains('pt-reorder-actions') && actions.length === 2) {
          const icons = actions.map(action => action.querySelector('.pt-button-content > svg'));
          if (icons.every(Boolean) && Math.abs(box(icons[1]).left - box(icons[0]).right - 16) > 1)
            flag('mobile-queue-action-glyph-gap', describe(group), { gap: box(icons[1]).left - box(icons[0]).right });
        }
      }
    });

    root.querySelectorAll('.pt-icon-button[data-appearance=composer][data-density=compact]').forEach(action => {
      if (!visible(action)) return;
      const paint = action.querySelector(':scope > .pt-button-content');
      if (box(action).width < 44 || box(action).height < 44)
        flag('compact-composer-touch-target', describe(action), { bounds: box(action) });
      if (!paint || Math.abs(box(paint).width - 28) > 1 || Math.abs(box(paint).height - 28) > 1)
        flag('compact-composer-painted-size', describe(action), { bounds: paint && box(paint) });
      if (parseFloat(cs(action).borderLeftWidth) > 0 || cs(action).backgroundColor !== 'rgba(0, 0, 0, 0)')
        flag('compact-composer-painted-hot-area', describe(action));
      if (paint && action.dataset.emphasis === 'primary' && action.getAttribute('aria-disabled') !== 'true') {
        // Resolve the token through a temporary standard element to compare browser color serialization.
        const probe = document.createElement('span');
        probe.style.color = 'var(--pt-accent)';
        action.append(probe);
        const accent = cs(probe).color;
        probe.remove();
        if (cs(paint).backgroundColor !== accent) flag('compact-composer-send-accent', describe(action));
      }
    });

    const mobileNavBars = [...(root.matches('.pt-mobile-navbar') ? [root] : []),
      ...root.querySelectorAll('.pt-mobile-navbar')];
    mobileNavBars.forEach(header => {
      if (!visible(header)) return;
      const h = box(header), title = header.querySelector('.pt-mobile-navbar-title');
      const expectedHeight = header.dataset.density === 'comfortable' ? 52 : 44;
      if (Math.abs(h.height - expectedHeight) > 1)
        flag('mobile-navbar-height', describe(header), { height: h.height, expectedHeight });
      const back = header.querySelector('[data-action-id="mobile.nav.back"]');
      if (back && (Math.abs(box(back).left - h.left - 4) > 1
        || Math.abs(box(back).top - h.top - (expectedHeight - 44) / 2) > 1))
        flag('mobile-navbar-back-position', describe(back));
      header.querySelectorAll('.pt-button').forEach(control => {
        if (box(control).height !== 44 || box(control).width < 44)
          flag('mobile-navbar-touch-target', describe(control));
      });
      if (title && (cs(title).fontSize !== cs(title).getPropertyValue('--pt-type-body-size').trim()
        || cs(title).fontWeight !== cs(title).getPropertyValue('--pt-type-strong').trim()))
        flag('mobile-navbar-title-type', describe(title));
      if (title && header.dataset.titleAlign === 'center') {
        const t = box(title);
        if (cs(title).textAlign !== 'center' || Math.abs((t.left + t.right - h.left - h.right) / 2) > 1)
          flag('mobile-navbar-title-center', describe(title));
      }
    });
    mobileNavBars.filter(header => header.dataset.titleAlign === 'start').forEach(header => {
      if (!visible(header)) return;
      const title = header.querySelector('.pt-mobile-navbar-title');
      if (title && !['start','left'].includes(cs(title).textAlign))
        flag('mobile-reading-title-alignment', describe(title));
      if (cs(header).opacity !== '1') flag('mobile-reading-header-content-opacity', describe(header));
      const primary = header.querySelector('.ptc-mobile-agent-location strong');
      const secondary = header.querySelector('.ptc-mobile-agent-location small');
      if (primary && secondary && Math.abs(box(primary).left - box(secondary).left) > 1)
        flag('mobile-reading-title-lines', describe(title));
      if (header.dataset.appearance === 'translucent'
        && CSS.supports('backdrop-filter','blur(1px)')
        && !matchMedia('(prefers-reduced-transparency: reduce)').matches) {
        const alpha = colorAlpha(cs(header).backgroundColor);
        if (alpha <= 0 || alpha >= 1 || cs(header).backdropFilter === 'none')
          flag('mobile-reading-header-translucency', describe(header));
      }
    });
    mobileNavBars.filter(header => header.dataset.density === 'compact'
      && header.closest('.ptc-mobile-agent-reading')).forEach(header => {
      if (!visible(header)) return;
      const region = header.closest('.ptc-mobile-agent-reading');
      const back = header.querySelector('[data-action-id="mobile.nav.back"]');
      const more = header.querySelector('[data-action-id="agent.more"]');
      const h = box(header), r = box(region);
      if (Math.abs(h.height - 44) > 1) flag('mobile-compact-navbar-height', describe(header), { height: h.height });
      if (Math.abs(h.left - r.left) > 1 || Math.abs(h.right - r.right) > 1)
        flag('mobile-compact-navbar-width', describe(header));
      if (back && Math.abs(box(back).left - r.left - 4) > 1)
        flag('mobile-compact-navbar-back-inset', describe(back));
      if (more && Math.abs(r.right - box(more).right - 4) > 1)
        flag('mobile-compact-navbar-menu-inset', describe(more));
    });

    root.querySelectorAll('.ptc-mobile-agent-composer-actions').forEach(row => {
      if (!visible(row)) return;
      const model = row.querySelector('.pt-composer-model-trigger');
      const action = row.querySelector('[data-action-id="agent.send"],[data-action-id="agent.stop"]');
      const arrow = model?.querySelector('.pt-button-content > svg:last-child');
      const paint = action?.querySelector('.pt-button-content');
      if (!model || !action || !arrow || !paint) return;
      const gap = box(paint).left - box(arrow).right;
      if (gap < 0 || gap > 12) flag('mobile-composer-model-send-gap', describe(model), { gap });
      if (Math.abs(box(action).left - box(model).right) > 1)
        flag('mobile-composer-model-send-target-gap', describe(model));
    });

    root.querySelectorAll('.ptc-mobile-agent-search-hint').forEach(hint => {
      if (!visible(hint)) return;
      if (hint.parentElement.querySelector('svg,h1,h2,h3'))
        flag('mobile-search-repeated-introduction', describe(hint));
      if (parseFloat(cs(hint).fontSize) !== 12) flag('mobile-search-hint-hierarchy', describe(hint));
    });
    root.querySelectorAll('.ptc-mobile-agent-search-empty').forEach(empty => {
      if (!visible(empty)) return;
      const subjects = [
        empty.querySelector('.ptc-mobile-agent-search-empty-title'),
        empty.querySelector('.ptc-mobile-agent-search-empty-detail'),
        empty.querySelector('[data-action-id="agent.search.clear"]'),
      ].filter(Boolean);
      const centers = subjects.map(el => box(el).left + box(el).width / 2);
      if (centers.length === 3 && Math.max(...centers) - Math.min(...centers) > 1)
        flag('mobile-search-empty-alignment', describe(empty));
    });

    // C8 — Nothing renders beyond a card's horizontal bounds (the page-level
    // overflow gate already covers the board; this catches per-card escape).
    root.querySelectorAll('.cf-card,.pt-card').forEach(card => {
      const cr = box(card);
      card.querySelectorAll('*').forEach(el => {
        if (el.closest('.pt-overlay-host')) return;
        const s = cs(el);
        if (s.position === 'fixed' || s.position === 'absolute') return;
        const r = box(el);
        if (r.width > 0 && (r.right > cr.right + 1 || r.left < cr.left - 1)) {
          flag('card-horizontal-overflow', describe(el));
        }
      });
    });

    // C9 — Embedded native controls inside rounded hosts must not paint the
    // global square focus outline. The recurring defect: a rounded search/field
    // host wraps a radius-0 native input whose :focus-visible outline (>=2px)
    // renders with square corners. Keyboard focus MUST be shown on the rounded
    // host (:focus-within) or on a control that carries the radius itself.
    const TEXT_INPUTS = "input:not([type]),input[type='text'],input[type='search'],input[type='email'],input[type='url'],input[type='tel'],input[type='password'],textarea,select";
    root.querySelectorAll(TEXT_INPUTS).forEach(el => {
      if (!visible(el) || screenReaderOnly(el)) return;
      const host = el.parentElement?.classList.contains('pt-navigation-search-text')
        ? el.closest('.pt-field-frame') : el.parentElement;
      if (!host) return;
      const ownRadius = parseFloat(cs(el).borderTopLeftRadius) || 0;
      const hostRadius = parseFloat(getComputedStyle(host, host.dataset.framing === 'navigation' ? '::before' : undefined).borderTopLeftRadius) || 0;
      const previouslyFocused = document.activeElement;
      // Inspect focus paint without scrolling the specimen or its ancestors.
      el.focus({ focusVisible: true, preventScroll: true });
      const focused = cs(el);
      const outlineWidth = parseFloat(focused.outlineWidth) || 0;
      // outline-style none means the width is a non-painted residue; only a
      // real stroke (solid/dashed/dotted/...) is a visible square ring.
      const painted = !['none', 'hidden', ''].includes(focused.outlineStyle);
      if (hostRadius >= 8 && ownRadius < 4 && outlineWidth >= 2 && painted) {
        flag('embedded-control-square-focus', describe(el), { outlineWidth, outlineStyle: focused.outlineStyle, hostRadius });
      }
      el.blur();
      if (previouslyFocused && previouslyFocused !== el && previouslyFocused.focus) {
        previouslyFocused.focus({ preventScroll: true });
      }
    });

    // C10 — App-frame chrome zones (icon rail, top bar, side rail) separate by
    // material surfaces + blur, never by hairline border strokes. A border on
    // these zones regresses to the tiled admin-frame seam the owner rejected.
    ['.sk-rail', '.sk-chats'].forEach(sel => {
      root.querySelectorAll(sel).forEach(el => {
        const s = cs(el);
        const widths = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth]
          .map(w => parseFloat(w) || 0);
        if (Math.max(...widths) > 0) {
          flag('chrome-zone-hairline', describe(el), { borderWidths: widths.join('/') });
        }
      });
    });

    // C11 — Buttons must never keep UA chrome. The recurring defect: a custom
    // <button> without border/background/appearance reset inherits the system
    // outset border (and gray face on some engines), producing a stray box.
    root.querySelectorAll('button').forEach(el => {
      if (!visible(el)) return;
      const s = cs(el);
      if (s.borderStyle === 'outset') flag('ua-button-chrome', describe(el));
    });

    // Persistent sheet actions must not inherit the document's scroll/size.
    root.querySelectorAll('.pt-bottom-sheet .pt-sheet-footer').forEach(el => {
      if (!visible(el)) return;
      const sheet = el.closest('.pt-bottom-sheet'), body = sheet.querySelector('.pt-sheet-body');
      const r = box(el), frame = box(sheet);
      if (el.parentElement !== sheet || el.closest('.pt-sheet-body') || cs(el).flexShrink !== '0'
        || r.bottom > frame.bottom + 1 || (body && box(body).bottom > r.top + 1))
        flag('sheet-footer-scroll-or-clipping', describe(el));
    });

    // Attachment menus stay attached to the plus owner as the writing frame grows.
    root.querySelectorAll('.ptc-mobile-agent-attachment-popover').forEach(el => {
      if (!visible(el)) return;
      const trigger = [...root.querySelectorAll('[data-action-id="agent.attach"]')].find(visible);
      if (!trigger || Math.abs(box(trigger).top - box(el).bottom - 8) > 1
        || Math.abs(box(el).left - box(trigger).left) > 1)
        flag('mobile-attachment-detached-from-owner', describe(el));
      if (el.querySelector('h1,h2,h3,.pt-sheet-title') || el.querySelectorAll('button').length !== 3)
        flag('mobile-attachment-extra-chrome', describe(el));
      if (!matchMedia('(prefers-reduced-transparency: reduce)').matches
        && CSS.supports('backdrop-filter','blur(1px)')) {
        const alpha = colorAlpha(cs(el).backgroundColor);
        if (alpha <= 0 || alpha >= 1 || cs(el).backdropFilter === 'none' || cs(el).opacity !== '1')
          flag('mobile-attachment-glass-material', describe(el));
      }
    });

    // C12 — No dead affordances in the app frame: every element styled/named
    // as interactive (rail icons, stacked avatars, conversation rows, moment
    // actions, increment 12-14 chat controls) must be a real control
    // (button/a/input itself or nested inside one), or expose role=button
    // with a tabindex. A clickable-looking span silently swallows clicks.
    const AFFORDANCE_SELECTOR = [
      '.sk-rail-icon', '.sk-stack-item', '.sk-stack-more',
      '.sk-chat', '.sk-moment-action',
      '.sk-msg-action', '.sk-react-emoji', '.sk-emoji-cell', '.sk-composer-tool',
      '.sk-draft-op', '.sk-voice-toggle', '.sk-call-ctl', '.sk-msg-image',
      '.sk-file-chip', '.sk-thread-entry', '.sk-side-thumb',
    ].join(',');
    root.querySelectorAll(AFFORDANCE_SELECTOR).forEach(el => {
      const tag = el.tagName.toLowerCase();
      const nativeControl = tag === 'button' || tag === 'a' || tag === 'input' || tag === 'textarea' || tag === 'select';
      const wrapped = !!el.closest('button,a,input,textarea,select');
      const a11yControl = el.getAttribute('role') === 'button' && el.hasAttribute('tabindex');
      if (!(nativeControl || wrapped || a11yControl)) {
        flag('dead-affordance-not-a-control', describe(el));
      }
    });

    // C13 — The keyboard focus indicator must be instant. When the focus ring
    // is painted via box-shadow (north-star fields use :focus-within shadows),
    // a non-zero box-shadow transition delays the ring and makes its
    // immediately-read computed value interpolate at zero spread/alpha. Only
    // fields whose ring channel is box-shadow are scoped here; outline-ring
    // controls may transition other properties.
    root.querySelectorAll('.sf-field').forEach(el => {
      const s = cs(el);
      const durations = (s.transitionDuration || '').split(',').map(d => parseFloat(d) || 0);
      const props = (s.transitionProperty || '').split(',').map(p => p.trim());
      const shadowAnimates = props.some((p, i) => (p === 'box-shadow' || p === 'all') && (durations[i] ?? durations[0]) > 0);
      if (shadowAnimates) flag('focus-ring-transitioned', describe(el), { transitionProperty: s.transitionProperty, transitionDuration: s.transitionDuration });
    });

    // C14 — Floating overlays that sit above a busy surface must paint
    // opaquely. The recurring defect: translucent card tokens let the stream
    // and composer bleed through side sheets and the hover action bar.
    ['.sk-side-sheet', '.sk-msg-actions-bar'].forEach(sel => {
      root.querySelectorAll(sel).forEach(el => {
        const alpha = colorAlpha(cs(el).backgroundColor);
        if (alpha < 0.98) flag('translucent-overlay', describe(el), { backgroundColor: cs(el).backgroundColor });
      });
    });

    // C15 — An icon-only button (no text content) must expose an accessible
    // name; an unlabeled glyph is unannounced by screen readers and silently
    // breaks keyboard understanding of the surface.
    root.querySelectorAll('button').forEach(el => {
      if (!visible(el) || screenReaderOnly(el)) return;
      const hasText = (el.textContent || '').trim().length > 0;
      if (hasText) return;
      const named = (el.getAttribute('aria-label') || '').trim()
        || el.hasAttribute('aria-labelledby')
        || (el.getAttribute('title') || '').trim();
      const hasGlyph = !!el.querySelector('svg,img,[class*="avatar"]');
      if (hasGlyph && !named) flag('icon-button-unlabeled', describe(el));
    });

    // C16 — Scrollbars are quiet infrastructure, never UA admin chrome.
    // Every scrolling surface inside the frame must opt into the thin
    // grammar: a <=10px gutter with a transparent track and a low-alpha
    // thumb. The recurring defect was the default thick solid gray bar
    // painting beside the contact list ("可以跑火车了").
    // One grammar across TWO scopes: product surfaces inside .sk-theme and
    // the harness preview host (.prototype-portal-preview-body), which is an
    // ancestor of .sk-shell and therefore invisible to root.querySelectorAll —
    // it previously kept the UA-default thick gutter.
    const quietScrollbarOn = el => {
      const s = cs(el);
      if (!['auto', 'scroll'].includes(s.overflowY) && !['auto', 'scroll'].includes(s.overflowX)) return;
      const bar = getComputedStyle(el, '::-webkit-scrollbar');
      const gutter = parseFloat(bar.width) || 0;
      if (gutter > 10) flag('loud-scrollbar-gutter', describe(el), { width: bar.width });
      const track = getComputedStyle(el, '::-webkit-scrollbar-track');
      const trackAlpha = colorAlpha(track.backgroundColor);
      if (trackAlpha > 0.05) flag('painted-scrollbar-track', describe(el), { track: track.backgroundColor });
      const thumb = getComputedStyle(el, '::-webkit-scrollbar-thumb');
      const thumbAlpha = colorAlpha(thumb.backgroundColor);
      if (thumbAlpha > 0.4) flag('loud-scrollbar-thumb', describe(el), { thumb: thumb.backgroundColor, alpha: thumbAlpha });
      if (el.dataset.scrollbarVisibility === 'activity') {
        if (el.dataset.scrollbarGutter === 'symmetric'
          && !CSS.supports('font', '-apple-system-body') && s.scrollbarGutter !== 'stable both-edges')
          flag('scrollbar-gutter-not-symmetric', describe(el), { gutter: s.scrollbarGutter });
        if (el.dataset.scrollbarActive !== 'true' && thumbAlpha > 0.01)
          flag('idle-scrollbar-painted', describe(el), { thumb: thumb.backgroundColor });
        if (CSS.supports('selector(::-webkit-scrollbar)') && (s.scrollbarWidth !== 'auto' || s.scrollbarColor !== 'auto'))
          flag('activity-scrollbar-skin-overridden', describe(el), { width: s.scrollbarWidth, color: s.scrollbarColor });
      }
    };
    root.querySelectorAll('*').forEach(el => {
      if (el.closest('.sk-theme')) quietScrollbarOn(el);
    });
    document.querySelectorAll('.prototype-portal-preview-body').forEach(quietScrollbarOn);
    root.querySelectorAll('[data-conversation-row]').forEach(row => {
      const rail = row.querySelector('.ptc-conversation-actions');
      if (rail && row.getBoundingClientRect().right - rail.getBoundingClientRect().right < 7.5)
        flag('conversation-row-end-inset-missing', describe(row));
      row.querySelectorAll('.pt-button[data-emphasis=quiet]').forEach(button => {
        if (visible(button) && colorAlpha(cs(button).backgroundColor) > 0.01)
          flag('conversation-row-fragmented-background', describe(button));
      });
    });
    root.querySelectorAll('[data-pt-workbench-rail].pt-conversation-tools').forEach(el => {
      const s = cs(el);
      if (parseFloat(s.top) !== 16 || parseFloat(s.right) !== 16 || parseFloat(s.paddingTop) !== 4
        || parseFloat(s.borderRadius) !== parseFloat(s.getPropertyValue('--pt-radius-lg'))
        || s.boxShadow === 'none' || colorAlpha(s.backgroundColor) === 0)
        flag('conversation-tools-not-floating', describe(el), { top: s.top, right: s.right, padding: s.padding, radius: s.borderRadius, shadow: s.boxShadow });
    });

    // C17 — A floating layer (menu/popover/tooltip) is portaled OUTSIDE the
    // app frame (.sk-shell), so viewport clamping alone let a menu opened near
    // the rail paint over the outer page. Its rect must stay within the frame
    // that clips its anchor. Dialogs/drawers are modal centering layers that
    // may cover the viewport, so they are intentionally excluded.
    (() => {
      const frame = document.querySelector('.sk-shell');
      if (!frame) return;
      const f = box(frame), gap = 4;
      document.querySelectorAll('.pt-overlay.pt-menu,.pt-overlay.pt-popover,.pt-overlay.pt-tooltip')
        .forEach(el => {
          if (!visible(el)) return;
          const r = box(el);
          if (r.left < f.left - gap || r.right > f.right + gap
            || r.top < f.top - gap || r.bottom > f.bottom + gap) {
            flag('overlay-escapes-frame', describe(el), {
              overlay: [r.left, r.top, r.right, r.bottom].map(n => Math.round(n)).join(','),
              frame: [f.left, f.top, f.right, f.bottom].map(n => Math.round(n)).join(','),
            });
          }
        });
    })();

    // Avatar editing reveals intent without adding resting chrome or changing
    // the identity tile. Busy upload feedback is a separate, visible state.
    root.querySelectorAll('.pt-avatar-edit').forEach(el => {
      const action = el.querySelector(':scope > .pt-avatar-edit-action');
      if (!action || el.dataset.busy === 'true') return;
      const engaged = el.matches(':focus-within,:active')
        || (matchMedia('(hover:hover)').matches && el.matches(':hover'));
      const opacity = Number(getComputedStyle(action).opacity);
      if (!engaged && opacity > 0.01) flag('avatar-edit-visible-at-rest', describe(el), { opacity });
      if (getComputedStyle(action).position !== 'absolute') flag('avatar-edit-shifts-layout', describe(el));
    });

    // C18 — A ghost Select inside a flat settings row is a quiet action: at
    // rest (closed, not hovered) it paints no fill and no visible border.
    // Only hover/open may raise the neutral well. A painted resting box is the
    // bordered-SaaS-input look the ghost variant exists to remove.
    root.querySelectorAll('.pt-select[data-appearance=ghost] .pt-select-trigger').forEach(el => {
      if (!visible(el) || el.getAttribute('aria-expanded') === 'true') return;
      const s = cs(el);
      if (s.hovered) return;
      const bgAlpha = colorAlpha(s.backgroundColor);
      const borderWidth = parseFloat(s.borderTopWidth) || 0;
      const borderAlpha = colorAlpha(s.borderTopColor);
      if (bgAlpha > 0.02 || (borderWidth > 0 && borderAlpha > 0.05)) {
        flag('ghost-select-painted-at-rest', describe(el),
          { bg: s.backgroundColor, borderWidth, border: s.borderTopColor });
      }
    });

    // C19 — Floating surfaces must carry the single surface-in motion contract
    // (opacity + settle), never appear instantly or each define their own
    // transition. Assert the stylesheet actually defines the keyframes and the
    // popover/menu/dialog/drawer rules consume it — a presentational claim
    // must exist in shipped CSS, not only in the token file.
    (() => {
      let hasKeyframes = false, consumesMotion = false;
      for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try { rules = sheet.cssRules; } catch (error) { continue; }
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          if (rule.type === 7 && rule.name === 'pt-surface-in') hasKeyframes = true;
          const text = rule.cssText || '';
          if (/\\.pt-overlay\\.pt-(popover|menu|dialog|drawer)/.test(text) && /pt-surface-in/.test(text)) {
            consumesMotion = true;
          }
        }
      }
      if (!hasKeyframes || !consumesMotion) {
        flag('overlay-surface-in-missing', 'styles.css', { hasKeyframes, consumesMotion });
      }
    })();

    // C20 — Pine-on-neutral glass discipline: the glass skin's container is a
    // flat NEUTRAL paper floor (channel spread tight), never a green canvas,
    // and the ambient color glow must stay flattened to none. Frosted
    // translucency lives on card surfaces; hue is reserved for pine accents.
    (() => {
      const skin = document.querySelector('.sk-theme.sk-skin-glass');
      if (!skin) return;
      const vars = getComputedStyle(skin);
      const parse = (value) => {
        const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
        if (hex) {
          const d = hex[1];
          return [0, 2, 4].map(i => parseInt(d.slice(i, i + 2), 16));
        }
        const rgb = value.match(/rgba?\\(\\s*([\\d.]+)[\\s,]+([\\d.]+)[\\s,]+([\\d.]+)/);
        return rgb ? rgb.slice(1, 4).map(Number) : null;
      };
      const canvas = parse(vars.getPropertyValue('--sk-canvas'));
      if (canvas) {
        const spread = Math.max(...canvas) - Math.min(...canvas);
        if (spread > 12) {
          flag('glass-canvas-tinted', '.sk-skin-glass --sk-canvas', { canvas: vars.getPropertyValue('--sk-canvas'), spread });
        }
      }
      if (vars.getPropertyValue('--sk-shell-glow').trim() !== 'none') {
        flag('glass-glow-not-flat', '.sk-skin-glass --sk-shell-glow', { glow: vars.getPropertyValue('--sk-shell-glow') });
      }
    })();

    // C21 — Spatial rotation on the moments scope sub-bar: under squeeze the
    // peer controls must NOT wrap. The scope group is a single-line scrollable
    // island (library primitive), driven by a CONTAINER query on the frame
    // width (not the viewport). The old redundant hint text must be gone.
    const subbar = document.querySelector('.sk-moments-subbar');
    if (subbar) {
      if (document.querySelector('.sk-moments-hint')) {
        flag('moments-scope-hint-present', '.sk-moments-hint', {});
      }
      if (cs(subbar).flexWrap !== 'nowrap') {
        flag('moments-subbar-wraps', '.sk-moments-subbar', { flexWrap: cs(subbar).flexWrap });
      }
      const island = subbar.querySelector('.sk-scope-island');
      if (!island || island.getAttribute('data-scrollable') === null) {
        flag('moments-scope-island-missing', '.sk-scope-island[data-scrollable]', {});
      }
      const moments = document.querySelector('.sk-moments');
      if (moments && cs(moments).containerType !== 'inline-size') {
        flag('moments-container-missing', '.sk-moments', { containerType: moments ? cs(moments).containerType : null });
      }
      // Shipped CSS must contain both halves of the contract: the library's
      // scrollable island rule and the frame-driven @container collapse.
      let shippedIsland = false, shippedContainer = false;
      for (const sheet of Array.from(document.styleSheets)) {
        let rules;
        try { rules = sheet.cssRules; } catch (error) { continue; }
        if (!rules) continue;
        const walkRules = (list) => {
          for (const rule of Array.from(list)) {
            const text = rule.cssText || '';
            if (text.includes('[data-scrollable]')) shippedIsland = true;
            if (text.includes('@container') && text.includes('sk-scope-wrap')) shippedContainer = true;
            if (rule.cssRules) walkRules(rule.cssRules);
          }
        };
        walkRules(rules);
      }
      if (!shippedIsland) flag('scrollable-island-css-missing', 'styles.css [data-scrollable]', {});
      if (!shippedContainer) flag('moments-container-css-missing', 'moments.css @container', {});
    }

    // C22 — Settings grouped-card language (Trae parity): titled white cards
    // open immediately under the rail (the active rail item is the subject);
    // there is NO article-style page heading. Cards separate by whitespace,
    // never a flat full-bleed hairline document or a cold SaaS grey floor.
    const settingsSurface = document.querySelector('.sk-settings');
    if (settingsSurface) {
      if (settingsSurface.querySelector('.sk-settings-card,.sk-settings-section-head,.sk-settings-row')) {
        flag('settings-private-layout-owner', '.sk-settings', {});
      }
      for (const body of settingsSurface.querySelectorAll('.pt-list-body')) {
        if (!visible(body)) continue;
        if (body.querySelector('.pt-list-body')) flag('settings-nested-well', describe(body));
        for (const toolbar of body.querySelectorAll('.pt-list-toolbar')) {
          if (toolbar.parentElement !== body) flag('settings-detached-toolbar', describe(toolbar));
        }
        const bodyBox = box(body), bodyStyle = cs(body);
        const endInset = parseFloat(bodyStyle.getPropertyValue('--pt-list-row-y')) || 7;
        for (const control of body.querySelectorAll('.pt-button,.pt-icon-button,.pt-field-frame,.pt-select-trigger,.pt-switch-track')) {
          if (!visible(control) || control.closest('.pt-list-body') !== body) continue;
          const style = cs(control);
          const painted = colorAlpha(style.backgroundColor) > 0
            || ['Top', 'Right', 'Bottom', 'Left'].some(edge =>
              parseFloat(style['border' + edge + 'Width']) > 0
              && colorAlpha(style['border' + edge + 'Color']) > 0);
          if (!painted) continue;
          const endGap = bodyBox.bottom - parseFloat(bodyStyle.borderBottomWidth) - box(control).bottom;
          if (endGap < endInset - .5)
            flag('settings-control-card-edge', describe(control), { endGap, required: endInset });
        }
      }
      if (settingsSurface.querySelector('.sk-settings-pagehead, .sk-settings-scroll > h1')) {
        flag('settings-article-pagehead-present', '.sk-settings-pagehead', {});
      }
      const card = settingsSurface.querySelector('.sk-settings-card, .pt-list-section[data-inset] .pt-list-body');
      if (!card) {
        flag('settings-grouped-card-missing', '.sk-settings-card / [data-inset] .pt-list-body', {});
      } else {
        const bg = cs(card).backgroundColor;
        // Forbidden cold SaaS panel grey.
        if (bg === 'rgb(233, 236, 242)') {
          flag('settings-card-cold-grey', '.sk-settings card', { bg });
        }
      }
      // The old flat-document rule (full-bleed top hairline between every
      // section) must not divide the page. A named danger zone retains its boundary.
      for (const section of Array.from(settingsSurface.querySelectorAll('.sk-settings-section + .sk-settings-section:not(.sk-danger-zone)'))) {
        const top = cs(section).borderTopWidth;
        if (top && top !== '0px') {
          flag('settings-flat-section-hairline', '.sk-settings-section + .sk-settings-section', { top });
          break;
        }
      }
    }

    // Conversation index is strictly 1:1 with requests. A long history is
    // bounded by the rail's own scroll window, while every visual dot keeps
    // the 4px lens; the hit row may be taller for pointer targeting.
    for (const index of document.querySelectorAll('[data-pt-conversation-index]')) {
      if (!visible(index)) continue;
      const rail = index.querySelector('.pt-conversation-index-rail');
      const ticks = index.querySelectorAll('.pt-conversation-index-tick');
      const dots = index.querySelectorAll('.pt-conversation-index-dot');
      if (rail) {
        const railStyle = cs(rail);
        const scrollable = rail.scrollHeight > rail.clientHeight + 1;
        // The lens redesign bounds long histories with an overflow-hidden
        // viewport plus a translated inner track (no scrollTop); that is a
        // valid bounded rail even though overflowY is not auto/scroll.
        const transformTrack = rail.querySelector('.pt-conversation-index-rail-track');
        const boundedByTransform = !!transformTrack
          && ['hidden', 'clip'].includes(railStyle.overflowY);
        if (scrollable && !['auto', 'scroll'].includes(railStyle.overflowY) && !boundedByTransform) {
          flag('conversation-index-rail-unbounded', describe(rail), { overflowY: railStyle.overflowY });
        }
      }
      if (dots.length !== ticks.length) {
        flag('conversation-index-tick-dot-mismatch', describe(index), { ticks: ticks.length, dots: dots.length });
      }
      for (const dot of dots) {
        if (Math.abs(dot.offsetHeight - 4) > .5 || Math.abs(dot.offsetWidth - 4) > .5)
          flag('conversation-index-layout-changing-lens', describe(dot),
            { height: dot.offsetHeight, width: dot.offsetWidth });
      }
    }
    for (const row of document.querySelectorAll('.pt-conversation-index-row')) {
      if (!visible(row)) continue;
      const height = box(row).height;
      const layoutHeight = row.offsetHeight;
      if (!Number.isFinite(height) || !Number.isFinite(layoutHeight) ||
          Math.abs(height - 34) > .5 || Math.abs(layoutHeight - 34) > .5)
        flag('conversation-index-row-height', describe(row), { height, layoutHeight });
    }

    return {
      pass: offenders.length === 0,
      offenders: offenders.slice(0, 30),
      checkedAt: new Date().toISOString(),
    };
  })()`;
}

export async function runCraftBattery(page, rootSelector = '.cf-review') {
  return page.evaluate((source) => {
    // eslint-disable-next-line no-eval
    return eval(source);
  }, craftBatterySource(rootSelector));
}
