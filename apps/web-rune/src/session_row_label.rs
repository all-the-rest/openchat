//! One sidebar session row label as a Rune island (#165, #261). The React host
//! keeps `NavLink`, routing, `data-testid="session-item"`, `data-session-id`,
//! `aria-current`, focus ring, the children toggle and the row menu; all i18n
//! and `Intl`/relative-time formatting stays in React and arrives as plain
//! strings and booleans. The island paints the row's background, optional
//! orphan/agent badge, truncated title and trailing time text.
//!
//! There are no interactive nodes or tab stops here: keyboard focus belongs to
//! the host `NavLink`. The host also owns the explicit `--session-row-seat`
//! (35 pt fine pointer, 44 pt coarse pointer) and passes it as `seat` so the
//! contract is checked strictly and can be previewed natively.
//!
//! Accepted focus tradeoff: the host's `focus-visible:bg-hover` tint is gone
//! because the island's opaque canvas covers the host background, and Rune's
//! `hover_fill` is pointer-only. Keyboard focus on an unselected row therefore
//! shows only the host `focus-visible` outline ring (WCAG focus-visible is met;
//! #270 tracks the separate ring contrast). No host CSS tint is painted under
//! the canvas.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-sm` (0.875rem = 14 px) title and 12 px meta text (1 px below
/// CSS `--text-xs` = 0.8125rem = 13 px, keeping the shared island meta scale).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 400.0);
pub const META_FONT: TextStyle = TextStyle::new(12.0, 400.0);

/// Host seat bounds; mirrored by `SessionRowLabel` in `SessionRows.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SessionRowLabelProps {
    pub title: String,
    pub time_text: String,
    pub orphan_badge_text: Option<String>,
    pub selected: bool,
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("session row needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("session row needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
}

fn optional_non_empty(value: &Value, name: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if !text.is_empty() => Ok(Some(text.clone())),
        Some(Value::String(_)) => Err(format!("session row `{name}` must be a non-empty string or null")),
        Some(_) => Err(format!("session row `{name}` must be a string or null")),
    }
}

fn bool_prop(value: &Value, name: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("session row needs a boolean `{name}`"))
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
        _ => Err(format!("session row `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}")),
    }
}

pub fn parse_props(raw: &str) -> Result<SessionRowLabelProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    if !matches!(value, Value::Object(_)) {
        return Err("session row props must be an object".into());
    }
    Ok(SessionRowLabelProps {
        title: required_non_empty(&value, "title")?,
        time_text: required_non_empty(&value, "timeText")?,
        orphan_badge_text: optional_non_empty(&value, "orphanBadgeText")?,
        selected: bool_prop(&value, "selected")?,
        seat: seat(&value)?,
    })
}

pub struct SessionRowState {
    pub props: SessionRowLabelProps,
}

impl SessionRowState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: SessionRowLabelProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SessionRowLabelProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SessionRowState,
    props: SessionRowLabelProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &SessionRowState, cx: &mut Cx<SessionRowState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let mut content = row()
        .key("session-row-content")
        .w_full()
        .h_full()
        .min_w(0.0)
        .center_y()
        .gap(6.0);
    if let Some(badge) = &p.orphan_badge_text {
        content = content.child(
            row()
                .key("session-row-badge")
                .test_id("session-orphan-badge")
                .px(4.0)
                .py(1.0)
                .radius(4.0)
                .fill(t.bg_surface())
                .child(
                    text(badge.clone())
                        .key("session-row-badge-text")
                        .font(META_FONT)
                        .color(t.text_secondary()),
                ),
        );
    }
    // Meta text uses `text_secondary` rather than `text_muted`: muted is
    // 2.81:1 on light `bg_selected`, while secondary is 5.73:1 (see tests).
    let content = content
        .child(
            text(p.title.clone())
                .key("session-row-title")
                .test_id("session-row-title")
                .truncate()
                .grow(1.0)
                .min_w(0.0)
                .font(TITLE_FONT)
                .color(if p.selected { t.text_primary() } else { t.text_secondary() }),
        )
        .child(
            text(p.time_text.clone())
                .key("session-row-time")
                .test_id("session-row-time")
                // Long child meta (`in <parent> · <time>`) must never squeeze
                // the title to zero: cap it at half the row and ellipsize,
                // mirroring React's `min-w-0 max-w-[50%] truncate`.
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
        .key("session-row-label")
        .test_id("session-row-label")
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
fn demo_state() -> SessionRowState {
    SessionRowState::from_props(
        parse_props(
            r#"{
                "title": "Quarterly report review",
                "timeText": "2 min ago",
                "orphanBadgeText": "Agent",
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
pub fn run_session_row_label() {
    rune::run(rune::AppSpec::new(
        "OpenChat Session Row Label",
        (390.0, 35.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "session_row_label_tests.rs"]
mod tests;
