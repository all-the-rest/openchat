//! The visual hint text of `InstallHint` as a Rune island (#165, #261). The
//! React host keeps `role="status"`, `data-testid="install-hint"`, the safe-area
//! padding, the `beforeinstallprompt` / standalone / dismissed logic,
//! `scopedStorage`, both buttons (Install and `install-dismiss` with its
//! `aria-label`), all i18n and an `sr-only` span carrying `t("install.hint")`;
//! the island only paints the hint text.
//!
//! Rune derives the canvas clear colour from the root fill and clears unpainted
//! seats to opaque black, so the root is precomposited to opaque `bg_elevated`.
//! There are no interactive nodes or tab stops; the host's `sr-only` span is
//! the sole accessible text and the canvas is `.a11y_hidden()`.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// React's `text-xs` / `text-xs-line` (12 px / 16 px).
pub const HINT_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

/// Host seat bounds; mirrored by `installHintSeat` in `InstallHint.tsx`.
pub const MIN_SEAT: i32 = 24;
pub const MAX_SEAT: i32 = 160;

/// Minimum WCAG AA contrast for the hint text on the composited fill.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstallHintProps {
    /// `t("install.hint")`, already localized by the host; never empty.
    pub hint_text: String,
    /// Host-computed canvas height in points (36 fine pointer, 44 coarse).
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("install hint needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("install hint needs a non-empty `{name}`"));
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
            "install hint `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `hintText` and `seat`: no ids, credentials or extras.
pub fn parse_props(raw: &str) -> Result<InstallHintProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("install hint props must be an object".into()),
    };
    let props = InstallHintProps {
        hint_text: required_non_empty(&value, "hintText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("install hint needs exactly hintText and seat".into());
    }
    Ok(props)
}

pub struct InstallHintState {
    pub props: InstallHintProps,
}

impl InstallHintState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: InstallHintProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: InstallHintProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut InstallHintState,
    props: InstallHintProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &InstallHintState, cx: &mut Cx<InstallHintState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // `bg_elevated` is opaque in both appearances; precompositing over `bg_app`
    // guarantees an opaque root so Rune's derived canvas clear colour never
    // clears an unpainted seat to opaque black.
    let fill = opaque_over(t.bg_elevated(), t.bg_app());
    // `text_secondary` reaches AA on light `bg_elevated` while `text_muted`
    // fails (tests); React's row stays the accessible representation.
    col()
        .key("install-hint")
        .test_id("install-hint")
        .w_full()
        .h_full()
        .center_y()
        .fill(fill)
        .a11y_hidden()
        .child(
            text(state.props.hint_text.clone())
                .key("install-hint-text")
                .test_id("install-hint-text")
                .w_full()
                .wrap_anywhere()
                .font(HINT_FONT)
                .color(t.text_secondary())
                .a11y_hidden(),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> InstallHintState {
    InstallHintState::from_props(
        parse_props(
            r#"{
                "hintText": "Install OpenChat on this device for quick access.",
                "seat": 36
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_install_hint() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Install Hint",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "install_hint_tests.rs"]
mod tests;
