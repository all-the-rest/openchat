//! The transcript's reasoning block as a Rune island (#165, #261). It is a
//! disclosure: a full-width header button with the "Reasoning" title, a
//! streaming indicator while the model reasons, and a scrollable panel with
//! the reasoning text. The host keeps the i18n catalogue and passes every
//! visible string in, and it owns the expanded state: the island renders the
//! `expanded` prop, the header reports a toggle as `openchat-reasoning-block-
//! change`, and the host passes the new state back with the updated props.
//! The host also passes the panel's anchor id (`panelId`), so the header's
//! `aria-controls` always names the panel's DOM node and two blocks on one
//! page stay distinct. A polite announcement (`Tx::announce`) fires once when
//! streaming begins — on initial mount or on a false → true props update — and
//! never repeats on text deltas or settling.
//!
//! A Rune island canvas cannot size itself to its content at this revision, so
//! the seat is explicit: 32 pt (the header row) collapsed, 416 pt expanded
//! (32 pt header + the 384 pt panel cap React had as `max-h-96`). The host's
//! React effect opens the disclosure while streaming and collapses it when the
//! message settles, as the React component did.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, LiveRegion, ScrollSpec, Tx, col, el, row, text};

use crate::theme::Tokens;

/// The change event the React host listens for (the detail is the next
/// `expanded` value).
pub const CHANGE_EVENT: &str = "openchat-reasoning-block-change";

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ReasoningBlockProps {
    /// "Reasoning", already localized.
    pub title: String,
    /// "Reasoning in progress", already localized; only shown while streaming.
    pub streaming_text: String,
    /// The reasoning text. May be empty at the start of a stream.
    pub text: String,
    /// The model is still reasoning: the header shows the indicator.
    pub streaming: bool,
    /// Host-owned disclosure state; the island renders it and reports toggles.
    pub expanded: bool,
    /// The panel's anchor id, unique per block and safe as a Rune/DOM id.
    pub panel_id: String,
}

fn non_empty(value: &Value, name: &str, context: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context} needs a non-empty `{name}`"))
}

fn anchor_id(value: &Value, name: &str, context: &str) -> Result<String, String> {
    let id = non_empty(value, name, context)?;
    if !id
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(format!(
            "{context} `{name}` must use only ASCII letters, digits, `-` and `_`"
        ));
    }
    Ok(id)
}

pub fn parse_props(raw: &str) -> Result<ReasoningBlockProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("reasoning block props must be an object".into());
    }
    let text = match value.get("text") {
        Some(Value::String(text)) => text.clone(),
        Some(_) => return Err("reasoning block `text` must be a string".into()),
        None => return Err("reasoning block needs `text`".into()),
    };
    let streaming = match value.get("streaming") {
        Some(Value::Bool(streaming)) => *streaming,
        Some(_) => return Err("reasoning block `streaming` must be a boolean".into()),
        None => return Err("reasoning block needs `streaming`".into()),
    };
    let expanded = match value.get("expanded") {
        Some(Value::Bool(expanded)) => *expanded,
        Some(_) => return Err("reasoning block `expanded` must be a boolean".into()),
        None => return Err("reasoning block needs `expanded`".into()),
    };
    Ok(ReasoningBlockProps {
        title: non_empty(&value, "title", "reasoning block")?,
        streaming_text: non_empty(&value, "streamingText", "reasoning block")?,
        text,
        streaming,
        expanded,
        panel_id: anchor_id(&value, "panelId", "reasoning block")?,
    })
}

/// The validated disclosure intent exactly as the React host receives it.
pub fn expanded_detail(expanded: bool) -> Value {
    crate::events::action_event_value(
        "set-expanded",
        Value::Object(vec![("expanded".into(), Value::Bool(expanded))]),
    )
    .expect("static reasoning expansion event is valid")
}

