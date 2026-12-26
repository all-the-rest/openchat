//! Review heading and body copy of `ToolReview` on `/apps` as one Rune island
//! (#165, #261). The React host keeps the `<section aria-labelledby={headingID}
//! data-testid="apps-tools-review">` framing, the `useId()` `aria-labelledby`
//! target (host `h3` stays the sole accessible heading), the `break-words` DOM
//! copy, conditional `DiffGroup` lists, the pending `<ul>` with per-tool
//! `data-tool-control="approve:<name>"` buttons and bulk `approve-all:` button,
//! `busyAny` disabling, `onApprove`, `ToolDiff` / `McpToolPolicy` data and i18n.
//! Only the flex-col `gap-2` `h3` + `p` block is painted here, inside an
//! `aria-hidden` overlay that covers that block alone (never the diff groups or
//! any approval button). When the conservative host estimate exceeds 280 pt,
//! the host keeps the DOM copy visible and does not mount the island.
//!
//! Props are strictly `{headingText, bodyText, seat}`: both strings are
//! host-resolved via `t()` (`apps.tools.reviewTitle` and either
//! `apps.tools.removedBody` or `apps.tools.reviewBody`, resolved from
//! `onlyRemoved` host-side), and `seat` is the exact integer from
//! `toolsReviewCopySeat(headingText, bodyText)` in `ToolReview.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No tool names, diff sets or
//! approval events cross the boundary; `apply_props` handles locale and
//! variant changes on the same mounted island. The root is `.a11y_hidden()`
//! with no tab stops, so the host h3 / p remain the sole accessible
//! representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `toolsReviewCopySeat` in
/// `ToolReview.tsx`.
pub const MIN_SEAT: i32 = 48;
pub const MAX_SEAT: i32 = 280;

/// Conservative code-point columns for the narrowest 236 pt copy column
/// (320 px viewport − 32 pt `AppsPage` `px-4` − 2 pt `ServerList` `<li>` border
/// − 24 pt `li px-3` − 2 pt review-section border − 24 pt review `px-3`).
/// Mirrored by `ToolReview.tsx`. At 18 columns each gets 13.1 pt, wider than
/// one em of the 14 px `text-sm` size (10.5 pt), leaving margin for wide CJK
/// and emoji glyphs; ZWJ sequences count their component code points.
pub const HEADING_COLUMNS: usize = 18;
pub const BODY_COLUMNS: usize = 18;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// Host section `gap-2` (8 pt) between the heading and body, and the two
/// 20 pt `text-sm` line heights.
pub const COPY_GAP: f32 = 8.0;
pub const HEADING_LINE: i32 = 20;
pub const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the body ink on the opaque `bg_app` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolsReviewCopyProps {
    /// Already localized `apps.tools.reviewTitle`, e.g. "Review tool changes" /
    /// "Werkzeugänderungen prüfen".
    pub heading_text: String,
    /// Already localized `apps.tools.reviewBody` or `apps.tools.removedBody`
    /// according to the host's `onlyRemoved` variant.
    pub body_text: String,
    /// Exact host-computed copy height in points, 48..=280; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `toolsReviewCopySeat(headingText, bodyText)` in
/// `ToolReview.tsx`: 20 pt per `text-sm` line over 18 conservative columns,
/// plus 8 pt `gap-2`. Return `None` when the uncapped height exceeds 280 pt so
/// the host can keep the `break-words` DOM copy visible and omit the canvas;
/// otherwise return the required height, floored at 48 pt.
pub fn host_seat(heading: &str, body: &str) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let body_lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = HEADING_LINE * heading_lines as i32
        + COPY_GAP as i32
        + BODY_LINE * body_lines as i32;
    if required > MAX_SEAT {
        None
    } else {
        Some(required.max(MIN_SEAT))
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("tools review copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("tools review copy needs a non-empty `{name}`"));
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
            "tools review copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `bodyText` and `seat`, rejecting
/// missing or extra fields.
pub fn parse_props(raw: &str) -> Result<ToolsReviewCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("tools review copy props must be an object".into()),
    };
    let props = ToolsReviewCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("tools review copy needs exactly headingText, bodyText and seat".into());
    }
    Ok(props)
}

pub struct ToolsReviewCopyState {
    pub props: ToolsReviewCopyProps,
}

impl ToolsReviewCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: ToolsReviewCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ToolsReviewCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ToolsReviewCopyState,
    props: ToolsReviewCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque section background (`AppShell` uses `bg-app`/`--color-base-100`,
/// mapped to Rune `bg_app`), with no island border (the host
/// `rounded-row border-subtle` stays sole).
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Heading inherits `--color-base-content` → Rune `text_primary` (AA on
/// `bg_app` in both themes).
pub fn heading_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Body uses `--color-base-content` / `--color-secondary` → Rune
/// `text_secondary` (6.42:1 light, 8.63:1 dark on `bg_app`).
pub fn body_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn view(state: &ToolsReviewCopyState, cx: &mut Cx<ToolsReviewCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned to track the host
    // h3 + p edges. No scroll viewport inside `aria-hidden`: the host reserves
    // exactly the conservative seat, and oversized copy stays in host DOM.
    col()
        .key("tools-review-copy")
        .test_id("tools-review-copy")
        .w_full()
        .h_full()
        .gap(COPY_GAP)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("tools-review-copy-heading")
                .test_id("tools-review-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(heading_ink(&t))
                .a11y_hidden(),
        )
        .child(
            text(p.body_text.clone())
                .key("tools-review-copy-body")
                .test_id("tools-review-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en review strings and their exact
/// `toolsReviewCopySeat` result (188 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Review tool changes",
    "bodyText": "New and changed tools stay disabled until you approve them. Approving a tool does not turn it on — enable it separately.",
    "seat": 188
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ToolsReviewCopyState {
    ToolsReviewCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_tools_review_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Tools Review Copy",
        (236.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "tools_review_copy_tests.rs"]
mod tests;
