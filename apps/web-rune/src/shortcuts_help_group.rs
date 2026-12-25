//! Visual per-group shortcut list of the `ShortcutsHelp` modal in
//! `apps/web/src/components/ShortcutsHelp.tsx` as a Rune island (#165, #261).
//! One `openchat-shortcuts-help-group` instance is mounted per non-empty group
//! section. The React host keeps the modal shell, scrim click, dialog aria,
//! focus tracking/containment/restore, close button, sticky header, section
//! `aria-labelledby`, `data-testid`, the `<h3>` heading fallback, and the
//! `<dl>`/`<dt>`/`<dd>`/`<kbd>` fallback text and testids. The island overlays
//! only the relative `h3` + `dl` content wrapper, sized to its exact seat.
//!
//! Props are strictly `{headingText, rows, seat}`: `headingText` is the
//! host-localized, host-uppercased group heading, `rows` is an array of 1..=12
//! two-element string arrays `[label, keys]` (both host-localized), and `seat`
//! is the exact wrapper height from `shortcutsGroupSeat(headingText, rows)` in
//! `ShortcutsHelp.tsx`, mirrored by `expected_seat` here. No ids, events or
//! credentials cross the boundary. The root is `.a11y_hidden()` with no tab
//! stops, so AT reads the host `<h3>` and `<dl>`.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, Color, El, col, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// Narrowest 320 px viewport: `ps/pe-[max(1rem,safe)]` (32) + card `px-4` (32)
/// + card `border` (2) = 254 pt for the section content column.
pub const CANVAS_WIDTH: f32 = 254.0;
pub const MAX_ROWS: usize = 12;

/// React's `text-xs` (13 px / 17 px line, 600) with `tracking-wide` (0.025em).
pub const HEADING_FONT: TextStyle = TextStyle::new(13.0, 600.0)
    .lh(17.0)
    .tracking(0.325);
/// React's `text-sm` sans label (14 px / 20 px line, 400).
pub const ROW_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
/// Tailwind preflight gives host `<kbd>` the configured monospace family.
pub const KBD_FONT: TextStyle = TextStyle {
    size: 14.0,
    weight: 400.0,
    family: rune::Family::Mono,
    line_height: 20.0,
    tracking: 0.0,
    variations: "",
    features: "",
    optical_size: rune::OpticalSize::Auto,
    italic: false,
};

/// Exact host geometry, mirrored by `shortcutsGroupSeat` in `ShortcutsHelp.tsx`.
pub const HEADING_LINE: f32 = 17.0;
pub const DL_MARGIN: f32 = 8.0;
/// Host `inline-flex` kbd border box: `text-sm` line (20) + `py-0.5` (2 + 2)
/// + `border` (1 + 1) = 26 pt; it drives the flex row height.
pub const ROW_HEIGHT: f32 = 26.0;
pub const ROW_GAP: f32 = 8.0;
pub const COLUMN_GAP: f32 = 12.0;
/// `kbd` padding (`px-1.5` / `py-0.5`) and border (1 pt), matching the host
/// border box: width = monospace keys text + 2 * (6 + 1), height = 20 + 2 * (2 + 1).
pub const KBD_PAD_X: f32 = 6.0;
pub const KBD_PAD_Y: f32 = 2.0;
pub const KBD_BORDER: f32 = 1.0;
pub const KBD_WIDTH_OVERHEAD: f32 = 2.0 * (KBD_PAD_X + KBD_BORDER);
pub const KBD_HEIGHT: f32 = ROW_FONT.line_height + 2.0 * (KBD_PAD_Y + KBD_BORDER);
/// Host `rounded-row` = 8 px, matching Rune's `radius_sm` in `assets/theme.json`.
pub const KBD_RADIUS: f32 = 8.0;

pub const MIN_SEAT: i32 = 51;
pub const MAX_SEAT: i32 = 425;
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

/// Exact host seat formula (`17 + 8 + n*26 + (n-1)*8`), mirrored by
/// `shortcutsGroupSeat` in `ShortcutsHelp.tsx`.
pub const fn expected_seat(rows: usize) -> i32 {
    (HEADING_LINE + DL_MARGIN) as i32
        + rows as i32 * ROW_HEIGHT as i32
        + (rows as i32 - 1) * ROW_GAP as i32
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShortcutsHelpGroupProps {
    /// Host-localized `t(group.label).toUpperCase()`.
    pub heading_text: String,
    /// Host-localized `[t(entry.label), t(entry.keys)]` pairs in host order.
    pub rows: Vec<[String; 2]>,
    /// Exact `h3` + `dl` wrapper height in points.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("shortcuts help group needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("shortcuts help group needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn parse_row(value: &Value, index: usize) -> Result<[String; 2], String> {
    let pair = value
        .as_array()
        .ok_or_else(|| format!("shortcuts help group `rows[{index}]` must be a 2-element array"))?;
    if pair.len() != 2 {
        return Err(format!(
            "shortcuts help group `rows[{index}]` must be a 2-element array"
        ));
    }
    let mut fields = pair.iter();
    let label = fields
        .next()
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            format!("shortcuts help group `rows[{index}][0]` must be a non-empty string")
        })?;
    let keys = fields
        .next()
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            format!("shortcuts help group `rows[{index}][1]` must be a non-empty string")
        })?;
    Ok([label.to_owned(), keys.to_owned()])
}

