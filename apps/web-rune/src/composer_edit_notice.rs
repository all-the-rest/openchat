//! The composer's "editing a message" notice as a Rune island (#165, #261).
//! The React host keeps `data-testid="composer-editing"`, the `--composer-edit-seat`
//! CSS variable, all i18n strings, `cancelEdit()` with its draft/caret restore
//! and the strict `{action:"cancel"}` change listener; the island renders the
//! localized label and the cancel button and reports presses as
//! `openchat-composer-edit-notice-change`.
//!
//! A canvas cannot size itself to its content at this revision, so the host
//! passes an explicit `seat` in points (30 fine pointer, 50 coarse pointer,
//! each including 6 pt of focus-ring slack = 3 pt per side). All text uses `text_secondary`
//! rather than `text_muted`, which fails AA on light `bg_app`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, Tx, el, row, text};

use crate::theme::{Tokens, opaque_over};

/// The change event the React host listens for.
pub const CHANGE_EVENT: &str = "openchat-composer-edit-notice-change";

/// Focus-ring slack mirrored by `--composer-edit-seat` in `Composer.tsx`:
/// Rune's default keyboard ring is 3 pt outside the border box, so 3 pt per
/// side keeps it inside the seat without clipping.
pub const FOCUS_RING: f32 = 6.0;

/// Host seat bounds; mirrored by `Composer.tsx`.
pub const MIN_SEAT: i32 = 30;
pub const MAX_SEAT: i32 = 80;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComposerEditNoticeProps {
    /// `t("composer.editing")`, already localized.
    pub label: String,
    /// `t("composer.cancelEdit")`, already localized.
    pub cancel_label: String,
    /// Content height plus focus-ring slack, in points.
    pub seat: i32,
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("composer edit notice needs a string `{name}`"))?;
    if text.is_empty() {
        return Err(format!("composer edit notice needs a non-empty `{name}`"));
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
            "composer edit notice `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly the three host props: no ids, credentials or extras.
pub fn parse_props(raw: &str) -> Result<ComposerEditNoticeProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("composer edit notice props must be an object".into()),
    };
    let props = ComposerEditNoticeProps {
        label: required_non_empty(&value, "label")?,
        cancel_label: required_non_empty(&value, "cancelLabel")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err("composer edit notice needs exactly label, cancelLabel and seat".into());
    }
    Ok(props)
}

/// The validated intent exactly as the React host receives it.
pub fn action_detail() -> Value {
    crate::events::action_event_value("cancel", Value::Object(Vec::new()))
        .expect("static composer-edit event is valid")
}

pub struct ComposerEditNoticeState {
    pub props: ComposerEditNoticeProps,
    /// The last emitted intent, for native tests (wasm dispatches a DOM event).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ComposerEditNoticeState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        host: rune::web::IslandHost,
        props: ComposerEditNoticeProps,
    ) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ComposerEditNoticeProps) -> Self {
        Self { props, last: None }
    }

    pub fn cancel(&mut self) {
        let detail = action_detail();
        self.last = Some(detail.clone());
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(
            &self.host,
            CHANGE_EVENT,
            "cancel",
            Value::Object(Vec::new()),
        )
        .ok();
    }

    pub fn apply(&mut self, props: ComposerEditNoticeProps) {
        self.props = props;
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut ComposerEditNoticeState,
    props: ComposerEditNoticeProps,
    tx: &mut Tx,
) {
    state.apply(props);
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &ComposerEditNoticeState, cx: &mut Cx<ComposerEditNoticeState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    let content_h = p.seat as f32 - FOCUS_RING;
    // Rune derives the canvas clear colour from the root fill; a translucent
    // light token painted directly would clear unpainted seats to opaque black.
    // Root stays `bg_app`, and hover/press tints are precomposited over it.
    let hover_fill = opaque_over(t.bg_hover(), t.bg_app());
    let press_fill = opaque_over(t.bg_selected(), t.bg_app());

    row()
        .key("composer-edit-notice")
        .w_full()
        .h_full()
        .center_y()
        .gap(8.0)
        .px(8.0)
        .fill(t.bg_app())
        .child(
            text(p.label.clone())
                .key("composer-edit-label")
                .truncate()
                .min_w(0.0)
                .font(type_::BODY)
                .color(t.text_secondary()),
        )
        .child(
            el()
                .key("composer-edit-cancel")
                .test_id("composer-edit-cancel")
                .role("button")
                .label(p.cancel_label.clone())
                .focusable(true)
                .press_on_return()
                .h(content_h)
                .center()
                .px(8.0)
                .radius(t.radius_sm())
                .hover_fill(hover_fill)
                .press_fill(press_fill)
                .on_press(|s: &mut ComposerEditNoticeState, _tx: &mut Tx| s.cancel())
                .child(
                    text(p.cancel_label.clone())
                        .key("composer-edit-cancel-text")
                        .font(type_::BODY)
                        .color(t.text_secondary()),
                ),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ComposerEditNoticeState {
    ComposerEditNoticeState::from_props(
        parse_props(
            r#"{
                "label": "Editing a message. Sending creates a new branch.",
                "cancelLabel": "Cancel",
                "seat": 30
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_composer_edit_notice() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Composer Edit Notice",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "composer_edit_notice_tests.rs"]
mod tests;
