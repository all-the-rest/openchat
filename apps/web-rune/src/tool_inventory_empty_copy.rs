//! Standalone `text-sm text-muted` empty-inventory note of `ToolInventory` on
//! `/apps` as one Rune island (#165, #261). The React host keeps `ToolInventory`
//! props and the `runViewFor` fingerprint check, the `sr-only` `<h3>` and
//! `data-tool-control="refresh:"` button, `ToolReview` diff and pending
//! approvals, `apps-tools-list` with every `ToolPolicyRow`, `ServerTools.tsx`,
//! `ServerList.tsx` and all i18n. Only the static empty note `<p>` is painted
//! here, inside an `aria-hidden` overlay covering that paragraph alone; the 8 pt
//! `gap-2` on both sides keeps the overlay strictly clear of the refresh
//! button / `ToolReview` above and the tools `<ul>` below. When the conservative
//! host estimate exceeds 160 pt, the host keeps the `break-words` DOM copy
//! visible and does not mount the island rather than clipping it.
//!
//! Props are strictly `{emptyText, seat}`: `emptyText` is host-resolved via
//! `t("apps.tools.empty")`, and `seat` is the exact integer from
//! `toolInventoryEmptyCopySeat(emptyText)` in `ToolInventory.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No server name, tool name,
//! fingerprint, diff or callback crosses the boundary. The root is
//! `.a11y_hidden()` with no tab stops, so the host `<p>` remains the sole
//! accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `toolInventoryEmptyCopySeat` in
/// `ToolInventory.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 262 pt tools-panel column
/// (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt `ServerRow` `border` −
/// 24 pt `px-3` = 262 pt; full width through `ServerTools` and `ToolInventory`).
/// Mirrored by `ToolInventory.tsx`. At 18 columns each gets 14.56 pt/col,
/// wider than one full-width 14 px glyph advance (`text-sm`), so CJK and emoji
/// copy cannot be under-seated. ZWJ emoji sequences count their component code
/// points separately, erring toward a taller seat.
pub const EMPTY_COLUMNS: usize = 18;

/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const EMPTY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const EMPTY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the muted ink on `bg_surface`.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolInventoryEmptyCopyProps {
    /// Already localized `apps.tools.empty`.
    pub empty_text: String,
    /// Exact host-computed copy height in points, 20..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `toolInventoryEmptyCopySeat(emptyText)` in
/// `ToolInventory.tsx`: 20 pt per `text-sm` line over 18 conservative columns.
/// Return `None` when the uncapped height exceeds 160 pt so the host can keep
/// the `break-words` DOM note visible and omit the canvas; otherwise return
/// the required height, floored at 20 pt (the formula minimum).
pub fn host_seat(empty: &str) -> Option<i32> {
    let lines = empty.chars().count().div_ceil(EMPTY_COLUMNS).max(1);
    let required = EMPTY_LINE as usize * lines;
    if required > MAX_SEAT as usize {
        None
    } else {
        Some((required.max(MIN_SEAT as usize)) as i32)
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("tool inventory empty copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("tool inventory empty copy needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn seat(value: &Value) -> Result<i32, String> {
    match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            Ok(number as i32)
        }
        _ => Err(format!(
            "tool inventory empty copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `emptyText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<ToolInventoryEmptyCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("tool inventory empty copy props must be an object".into()),
    };
    let props = ToolInventoryEmptyCopyProps {
        empty_text: required_non_empty(&value, "emptyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("tool inventory empty copy needs exactly emptyText and seat".into());
    }
    Ok(props)
}

pub struct ToolInventoryEmptyCopyState {
    pub props: ToolInventoryEmptyCopyProps,
}

impl ToolInventoryEmptyCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ToolInventoryEmptyCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ToolInventoryEmptyCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ToolInventoryEmptyCopyState,
    props: ToolInventoryEmptyCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque surface ground matching the host `ServerRow` `<li>` `bg-surface`
/// (the note sits inside that row; `bg_app` would visibly mismatch). The island
/// paints no border, so the surrounding React frame stays sole.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward `text_primary`
/// when it falls below 4.5:1 on `bg_surface` (3.23:1 light, 4.48:1 dark, so
/// both need the blend). Mirrors `pet_delete_confirm_copy.rs` /
/// `data_deletion_copy.rs`.
pub fn empty_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &ToolInventoryEmptyCopyState,
    cx: &mut Cx<ToolInventoryEmptyCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host `<p>`.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    col()
        .key("tool-inventory-empty-copy")
        .test_id("tool-inventory-empty-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.empty_text.clone())
                .key("tool-inventory-empty-copy-text")
                .test_id("tool-inventory-empty-copy-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(EMPTY_FONT)
                .color(empty_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en locale string and its exact
/// `toolInventoryEmptyCopySeat` result (60 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "emptyText": "No tools are available for this server.",
    "seat": 60
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ToolInventoryEmptyCopyState {
    ToolInventoryEmptyCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_tool_inventory_empty_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Tool Inventory Empty Copy",
        (262.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "tool_inventory_empty_copy_tests.rs"]
mod tests;
