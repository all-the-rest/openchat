//! The compaction notice summary line as a Rune island (#165, #261). The React
//! host keeps `<details>` / `<summary>` disclosure, `data-testid="compaction-…"`,
//! `compaction-summary`, `role="alert"` `compaction-reason`, the Retry button,
//! all i18n, `onRetry` and an `sr-only` copy of the localized summary line. The
//! island paints the visible dot and line in an explicit host seat computed
//! from the wrapped line count (24 pt fine / 44 pt coarse floors via
//! `--compaction-notice-seat`, 96 pt cap).
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so translucent light tokens never reach the canvas:
//! `bg_surface` is opaque in both appearances and `border_subtle` / the status
//! tint are precomposited with [`crate::theme::opaque_over`]. The root is
//! `.a11y_hidden()` with no interactive nodes or tab stops: focus stays with
//! the host `<summary>` and Retry button.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, Color, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-xs` / `text-xs-line` (12 px / 16 px).
pub const SUMMARY_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

/// Host seat bounds; mirrored by `compactionNoticeSeat` in
/// `CompactionSections.tsx` (24 pt fine / 44 pt coarse floors).
pub const MIN_SEAT: i32 = 24;
pub const MAX_SEAT: i32 = 96;

/// Minimum WCAG AA contrast for the summary text in both appearances.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Started,
    Ended,
    Failed,
}

impl Status {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "started" => Ok(Self::Started),
            "ended" => Ok(Self::Ended),
            "failed" => Ok(Self::Failed),
            other => Err(format!(
                "compaction notice `status` must be \"started\", \"ended\" or \"failed\", got {other:?}"
            )),
        }
    }

    /// Decorative status dot ink from the theme tokens.
    pub fn dot_color(self, t: &Tokens) -> Color {
        match self {
            Self::Started => t.accent(),
            Self::Ended => t.success(),
            Self::Failed => t.danger(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompactionNoticeProps {
    /// Host-localized `<summary>` line, e.g. `"Compaction finished · Automatic"`.
    pub summary_line: String,
    pub status: Status,
    /// Explicit host canvas height in points.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("compaction notice needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("compaction notice needs a non-empty `{name}`"));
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
            "compaction notice `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `summaryLine`, `status` and `seat`: no ids, events
/// or credentials cross the boundary.
pub fn parse_props(raw: &str) -> Result<CompactionNoticeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("compaction notice props must be an object".into()),
    };
    let props = CompactionNoticeProps {
        summary_line: required_non_empty(&value, "summaryLine")?,
        status: Status::parse(
            value
                .get("status")
                .and_then(Value::as_str)
                .ok_or_else(|| "compaction notice needs a string `status`".to_owned())?,
        )?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("compaction notice needs exactly summaryLine, status and seat".into());
    }
    Ok(props)
}

pub struct CompactionNoticeState {
    pub props: CompactionNoticeProps,
}

impl CompactionNoticeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: CompactionNoticeProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: CompactionNoticeProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut CompactionNoticeState,
    props: CompactionNoticeProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque precomposited border matching React's `border-subtle` on `bg-surface`.
pub fn border_color(t: &Tokens, fill: Color) -> Color {
    opaque_over(t.border_subtle(), fill)
}

/// Opaque status halo behind the decorative dot (`color @ 0.14` over `bg-surface`).
pub fn dot_halo(t: &Tokens, status: Status, fill: Color) -> Color {
    opaque_over(status.dot_color(t).alpha(0.14), fill)
}

/// Opaque dot-core ink: the raw status token where it reaches 3:1 on the
/// halo, otherwise darkened toward `text_primary` (light `accent`/`success`
/// on their halos are 2.78:1 / 2.24:1; the dot is decorative — status is
/// also textual — but AA-large/graphical 3:1 is kept instead of relying on
/// that exception).
pub fn dot_core_color(t: &Tokens, status: Status, fill: Color) -> Color {
    let base = status.dot_color(t);
    if t.contrast(base, dot_halo(t, status, fill)) >= 3.0 {
        base
    } else {
        opaque_over(base.alpha(0.62), t.text_primary())
    }
}

pub fn view(state: &CompactionNoticeState, cx: &mut Cx<CompactionNoticeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // `bg_surface` is opaque in both appearances, so the canvas clear colour
    // stays opaque. Every translucent token is precomposited over it.
    let fill = t.bg_surface();
    let border = border_color(&t, fill);
    let halo = dot_halo(&t, p.status, fill);
    let dot = dot_core_color(&t, p.status, fill);

    row()
        .key("compaction-notice")
        .test_id("compaction-notice")
        .w_full()
        .h_full()
        .center_y()
        .gap(8.0)
        .px(10.0)
        .py(2.0)
        .radius(t.radius_sm())
        .fill(fill)
        .border(1.0, border)
        // The host `<summary>` and its `sr-only` span are the sole accessible
        // representation; hiding the mirror prevents duplicates and tab stops.
        .a11y_hidden()
        .child(
            el()
                .key("compaction-notice-dot")
                .test_id("compaction-notice-dot")
                .size(14.0, 14.0)
                .center()
                .radius(t.radius_full())
                .fill(halo)
                .a11y_hidden()
                .child(
                    el()
                        .key("compaction-notice-dot-core")
                        .size(6.0, 6.0)
                        .radius(t.radius_full())
                        .fill(dot)
                        .a11y_hidden(),
                ),
        )
        .child(
            text(p.summary_line.clone())
                .key("compaction-notice-summary")
                .test_id("compaction-notice-summary")
                // At most two clamped lines with anywhere word-breaking: the
                // host sizes the seat for a wrapped second line (long de
                // copy) instead of ellipsizing without horizontal overflow.
                .grow(1.0)
                .min_w(0.0)
                .max_lines(2)
                .wrap_anywhere()
                .font(SUMMARY_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> CompactionNoticeState {
    CompactionNoticeState::from_props(
        parse_props(
            r#"{
                "summaryLine": "Compaction finished · Automatic",
                "status": "ended",
                "seat": 24
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_compaction_notice() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Compaction Notice",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "compaction_notice_tests.rs"]
mod tests;
