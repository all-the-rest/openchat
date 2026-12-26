//! The visual label of the secondary "Diagnostics" link as a Rune island
//! (#165, #261). The React host keeps `<Link to="/settings">` with
//! `data-testid="diagnostics-link"`, the `btn btn-ghost btn-sm
//! pointer-coarse:min-h-11` classes, routing, i18n and the visible localized
//! label as the fallback under the opaque canvas; it wraps the island in
//! `aria-hidden="true"` and sizes the seat (32 pt fine pointer, 44 pt coarse).
//!
//! The island is purely visual (`.a11y_hidden()`): the host link is the sole
//! accessible name and tab stop, so existing a11y and e2e queries stay intact.
//! Props are strictly `{labelText, seat}` — no ids, events or credentials cross
//! the boundary. The host Link shrinks to its fallback text; the canvas fills
//! that box (`w_full().h_full()`) and centers the label in both axes.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, row, text};

use crate::theme::{Tokens, opaque_over};

/// daisyUI 5 `.btn-sm`: `--fontsize: 0.75rem` (12 pt), `font-weight: 600`,
/// inheriting Tailwind's `line-height: 1.5` (18 pt) from `html`.
pub const LABEL_FONT: TextStyle = TextStyle::new(12.0, 600.0).lh(18.0);

/// Host seat bounds; mirrored by `diagnosticsLinkSeat` in `DiagnosticsLink.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 80;

/// Minimum WCAG AA contrast for the label ink on the opaque button surface.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiagnosticsLinkProps {
    /// Already localized link label, e.g. "Diagnostics" / "Diagnose".
    pub label_text: String,
    /// Exact host button height in points (32 fine, 44 coarse).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("diagnostics link needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("diagnostics link needs a non-empty `{name}`"));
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
            "diagnostics link `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strict contract: exactly `labelText` and `seat`, no ids, labels or credentials.
pub fn parse_props(raw: &str) -> Result<DiagnosticsLinkProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = value
        .as_object()
        .ok_or_else(|| "diagnostics link props must be an object".to_owned())?;
    let props = DiagnosticsLinkProps {
        label_text: required_non_empty(&value, "labelText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("diagnostics link needs exactly labelText and seat".into());
    }
    Ok(props)
}

pub struct DiagnosticsLinkState {
    pub props: DiagnosticsLinkProps,
}

impl DiagnosticsLinkState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: DiagnosticsLinkProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: DiagnosticsLinkProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut DiagnosticsLinkState,
    props: DiagnosticsLinkProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &DiagnosticsLinkState, cx: &mut Cx<DiagnosticsLinkState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so translucent light `bg-hover` is
    // precomposited over the opaque `bg_app` base (the ghost button sits over
    // the page background). Mirror the subtle hover feedback on the seat.
    let fill = t.bg_app();
    let hover_fill = opaque_over(t.bg_hover(), fill);
    // `text_primary` matches daisyUI's `--color-base-content` ghost-button ink
    // and reaches AA on `bg_app` and on the composited hover tint in both themes.
    row()
        .key("diagnostics-link")
        // Distinct from the host link's `data-testid="diagnostics-link"`.
        .test_id("diagnostics-link-island")
        .w_full()
        .h_full()
        .center()
        .fill(fill)
        .hover_fill(hover_fill)
        // daisyUI `.btn-sm` corners (`--radius-field` 0.5rem = radius-sm).
        .radius(t.radius_sm())
        // The host link's text is the sole accessible representation; hiding
        // the whole mirror also removes every potential focusable node.
        .a11y_hidden()
        .child(
            text(p.label_text.clone())
                .key("diagnostics-link-label")
                .test_id("diagnostics-link-label")
                .font(LABEL_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> DiagnosticsLinkState {
    DiagnosticsLinkState::from_props(
        parse_props(r#"{"labelText":"Diagnostics","seat":32}"#).expect("valid demo props"),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_diagnostics_link() {
    rune::run(rune::AppSpec::new(
        "OpenChat Diagnostics Link",
        (112.0, 32.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "diagnostics_link_tests.rs"]
mod tests;
