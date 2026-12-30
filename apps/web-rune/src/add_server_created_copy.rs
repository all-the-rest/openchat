//! Post-create status paragraph of `AddServerCreatedPhase` on `/apps` as one
//! Rune island (#165, #261). The React host keeps the focus-on-mount `<h3
//! ref={headingRef} tabIndex={-1}>` carrying the arbitrary `created.name`, the
//! `<p role="status" aria-live="polite" data-testid="apps-add-test-ready">`
//! live region, the tools `<div>` with its `<ul>`/badges and all
//! unavailable/loading/failed/empty branches, the test `<h4>` + button +
//! `ErrorBanner`s, `apps-add-done`, `onTest`/`onClose` and all i18n. Only the
//! single `text-sm text-secondary` status paragraph directly below the heading
//! is painted here, inside an `aria-hidden` overlay in a `relative` wrapper
//! below the `<h3>` so the heading's focus indicator and accessible name are
//! never covered. When the conservative host estimate exceeds 160 pt, the host
//! keeps the `break-words` DOM copy visible and omits the island (the card
//! scrolls via `max-h-[calc(100dvh-2rem)] overflow-y-auto`).
//!
//! Props are strictly `{bodyText, seat}`: `bodyText` is host-resolved via `t()`
//! (`apps.add.created` or `apps.add.createdActive`, selected by
//! `created.status` host-side), and `seat` is the exact integer from
//! `addServerCreatedCopySeat(bodyText)` in `AddServerCreatedPhase.tsx`, mirrored
//! by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No server name, id, status
//! enum, tool list or callback crosses the boundary; `apply_props` updates both
//! the text and the seat on the same mounted island when the variant changes.
//! The root is `.a11y_hidden()` with no tab stops, so the host `<p>` is the
//! sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::Tokens;

/// Host seat bounds in points, mirrored by `addServerCreatedCopySeat` in
/// `AddServerCreatedPhase.tsx`.
pub const MIN_SEAT: i32 = 20;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 254 pt card copy column
/// (320 px viewport − 32 pt fixed inset `p-4` sides − 2 pt card `border-subtle`
/// − 32 pt card `p-4`), mirrored by `AddServerCreatedPhase.tsx`. At 18 columns,
/// each gets 14.1 pt, wider than one em of the 14 px (10.5 pt) `text-sm` body,
/// leaving margin for wide CJK and emoji glyphs; ZWJ sequences count their
/// component code points separately, which errs toward a taller seat.
pub const BODY_COLUMNS: usize = 18;
/// React's `text-sm` / `--text-sm--line-height` (14 px, 400, 20 px).
pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);

/// React's `text-sm` line height in points.
pub const BODY_LINE: i32 = 20;

/// Minimum WCAG AA contrast for the body ink on the opaque `bg_elevated` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AddServerCreatedCopyProps {
    /// Already localized `apps.add.created` or `apps.add.createdActive`.
    pub body_text: String,
    /// Exact host-computed copy height in points, 20..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `addServerCreatedCopySeat(bodyText)` in
/// `AddServerCreatedPhase.tsx`: 20 pt per `text-sm` line over 18 conservative
/// code-point columns. Return `None` when the uncapped height exceeds 160 pt so
/// the host can keep the `break-words` DOM copy visible and omit the canvas;
/// otherwise return the required height, floored at 20 pt.
pub fn host_seat(body: &str) -> Option<i32> {
    let lines = body.chars().count().div_ceil(BODY_COLUMNS).max(1);
    let required = BODY_LINE * lines as i32;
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
        .ok_or_else(|| format!("add server created copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("add server created copy needs a non-empty `{name}`"));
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
            "add server created copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `bodyText` and `seat`, rejecting missing or extra fields.
pub fn parse_props(raw: &str) -> Result<AddServerCreatedCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("add server created copy props must be an object".into()),
    };
    let props = AddServerCreatedCopyProps {
        body_text: required_non_empty(&value, "bodyText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("add server created copy needs exactly bodyText and seat".into());
    }
    Ok(props)
}

pub struct AddServerCreatedCopyState {
    pub props: AddServerCreatedCopyProps,
}

impl AddServerCreatedCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: AddServerCreatedCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AddServerCreatedCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut AddServerCreatedCopyState,
    props: AddServerCreatedCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host's `bg-elevated`, with no island
/// border (the host card's `border-subtle` is the sole border).
pub fn fill(t: &Tokens) -> Color {
    t.bg_elevated()
}

/// Body uses the host's `text-secondary` → Rune `text_secondary` (AA on
/// `bg_elevated` in both themes).
pub fn body_ink(t: &Tokens) -> Color {
    t.text_secondary()
}

pub fn view(state: &AddServerCreatedCopyState, cx: &mut Cx<AddServerCreatedCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned to track the host p.
    // No scroll viewport inside `aria-hidden`: the host reserves exactly the
    // conservative seat, and oversized copy stays in host DOM.
    col()
        .key("add-server-created-copy")
        .test_id("add-server-created-copy")
        .w_full()
        .h_full()
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.body_text.clone())
                .key("add-server-created-copy-body")
                .test_id("add-server-created-copy-body")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(BODY_FONT)
                .color(body_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en disabled-status string and its exact
/// `addServerCreatedCopySeat` result (60 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "bodyText": "Server added. It starts disabled until it connects.",
    "seat": 60
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AddServerCreatedCopyState {
    AddServerCreatedCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_add_server_created_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Add Server Created Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "add_server_created_copy_tests.rs"]
mod tests;