/// Strictly decodes exactly the three host props, rejecting extra fields,
/// non-array/empty/oversized `rows`, malformed pairs and mismatched seats.
pub fn parse_props(raw: &str) -> Result<ShortcutsHelpGroupProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("shortcuts help group props must be an object".into()),
    };
    let heading_text = required_non_empty(&value, "headingText")?;
    let raw_rows = value
        .get("rows")
        .and_then(Value::as_array)
        .ok_or_else(|| "shortcuts help group `rows` must be an array".to_owned())?;
    if raw_rows.is_empty() || raw_rows.len() > MAX_ROWS {
        return Err(format!(
            "shortcuts help group `rows` must have 1..={MAX_ROWS} entries"
        ));
    }
    let rows = raw_rows
        .iter()
        .enumerate()
        .map(|(index, row)| parse_row(row, index))
        .collect::<Result<Vec<_>, _>>()?;
    let seat = match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            number as i32
        }
        _ => Err(format!(
            "shortcuts help group `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        ))?,
    };
    if fields.len() != 3 {
        return Err("shortcuts help group needs exactly headingText, rows and seat".into());
    }
    let expected = expected_seat(rows.len());
    if seat != expected {
        return Err(format!(
            "shortcuts help group `seat` must match the {}-row layout ({expected})",
            rows.len()
        ));
    }
    Ok(ShortcutsHelpGroupProps {
        heading_text,
        rows,
        seat,
    })
}

pub struct ShortcutsHelpGroupState {
    pub props: ShortcutsHelpGroupProps,
}

impl ShortcutsHelpGroupState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ShortcutsHelpGroupProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ShortcutsHelpGroupProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ShortcutsHelpGroupState,
    props: ShortcutsHelpGroupProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `bg_elevated` dialog card fill.
pub fn fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

/// Opaque `border-subtle` kbd stroke precomposited over `bg_elevated`.
pub fn kbd_border(t: &Tokens) -> Color {
    opaque_over(t.border_subtle(), fill(t))
}

/// Host `text_muted` (2.97:1 light / 4.09:1 dark on `bg_elevated`) darkened
/// toward `text_primary` in 5% steps until it clears AA on `bg_elevated`.
pub fn muted_ink(t: &Tokens) -> Color {
    let bg = fill(t);
    let muted = t.text_muted();
    if t.contrast(muted, bg) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, bg) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

/// Host `text-secondary` label ink (AA on `bg_elevated` in both themes).
pub fn label_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn heading_ink(t: &Tokens) -> Color {
    muted_ink(t)
}

pub fn keys_ink(t: &Tokens) -> Color {
    muted_ink(t)
}

fn kbd_box(
    key: &str,
    keys: String,
    border: Color,
    ink: Color,
    surface: Color,
) -> El {
    el()
        .key(key)
        .h(KBD_HEIGHT)
        .px(KBD_PAD_X + KBD_BORDER)
        .py(KBD_PAD_Y + KBD_BORDER)
        .radius(KBD_RADIUS)
        .border(KBD_BORDER, border)
        .fill(surface)
        .center()
        .shrink_by(0.0)
        .a11y_hidden()
        .child(
            text(keys)
                .key(format!("{key}-text"))
                .font(KBD_FONT)
                .color(ink)
                .a11y_hidden(),
        )
}

fn shortcut_row(
    index: usize,
    label: String,
    keys: String,
    label_color: Color,
    keys_color: Color,
    border: Color,
    surface: Color,
) -> El {
    let key = format!("shortcuts-help-group-row-{index}");
    row()
        .key(&key)
        .w_full()
        .h(ROW_HEIGHT)
        .gap(COLUMN_GAP)
        .justify_between()
        .items_center()
        .a11y_hidden()
        .child(
            text(label)
                .key(format!("{key}-label"))
                .min_w(0.0)
                .truncate()
                .font(ROW_FONT)
                .color(label_color)
                .a11y_hidden(),
        )
        .child(kbd_box(
            &format!("{key}-kbd"),
            keys,
            border,
            keys_color,
            surface,
        ))
}

pub fn view(state: &ShortcutsHelpGroupState, cx: &mut Cx<ShortcutsHelpGroupState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let surface = fill(&t);
    let border = kbd_border(&t);
    let heading_color = heading_ink(&t);
    let label_color = label_ink(&t);
    let keys_color = keys_ink(&t);

    let mut rows = col()
        .key("shortcuts-help-group-rows")
        .w_full()
        .mt(DL_MARGIN)
        .gap(ROW_GAP)
        .a11y_hidden();
    for (index, pair) in p.rows.iter().enumerate() {
        rows = rows.child(shortcut_row(
            index,
            pair[0].clone(),
            pair[1].clone(),
            label_color,
            keys_color,
            border,
            surface,
        ));
    }

    col()
        .key("shortcuts-help-group")
        .test_id("shortcuts-help-group")
        .w_full()
        .h_full()
        .fill(surface)
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("shortcuts-help-group-heading")
                .w_full()
                .h(HEADING_LINE)
                .font(HEADING_FONT)
                .color(heading_color)
                .a11y_hidden(),
        )
        .child(rows)
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ShortcutsHelpGroupState {
    ShortcutsHelpGroupState::from_props(
        parse_props(
            r#"{
                "headingText": "NAVIGATION",
                "rows": [
                    ["Open the command palette", "Ctrl/Cmd + K"],
                    ["Start a new chat", "Shift + N"],
                    ["Move through menus and lists", "Arrow keys / Home / End"],
                    ["Choose the highlighted item", "Enter"]
                ],
                "seat": 153
            }"#,
        )
        .expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_shortcuts_help_group() {
    let p = &demo_state().props;
    rune::run(rune::AppSpec::new(
        "OpenChat Shortcuts Help Group",
        (CANVAS_WIDTH, p.seat as f32),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "shortcuts_help_group_tests.rs"]
mod tests;