pub struct ReasoningBlockState {
    pub props: ReasoningBlockProps,
    /// The last emitted detail, for the native tests (the wasm host dispatches
    /// it as a DOM event instead).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ReasoningBlockState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: ReasoningBlockProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ReasoningBlockProps) -> Self {
        Self { props, last: None }
    }

    /// Host props replace the current ones wholesale: the host owns the
    /// disclosure state and every other prop.
    pub fn apply(&mut self, props: ReasoningBlockProps) {
        self.props = props;
    }

    /// Applies host props and announces the start of reasoning once, on a
    /// false → true `streaming` transition. Text deltas keep `streaming` true
    /// and stay silent; settling (true → false) does not announce.
    pub fn apply_and_announce(&mut self, props: ReasoningBlockProps, tx: &mut rune::Tx) {
        let began_streaming = !self.props.streaming && props.streaming;
        let streaming_text = props.streaming_text.clone();
        self.apply(props);
        if began_streaming {
            tx.announce(streaming_text, rune::LiveRegion::Polite);
        }
    }

    pub fn toggle(&mut self) {
        let next = !self.props.expanded;
        // Optimistically render the new state until the host's updated props
        // land; the host listens for the change event and re-renders.
        self.props.expanded = next;
        let detail = expanded_detail(next);
        self.last = Some(detail.clone());
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(
            &self.host,
            CHANGE_EVENT,
            "set-expanded",
            Value::Object(vec![("expanded".into(), Value::Bool(next))]),
        )
        .ok();
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ReasoningBlockState, props: ReasoningBlockProps, tx: &mut rune::Tx) {
    state.apply_and_announce(props, tx);
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &ReasoningBlockState, cx: &mut Cx<ReasoningBlockState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let expanded = state.props.expanded;
    let panel_id = state.props.panel_id.clone();

    // A disclosure header: the whole row is the button (React's full-width
    // `button[aria-expanded][aria-controls]`), named by the title.
    let mut header = row()
        .key("reasoning-toggle")
        .role("button")
        .label(state.props.title.clone())
        .expanded(expanded)
        .controls(panel_id.clone())
        .focusable(true)
        .press_on_return()
        .on_press(|s: &mut ReasoningBlockState, _tx: &mut rune::Tx| s.toggle())
        .w_full()
        .h(32.0)
        .center_y()
        .gap(8.0)
        .px(12.0)
        .child(
            text("◇")
                .key("reasoning-icon")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        )
        .child(
            text(state.props.title.clone())
                .key("reasoning-title")
                .font(type_::LABEL)
                // The visible title is meaningful text: `text_muted` is 3.23:1
                // on light `bg-surface`, below AA for 12 pt text, while
                // `text_secondary` is 6.58:1. The chevron, dots and icon stay
                // decorative and muted.
                .color(t.text_secondary()),
        );
    if state.props.streaming {
        // Decorative dots: the one-shot polite announcement carries the meaning.
        header = header.child(
            text("…")
                .key("reasoning-streaming")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        );
    }
    header = header
        .child(el().grow(1.0))
        .child(
            text(if expanded { "▴" } else { "▾" })
                .key("reasoning-chevron")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        );

    // The panel key stays in the tree even while collapsed, so `aria-controls`
    // always resolves; only its content is conditional (React's `hidden`). The
    // label makes it a labelled group in the browser DOM mirror, not just a
    // bare group in the native tree. Rune exposes no DOM anchor without an
    // a11y node at this revision, so a labelled group is the tradeoff for a
    // resolvable `aria-controls` in both collapsed and expanded states.
    let mut panel = col()
        .key(panel_id)
        .role("group")
        .label(state.props.title.clone())
        .w_full();
    if expanded {
        panel = panel.grow(1.0).min_h(0.0).child(
            col()
                .key("reasoning-scroll")
                .w_full()
                .h_full()
                .focusable(true)
                .scroll(ScrollSpec::default())
                .border_sides([1.0, 0.0, 0.0, 0.0], t.border_subtle())
                .child(
                    text(state.props.text.clone())
                        .key("reasoning-text")
                        .wrap_anywhere()
                        .w_full()
                        .px(12.0)
                        .py(8.0)
                        .font(type_::BODY)
                        .color(t.text_secondary()),
                ),
        );
    }

    // The island owns its whole canvas: an unpainted seat clears to black.
    // The seat is exactly the card (32 pt collapsed, 416 pt expanded), so the
    // card fills it and the panel takes what the header leaves.
    let card = col()
        .key("reasoning-card")
        .w_full()
        .h_full()
        .radius(t.radius_md())
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(header)
        .child(panel);
    // Initial props are applied synchronously before mount, so an island that
    // starts mid-stream announces once here. Subsequent false → true streaming
    // transitions are announced by `apply_and_announce`; text-only updates and
    // settling stay silent.
    col().w_full().h_full().fill(t.bg_app()).child(card).on_mount(
        |s: &mut ReasoningBlockState, tx: &mut Tx| {
            if s.props.streaming {
                tx.announce(s.props.streaming_text.clone(), LiveRegion::Polite);
            }
        },
    )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ReasoningBlockState {
    ReasoningBlockState::from_props(ReasoningBlockProps {
        title: "Reasoning".into(),
        streaming_text: "Reasoning in progress".into(),
        text: "Checking the transcript before answering.".into(),
        streaming: false,
        expanded: false,
        panel_id: "reasoning-panel-demo".into(),
    })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_reasoning_block() {
    rune::run(rune::AppSpec::new(
        "OpenChat Reasoning Block",
        (390.0, 416.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "reasoning_block_tests.rs"]
mod tests;
