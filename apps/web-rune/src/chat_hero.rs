//! The shared chat hero as a Rune island (#165, #261). Heading and one-line
//! pitch are shown by the landing page and an empty chat; the level stays a
//! host prop because the landing page owns the page `h1`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, text};

use crate::i18n;
use crate::theme::Tokens;

/// Heading level: the landing page owns `h1`; an empty chat nests below its
/// session title.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Level {
    #[default]
    H1,
    H2,
}

impl Level {
    fn as_str(self) -> &'static str {
        match self {
            Level::H1 => "h1",
            Level::H2 => "h2",
        }
    }

    /// The ARIA heading level, so the h1/h2 distinction survives the flip.
    fn aria(self) -> u32 {
        match self {
            Level::H1 => 1,
            Level::H2 => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ChatHeroProps {
    pub level: Level,
}

pub fn parse_props(raw: &str) -> Result<ChatHeroProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("chat hero props must be an object".into());
    }
    let level = match value.get("level").and_then(Value::as_str) {
        Some("h2") => Level::H2,
        _ => Level::H1,
    };
    Ok(ChatHeroProps { level })
}

pub struct ChatHeroState {
    pub props: ChatHeroProps,
}

impl ChatHeroState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ChatHeroProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ChatHeroProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ChatHeroState, props: ChatHeroProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &ChatHeroState, cx: &mut Cx<ChatHeroState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let level = state.props.level.as_str();
    // The island owns its whole canvas: an unpainted seat clears to black. The
    // landing page and the empty chat are both `bg-app`, so the hero paints the
    // same and centres its two lines in the seat.
    col()
        .w_full()
        .h_full()
        .center()
        .gap(8.0)
        .fill(t.bg_app())
        .test_id("chat-hero")
        .child(
            text(i18n::text(i18n::key("landing.heading")))
                .key(format!("chat-hero-heading-{level}"))
                .role("heading")
                .level(state.props.level.aria())
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(i18n::key("landing.description")))
                .key("chat-hero-description")
                .test_id("chat-hero-description")
                .font(type_::BODY)
                .color(t.text_muted()),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ChatHeroState {
    ChatHeroState::from_props(ChatHeroProps::default())
}

/// Native preview entry (`cargo run --bin ...` style, see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_chat_hero() {
    rune::run(rune::AppSpec::new(
        "OpenChat Chat Hero",
        (390.0, 240.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    // The shipped seat (apps/web/src/components/ChatHero.tsx): one hero block.
    const SIZE: (f32, f32) = (640.0, 64.0);

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn props_parse_the_heading_level() {
        assert_eq!(parse_props("{}").unwrap().level, Level::H1);
        assert_eq!(parse_props(r#"{"level":"h2"}"#).unwrap().level, Level::H2);
        assert_eq!(parse_props(r#"{"level":"h1"}"#).unwrap().level, Level::H1);
        assert!(parse_props("[]").is_err());
    }

    fn h1_state() -> ChatHeroState {
        ChatHeroState::from_props(ChatHeroProps { level: Level::H1 })
    }

    fn h2_state() -> ChatHeroState {
        ChatHeroState::from_props(ChatHeroProps { level: Level::H2 })
    }

    #[test]
    fn view_renders_the_shared_pitch_at_both_levels() {
        let cases: [(fn() -> ChatHeroState, &str); 2] =
            [(h1_state, "chat-hero-heading-h1"), (h2_state, "chat-hero-heading-h2")];
        for (state, key) in cases {
            let mut rt: Runtime<ChatHeroState> =
                rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
                    .headless_runtime(SIZE, Env::new(true, 1.0));
            rt.frame(0.0);
            let tree = rt.accessibility_json();
            let heading = by_key(&tree, key).expect("the heading is in the tree");
            assert_eq!(heading.get("level").and_then(Value::as_u64), Some(if key.ends_with("h1") { 1 } else { 2 }));
            // Centred in the seat, not flushed to its top-left corner: before
            // the canvas fix the hero started at (0, 0) and painted black.
            let bounds = heading
                .get("bounds")
                .and_then(Value::as_array)
                .expect("the heading has bounds");
            let number = |value: &Value| match value {
                Value::Float(f) => *f,
                Value::Int(i) => *i as f64,
                Value::Uint(u) => *u as f64,
                _ => f64::NAN,
            };
            assert!(number(&bounds[0]) > 0.0, "the heading is centred horizontally");
            assert!(number(&bounds[1]) > 0.0, "the heading is centred vertically");
            assert!(by_key(&tree, "chat-hero-description").is_some());
        }
    }
}
