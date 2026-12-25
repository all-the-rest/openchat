//! The visual label of the `SubagentStatus` trigger button as a Rune island
//! (#165, #261). The React host keeps `<button>` with
//! `data-testid="subagent-status-trigger"`, `aria-haspopup`/`expanded`/`controls`,
//! `onClick`, ref/focus, all `btn btn-ghost btn-xs relative px-2
//! pointer-coarse:min-h-11 pointer-coarse:min-w-11` classes, i18n and the
//! visible localized label as the fallback under the opaque canvas; it wraps the
//! island in an `aria-hidden="true"` `pointer-events-none absolute inset-0`
//! `<span>` (phrasing content inside a button) and sizes the seat (24 pt fine
//! pointer, 44 pt coarse).
//!
//! The island is purely visual (`.a11y_hidden()`): the host button is the sole
//! accessible name and tab stop, so existing a11y and e2e queries stay intact.
//! Props are strictly `{labelText, seat}` — no ids, events or credentials cross
//! the boundary. The host button shrinks to its fallback text; the canvas fills
//! that box (`w_full().h_full()`) and centers the label in both axes.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// daisyUI 5 `.btn-xs`: `--fontsize: 0.6875rem` (11 pt), `font-weight: 600`,
/// inheriting Tailwind's `line-height: 1.5` (16.5 pt) from `html`.
pub const LABEL_FONT: TextStyle = TextStyle::new(11.0, 600.0).lh(16.5);

/// Host seat bounds; mirrored by `subagentStatusTriggerSeat` in
/// `SubagentStatus.tsx` (24 fine, 44 coarse).
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

/// Minimum WCAG AA contrast for the label ink on the opaque button surface.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubagentStatusTriggerProps {
    /// Already localized trigger label, e.g. "Status" in both en and de today.
    pub label_text: String,
    /// Exact host button height in points (24 fine, 44 coarse).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("subagent status trigger needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("subagent status trigger needs a non-empty `{name}`"));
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
            "subagent status trigger `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strict contract: exactly `labelText` and `seat`, no ids, events or credentials.
pub fn parse_props(raw: &str) -> Result<SubagentStatusTriggerProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "subagent status trigger props must be an object".to_owned())?;
    let props = SubagentStatusTriggerProps {
        label_text: required_non_empty(&value, "labelText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("subagent status trigger needs exactly labelText and seat".into());
    }
    Ok(props)
}

pub struct SubagentStatusTriggerState {
    pub props: SubagentStatusTriggerProps,
}

impl SubagentStatusTriggerState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SubagentStatusTriggerProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SubagentStatusTriggerProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SubagentStatusTriggerState,
    props: SubagentStatusTriggerProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Ghost-button ink mirroring daisyUI's `.btn-ghost` `--btn-fg`:
/// `var(--color-base-content)` → Rune `text_primary`. It reaches AA on `bg_app`
/// and on the composited hover tint in both themes (asserted in the tests), so
/// no darkening is needed.
pub fn text_ink(t: &Tokens) -> rune::Color {
    t.text_primary()
}

pub fn view(
    state: &SubagentStatusTriggerState,
    cx: &mut Cx<SubagentStatusTriggerState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so translucent light `bg-hover` is
    // precomposited over the opaque `bg_app` base (the ghost button sits over
    // the page background). Mirror the subtle hover feedback on the seat.
    let fill = t.bg_app();
    let hover_fill = opaque_over(t.bg_hover(), fill);

    row()
        .key("subagent-status-trigger")
        // Distinct from the host button's `data-testid="subagent-status-trigger"`.
        .test_id("subagent-status-trigger-island")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        .hover_fill(hover_fill)
        // daisyUI `.btn` corners (`--radius-field` 0.5rem = radius-sm).
        .radius(t.radius_sm())
        // The host button's text is the sole accessible representation; hiding
        // the whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            text(p.label_text.clone())
                .key("subagent-status-trigger-label")
                .test_id("subagent-status-trigger-label")
                .font(LABEL_FONT)
                .color(text_ink(&t))
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SubagentStatusTriggerState {
    SubagentStatusTriggerState::from_props(
        parse_props(r#"{"labelText":"Status","seat":24}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_subagent_status_trigger() {
    rune::run(rune::AppSpec::new(
        "OpenChat Subagent Status Trigger",
        (80.0, 24.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "subagent_status_trigger_tests.rs"]
mod tests;
