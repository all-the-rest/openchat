//! Per-request non-interactive copy of `PermissionCard` as one Rune island
//! (#165, #261). One island instance is mounted per `permission-request` card
//! in `apps/web/src/chat/PermissionCard.tsx`, overlaying only the four
//! paragraphs (title, tool, action, optional resources) inside an
//! `aria-hidden` `pointer-events-none absolute inset-x-0 top-0` layer whose
//! height ends above the `mt-2` controls row.
//!
//! The React host keeps the `role="alertdialog"` outer div with
//! `aria-labelledby` / `aria-describedby` targets as readable DOM fallbacks,
//! continuous `focusin` tracking, focus-on-open and `restoreOnSettle`, card
//! framing and `data-testid`s, the choice wrappers and Allow once / Allow
//! always / Deny buttons, the already-migrated `StandingRuleText` island, the
//! failure alert, the hint, `decide()` / `reply()` and all i18n. Above the
//! 400 pt seat cap no island is mounted and the host keeps its visible
//! `break-words` DOM paragraphs (archive-dialog pattern).
//!
//! Props are strictly `{titleText, toolText, actionText, resourcesText, seat}`:
//! all four strings are host-resolved (three from `chat.permission*` i18n,
//! `actionText` is the raw `request.action`, which may be arbitrarily long or
//! empty) and `seat` is the exact integer from
//! `permissionRequestCopySeat(...)` in `PermissionCard.tsx`, mirrored by
//! `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No request ids, schemas, events
//! or credentials cross the boundary. The root is `.a11y_hidden()` with no tab
//! stops, so the host paragraphs remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `permissionRequestCopySeat` in
/// `PermissionCard.tsx`.
pub const MIN_SEAT: i32 = 68;
pub const MAX_SEAT: i32 = 400;

/// Conservative code-point columns for the narrowest 262 pt permission card
/// text column (320 px viewport − 32 pt `ChatComposerDock` `px-4` − 2 pt card
/// border − 24 pt `p-3`, with 3 pt canvas slack). Mirrored by
/// `PermissionCard.tsx`. `TEXT_COLUMNS` covers the `text-sm` title/tool/action
/// lines and `RESOURCES_COLUMNS` the `text-xs` resources line; ZWJ emoji
/// sequences count their component code points separately, erring taller.
pub const TEXT_COLUMNS: usize = 20;
pub const RESOURCES_COLUMNS: usize = 30;

/// React's `text-sm font-semibold`, `text-sm` and `text-xs` /
/// `--text-sm--line-height` (14 px / 20 px) and `--text-xs--line-height`
/// (13 px / 17 px) from `styles.css`.
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
pub const RESOURCES_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `text-sm` / `text-xs` line heights and `mt-1` gap, mirrored here.
pub const BODY_LINE: i32 = 20;
pub const RESOURCES_LINE: i32 = 17;
pub const GAP: f32 = 4.0;

/// Minimum WCAG AA contrast for the small resources ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PermissionRequestCopyProps {
    /// Host-resolved `chat.permissionTitle`.
    pub title_text: String,
    /// Host-resolved `chat.permissionTool` with `{tool}` interpolated.
    pub tool_text: String,
    /// Raw `request.action` (arbitrary length, empty allowed).
    pub action_text: String,
    /// Host-resolved `chat.permissionResources` with `{resources}` joined, or
    /// `None` when the request has no resources.
    pub resources_text: Option<String>,
    /// Exact host-computed copy height in points, 68..=400. Above the cap the
    /// host keeps its normal-flow `break-words` DOM copy and mounts no island.
    pub seat: i32,
}

