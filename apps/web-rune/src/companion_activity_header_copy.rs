//! The `h3` + optional scope `p` copy of `CompanionActivityControl`'s open
//! popover as one Rune island (#165, #261). The React host keeps the trigger
//! button (`companion-header-activity`, `aria-describedby` unavailable hint),
//! the `role="dialog" aria-modal="false" aria-labelledby={headingID}` panel
//! with `panelRef` focus on open, outside-pointerdown and `Escape` close with
//! `triggerRef` restore, the right-hand close button
//! (`companion-activity-close`), the `mt-2` `ActivityList` scroll region, the
//! `sr-only` unavailable hint, `useCompanionActivity`, `scopeCompanionJobs` and
//! all i18n. Only the two localized lines in the left `div.min-w-0` column are
//! painted here, inside an `aria-hidden` `pointer-events-none` overlay bound to
//! that column alone so neither `gap-2`, the close button's focus ring nor the
//! `ActivityList` region is covered.
//!
//! Props are strictly `{headingText, scopeText, seat}`: `scopeText` is
//! `string | null` and ALWAYS present (null when there is no scope note),
//! host-resolved from `companion.activity.scoped` / `workspace` with
//! `companion.displayName` interpolated host-side; `seat` is the exact integer
//! from `companionActivityHeaderCopySeat` in `CompanionActivityControl.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. One island instance
//! per open popover receives updated props via `apply_props` when the scope,
//! display name or locale changes; no companion id, job rows, session ids or
//! separate display name field crosses the boundary. The `.a11y_hidden()` root
//! has no tab stops, so the host `h3`/`p` remain the sole accessible
//! representation (`aria-labelledby={headingID}` stays host-owned).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `companionActivityHeaderCopySeat` in
/// `CompanionActivityControl.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 220;

/// Conservative code-point columns for the narrowest 232 pt copy column
/// (popover `max-w-[calc(100vw_-_2rem)]` = 288 px at 320 px viewport − 24 pt
/// `p-3` − 8 pt `gap-2` − 24 pt `btn btn-ghost btn-xs btn-square`;
/// `pointer-coarse:min-h-11` raises height only, not width). Mirrored by the
/// host. At 18 heading columns each gets 12.89 pt (> 10.5 pt em at 14 px
/// semibold) and at 22 scope columns 10.55 pt (> 9.75 pt em at 13 px regular),
/// leaving margin for wide CJK and emoji; ZWJ sequences count components.
pub const HEADING_COLUMNS: usize = 18;
pub const SCOPE_COLUMNS: usize = 22;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600, 20 px)
/// and `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const SCOPE_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Line heights in points; no margin or gap between the heading and scope line.
pub const HEADING_LINE: i32 = 20;
pub const SCOPE_LINE: i32 = 17;

/// Minimum WCAG AA contrast for the darkened `text_muted` scope ink on the
/// opaque `bg_surface` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompanionActivityHeaderCopyProps {
    /// Already localized `companion.activity.title`.
    pub heading_text: String,
    /// Already localized `companion.activity.scoped` / `workspace` with the
    /// companion's display name interpolated host-side; `None` when no note.
    pub scope_text: Option<String>,
    /// Exact host-computed copy height in points, 20..=220; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `companionActivityHeaderCopySeat(headingText, scopeText)` in
/// `CompanionActivityControl.tsx`: 20 pt per `text-sm` heading line at 18
/// columns, with no vertical margin, plus 17 pt per `text-xs` scope line at 22
/// columns when a scope note exists. Return `None` above 220 pt so the host
/// keeps the `break-words` DOM copy visible and omits the canvas; otherwise
/// return the required height floored at 20 pt.
pub fn host_seat(heading: &str, scope: Option<&str>) -> Option<i32> {
    let heading_lines = heading.chars().count().div_ceil(HEADING_COLUMNS).max(1);
    let mut required = HEADING_LINE * heading_lines as i32;
    if let Some(scope) = scope {
        let scope_lines = scope.chars().count().div_ceil(SCOPE_COLUMNS).max(1);
        required += SCOPE_LINE * scope_lines as i32;
    }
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
        .ok_or_else(|| format!("companion activity header copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("companion activity header copy needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => {
            Err(format!("companion activity header copy `{name}` must be a non-empty string or null"))
        }
        Some(_) => Err(format!("companion activity header copy `{name}` must be a string or null")),
    }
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
            "companion activity header copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `headingText`, `scopeText` (always present, `null`
/// when absent) and `seat`, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<CompanionActivityHeaderCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("companion activity header copy props must be an object".into()),
    };
    let props = CompanionActivityHeaderCopyProps {
        heading_text: required_non_empty(&value, "headingText")?,
        scope_text: optional_non_empty(&value, "scopeText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err(
            "companion activity header copy needs exactly headingText, scopeText and seat".into(),
        );
    }
    Ok(props)
}

pub struct CompanionActivityHeaderCopyState {
    pub props: CompanionActivityHeaderCopyProps,
}

impl CompanionActivityHeaderCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: CompanionActivityHeaderCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CompanionActivityHeaderCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut CompanionActivityHeaderCopyState,
    props: CompanionActivityHeaderCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque popover background matching the host's `bg-surface`, with no island
/// border (the host popover's `border-subtle` stays sole).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink starting from `text_muted` and darkened toward
/// `text_primary` when it falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark), mirroring `accounts_invite_copy` / `standing_rule_text`.
pub fn scope_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(
    state: &CompanionActivityHeaderCopyState,
    cx: &mut Cx<CompanionActivityHeaderCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No scroll viewport: the host-sized seat fits every localized line at the
    // narrowest 320 px column. Top- and left-aligned (no `center_y()`, no
    // `Align::Center`), tracking the host h3 / scope p edges with no margin.
    let mut root = col()
        .key("companion-activity-header-copy")
        .test_id("companion-activity-header-copy")
        .w_full()
        .h_full()
        .gap(0.0)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.heading_text.clone())
                .key("companion-activity-header-copy-heading")
                .test_id("companion-activity-header-copy-heading")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(HEADING_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        );
    if let Some(scope) = &p.scope_text {
        root = root.child(
            text(scope.clone())
                .key("companion-activity-header-copy-scope")
                .test_id("companion-activity-header-copy-scope")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(SCOPE_FONT)
                .color(scope_ink(&t))
                .a11y_hidden(),
        );
    }
    root
}

/// Native preview uses the real en strings and their exact
/// `companionActivityHeaderCopySeat` result (37 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "headingText": "Activity",
    "scopeText": "Activity for Mia.",
    "seat": 37
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CompanionActivityHeaderCopyState {
    CompanionActivityHeaderCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_companion_activity_header_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Companion Activity Header Copy",
        (232.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "companion_activity_header_copy_tests.rs"]
mod tests;
