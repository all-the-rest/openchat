//! The root proof surface (`openchat-surface` island): the first OpenChat
//! surface on Rune (slice S1). Moved out of `lib.rs` in the C1 foundation
//! restructure so `lib.rs` stays the thin registration root. The React host
//! on the `/rune` proof route mounts it; the full-app harness lives in
//! `crate::app`.

use rune::{
    Cx, El, col, el, row,
    rune_json::{self, Value},
    text,
    tok::type_,
};

use crate::theme::Tokens;
use crate::{i18n, t};

/// Typed props decoded from the JSON object the React host passes in.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SurfaceProps {
    pub queued: u32,
}

/// Decodes [`SurfaceProps`] with Rune's built-in JSON parser (no serde needed).
pub fn parse_props(json: &str) -> Result<SurfaceProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("surface props must be a JSON object".into());
    }
    Ok(SurfaceProps {
        queued: value
            .get("queued")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .try_into()
            .unwrap_or(u32::MAX),
    })
}

/// Everything the island shows. Rune has no hooks: one owned state struct,
/// one pure `view`, handlers mutate `&mut State`.
pub struct State {
    pub props: SurfaceProps,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl State {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: SurfaceProps) -> Self {
        Self { props, host }
    }

    pub fn enqueue(&mut self) {
        self.props.queued = self.props.queued.saturating_add(1);
        #[cfg(target_arch = "wasm32")]
        {
            let payload = Value::Object(vec![(
                "queued".into(),
                Value::Int(self.props.queued.into()),
            )]);
            crate::events::emit_action_event(
                &self.host,
                "openchat-surface-change",
                "enqueue",
                payload,
            )
            .ok();
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut State, props: SurfaceProps, _tx: &mut rune::Tx) {
    state.props = props;
}

pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let [top, right, bottom, left] = cx.safe_area();
    col()
        .w_full()
        .h_full()
        .gap(12.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .child(
            row()
                .key("header")
                .role("toolbar")
                .label("OpenChat")
                .w_full()
                .center_y()
                .child(
                    text("OpenChat")
                        .key("title")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                ),
        )
        .child(
            text(t!("app.tagline"))
                .key("tagline")
                .font(type_::LABEL)
                .color(t.text_secondary()),
        )
        .child(
            text(i18n::format(
                i18n::key("surface.queued"),
                &[("count", i18n::Arg::Int(s.props.queued.into()))],
            ))
            .key("queued")
            .font(type_::BODY)
            .color(t.text_secondary()),
        )
        .child(
            el().key("enqueue")
                .role("button")
                .label(t!("surface.enqueue"))
                .test_id("rune-enqueue")
                .focusable(true)
                .press_on_return()
                .px(14.0)
                .py(8.0)
                .radius(8.0)
                .fill(t.bg_surface())
                .hover_fill(t.bg_hover())
                .press_fill(t.bg_selected())
                // The ring is opaque and contrasts with the page, button
                // surface, and both interaction fills in each appearance.
                .focus_ring(2.0, 2.0, t.text_primary())
                .on_press(|s: &mut State, _tx: &mut rune::Tx| s.enqueue())
                .child(
                    text(t!("surface.enqueue"))
                        .font(type_::LABEL)
                        .color(t.text_primary()),
                ),
        )
}

/// Native runner for local iteration and headless trees.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_app() {
    rune::run(rune::AppSpec::new(
        "OpenChat",
        (390.0, 760.0),
        || State {
            props: SurfaceProps::default(),
        },
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime, rune_json::Value};

    const DT: f64 = 1.0 / 60.0;
    const SIZE: (f32, f32) = (390.0, 760.0);

    fn app() -> rune::App<State> {
        rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || State {
                props: SurfaceProps::default(),
            },
            view,
        ))
    }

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
    fn props_parse_from_json() {
        assert_eq!(parse_props(r#"{"queued":3}"#).unwrap().queued, 3);
        assert_eq!(parse_props("{}").unwrap().queued, 0);
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn surface_renders_and_button_updates_state() {
        let _locale = crate::i18n::locale_lock();
        let mut rt: Runtime<State> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);

        let tree = rt.accessibility_json();
        assert!(by_key(&tree, "title").is_some(), "title is in the tree");
        let tagline = by_key(&tree, "tagline").expect("tagline from the i18n catalog");
        assert_eq!(
            tagline.get("name").and_then(Value::as_str),
            Some("A workspace for your agent.")
        );
        let button = by_key(&tree, "enqueue").expect("enqueue button");
        assert_eq!(
            button.get("name").and_then(Value::as_str),
            Some(crate::t!("surface.enqueue"))
        );

        rt.click("enqueue");
        rt.frame(DT);
        assert_eq!(rt.state.props.queued, 1, "press handler mutated state");

        let after = rt.accessibility_json();
        let queued = by_key(&after, "queued").expect("queued label");
        assert!(
            queued.to_string().contains("Queued messages: 1"),
            "label shows the new count: {queued}"
        );
    }

    #[test]
    fn focus_ring_ink_clears_three_to_one_on_adjacent_and_interaction_surfaces() {
        for dark in [false, true] {
            let tokens = Tokens::resolve(dark);
            let hover = crate::theme::opaque_over(tokens.bg_hover(), tokens.bg_surface());
            let pressed = crate::theme::opaque_over(tokens.bg_selected(), tokens.bg_surface());
            let focus_ink = tokens.text_primary();
            for surrounding in [tokens.bg_app(), tokens.bg_surface(), hover, pressed] {
                assert!(
                    tokens.contrast(focus_ink, surrounding) >= 3.0,
                    "focus ring contrast failed in dark={dark} against {surrounding:?}"
                );
            }
        }
    }
}
