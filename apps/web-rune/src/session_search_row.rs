//! One flat sidebar-search hit as a Rune island (#165, #261). The React host
//! keeps `NavLink`, routing, `data-testid="session-search-row"`, `data-session-id`,
//! `aria-current`, `aria-label`, `onClick`, focus ring, the unarchive button and
//! the BFF call; all i18n and `Intl`/relative-time formatting stays in React
//! and arrives as plain strings and booleans. The island paints the row's
//! background, truncated title, optional archived badge and trailing time text.
//!
//! There are no interactive nodes or tab stops here: keyboard focus belongs to
//! the host `NavLink` and the host `aria-label` is the sole accessible name
//! because the host wraps the mirror in `aria-hidden="true"`. Keeping the
//! island in the a11y tree lets the mirror expose `session-row-title`,
//! `session-row-time` and `session-archived-badge` as `data-testid` hooks for
//! Playwright. The host also owns the
//! explicit `--search-row-seat` (35 pt fine pointer, 44 pt coarse pointer) and
//! passes it as `seat` so the contract is checked strictly and can be previewed
//! natively.
//!
//! Accepted focus tradeoff: the host's `focus-visible:bg-hover` tint is covered
//! once the island's opaque canvas mounts, and Rune's `hover_fill` is
//! pointer-only. Keyboard focus on an unselected row therefore shows only the
//! host `focus-visible` outline ring (WCAG focus-visible is met; #270 tracks
//! the separate ring contrast).

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-sm` (0.875rem = 14 px) title and 12 px meta text (1 px below
/// CSS `--text-xs` = 0.8125rem = 13 px, keeping the shared island meta scale).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 400.0);
pub const META_FONT: TextStyle = TextStyle::new(12.0, 400.0);

/// Host seat bounds; mirrored by `SessionSearchRow` in `SessionRows.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionSearchRowProps {
    pub title: String,
    pub time_text: String,
    pub archived_badge_text: Option<String>,
    pub selected: bool,
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("session search row needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("session search row needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => Err(format!(
            "session search row `{name}` must be a non-empty string or null"
        )),
        Some(_) => Err(format!("session search row `{name}` must be a string or null")),
    }
}

fn bool_prop(value: &Value, name: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("session search row needs a boolean `{name}`"))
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
            "session search row `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

pub fn parse_props(raw: &str) -> Result<SessionSearchRowProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    if !matches!(value, Value::Object(_)) {
        return Err("session search row props must be an object".into());
    }
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("session search row props must be an object".into()),
    };
    let props = SessionSearchRowProps {
        title: required_non_empty(&value, "title")?,
        time_text: required_non_empty(&value, "timeText")?,
        archived_badge_text: optional_non_empty(&value, "archivedBadgeText")?,
        selected: bool_prop(&value, "selected")?,
        seat: seat(&value)?,
    };
    if fields.len() != 5 {
        return Err(
            "session search row needs exactly title, timeText, archivedBadgeText, selected and seat"
                .into(),
        );
    }
    Ok(props)
}

pub struct SessionSearchRowState {
    pub props: SessionSearchRowProps,
}

impl SessionSearchRowState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: SessionSearchRowProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SessionSearchRowProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SessionSearchRowState,
    props: SessionSearchRowProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &SessionSearchRowState, cx: &mut Cx<SessionSearchRowState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Title and optional archived badge share the growing left slot, so the
    // badge stays next to the title while the trailing time sits at the right.
    let mut title_group = row()
        .key("session-search-row-title-group")
        .min_w(0.0)
        .grow(1.0)
        .center_y()
        .gap(6.0)
        .child(
            text(p.title.clone())
                .key("session-row-title")
                .test_id("session-row-title")
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(TITLE_FONT)
                .color(if p.selected { t.text_primary() } else { t.text_secondary() }),
        );
    if let Some(badge) = &p.archived_badge_text {
        title_group = title_group.child(
            row()
                .key("session-search-row-badge")
                .test_id("session-archived-badge")
                .px(4.0)
                .py(1.0)
                .radius(4.0)
                .fill(t.bg_surface())
                .child(
                    text(badge.clone())
                        .key("session-search-row-badge-text")
                        .font(META_FONT)
                        .color(t.text_secondary()),
                ),
        );
    }
    // Meta text uses `text_secondary` rather than `text_muted`: muted is
    // 2.81:1 on light `bg_selected`, while secondary is 5.73:1 (see tests).
    let content = row()
        .key("session-search-row-content")
        .w_full()
        .h_full()
        .min_w(0.0)
        .center_y()
        .gap(6.0)
        .child(title_group)
        .child(
            text(p.time_text.clone())
                .key("session-row-time")
                .test_id("session-row-time")
                // The trailing time is right-aligned and never shrinks away;
                // cap it at half the row and ellipsize so a long relative time
                // cannot squash the title.
                .truncate()
                .max_w_frac(0.5)
                .font(META_FONT)
                .color(t.text_secondary()),
        );
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so translucent light tokens must be
    // precomposited over `bg_app` before they reach `.fill`/`.hover_fill`.
    let base_fill = if p.selected {
        opaque_over(t.bg_selected(), t.bg_app())
    } else {
        t.bg_app()
    };
    // The active row has no hover tint in React, so hovering it keeps
    // `bg_selected` instead of dimming to `bg_hover`.
    let hover_fill = if p.selected {
        base_fill
    } else {
        opaque_over(t.bg_hover(), t.bg_app())
    };
    row()
        .key("session-search-row-label")
        .test_id("session-search-row-label")
        .h_full()
        .w_full()
        .center_y()
        .px(8.0)
        .radius(t.radius_sm())
        .fill(base_fill)
        .hover_fill(hover_fill)
        .child(content)
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SessionSearchRowState {
    SessionSearchRowState::from_props(
        parse_props(
            r#"{
                "title": "Quarterly report review",
                "timeText": "2 min ago",
                "archivedBadgeText": "Archived",
                "selected": false,
                "seat": 35
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_session_search_row() {
    rune::run(rune::AppSpec::new(
        "OpenChat Session Search Row",
        (390.0, 35.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "session_search_row_tests.rs"]
mod tests;