/// Exact mirror of `permissionRequestCopySeat(...)` in `PermissionCard.tsx`:
/// 20 pt per `text-sm` line over `TEXT_COLUMNS` columns for title, tool and
/// action, 4 pt `mt-1` before tool, then 4 pt `mt-1` plus 17 pt per `text-xs`
/// line over `RESOURCES_COLUMNS` columns when resources are present. Returns
/// `None` above `MAX_SEAT` so the host omits the canvas, else floors at
/// `MIN_SEAT`.
pub fn host_seat(title: &str, tool: &str, action: &str, resources: Option<&str>) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TEXT_COLUMNS).max(1);
    let tool_lines = tool.chars().count().div_ceil(TEXT_COLUMNS).max(1);
    let action_lines = action.chars().count().div_ceil(TEXT_COLUMNS).max(1);
    let mut height = BODY_LINE * (title_lines + tool_lines + action_lines) as i32 + GAP as i32;
    if let Some(resources) = resources {
        height += GAP as i32
            + RESOURCES_LINE * resources.chars().count().div_ceil(RESOURCES_COLUMNS).max(1) as i32;
    }
    if height > MAX_SEAT {
        None
    } else {
        Some(height.max(MIN_SEAT))
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("permission request copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!(
            "permission request copy needs a non-empty `{name}`"
        ));
    }
    Ok(text.to_owned())
}

fn required_string(value: &Value, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("permission request copy needs a string `{name}`"))
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => Err(format!(
            "permission request copy `{name}` must be a non-empty string or null"
        )),
        Some(_) => Err(format!(
            "permission request copy `{name}` must be a string or null"
        )),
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
            "permission request copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly the five host props, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<PermissionRequestCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("permission request copy props must be an object".into()),
    };
    let props = PermissionRequestCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        tool_text: required_non_empty(&value, "toolText")?,
        action_text: required_string(&value, "actionText")?,
        resources_text: optional_non_empty(&value, "resourcesText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 5 {
        return Err(
            "permission request copy needs exactly titleText, toolText, actionText, resourcesText and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct PermissionRequestCopyState {
    pub props: PermissionRequestCopyProps,
}

impl PermissionRequestCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: PermissionRequestCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: PermissionRequestCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut PermissionRequestCopyState,
    props: PermissionRequestCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card ground matching the host `bg-surface` card; the host
/// `rounded-card border border-subtle` frame stays visible around the overlay,
/// so the island paints no border of its own.
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// The host title/tool/action paragraphs inherit `--color-base-content`,
/// mapped to Rune `text_primary` (AA on `bg_surface` in both themes).
pub fn primary_ink(t: &Tokens) -> Color {
    t.text_primary()
}

/// Opaque AA-safe resources ink derived from `text_muted`, darkened toward
/// `text_primary` where muted falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark). Mirrors `schedule_row_copy.rs` / `request_age.rs`.
pub fn muted_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &PermissionRequestCopyState, cx: &mut Cx<PermissionRequestCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let surface = fill(&t);
    let primary = primary_ink(&t);
    let muted = muted_ink(&t);
    // No `center_y()` (wave-6 R2): left/top aligned to track the host
    // paragraphs. No scroll viewport inside `aria-hidden`: the host-sized seat
    // bounds every real en/de line and `.wrap_anywhere()` handles arbitrary
    // `request.action`. Individual `.mt(GAP)` on tool and resources reproduces
    // the host `mt-1` gaps without adding a gap between tool and action.
    let mut root = col()
        .key("permission-request-copy")
        .test_id("permission-request-copy")
        .w_full()
        .h_full()
        .fill(surface)
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("permission-request-copy-title")
                .test_id("permission-request-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(primary)
                .a11y_hidden(),
        )
        .child(
            text(p.tool_text.clone())
                .key("permission-request-copy-tool")
                .test_id("permission-request-copy-tool")
                .mt(GAP)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(primary)
                .a11y_hidden(),
        )
        .child(
            text(p.action_text.clone())
                .key("permission-request-copy-action")
                .test_id("permission-request-copy-action")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(primary)
                .a11y_hidden(),
        );
    if let Some(resources) = &p.resources_text {
        root = root.child(
            text(resources.clone())
                .key("permission-request-copy-resources")
                .test_id("permission-request-copy-resources")
                .mt(GAP)
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(RESOURCES_FONT)
                .color(muted)
                .a11y_hidden(),
        );
    }
    root
}

/// Preview uses real en locale strings and their exact `host_seat` result (85 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Permission required",
    "toolText": "bash requests:",
    "actionText": "Run pnpm test",
    "resourcesText": "Resources: pnpm test",
    "seat": 85
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> PermissionRequestCopyState {
    PermissionRequestCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_permission_request_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Permission Request Copy",
        (262.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "permission_request_copy_tests.rs"]
mod tests;
