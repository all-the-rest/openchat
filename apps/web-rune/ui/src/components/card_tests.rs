use super::*;
use crate::theme::Tokens;
use rune::{Cx, El, Env, Runtime, rune_json::Value};

fn view(_: &(), cx: &mut Cx<()>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    card(
        tokens,
        &kit,
        "account-card",
        rune::text("Account details").key("card-content"),
    )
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
fn card_uses_surface_tokens_and_keeps_caller_content_keyed() {
    for dark in [false, true] {
        let mut runtime = Runtime::new((), view, (360.0, 140.0), Env::new(dark, 1.0));
        runtime.frame(0.0);
        assert!(by_key(&runtime.accessibility_json(), "card-content").is_some());
        let tokens = Tokens::resolve(dark);
        let root = runtime
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some("account-card"))
            .expect("card root");
        assert_eq!(root.fill, surface_tokens::fill(tokens, Surface::Surface));
        assert!(tokens.contrast(tokens.text_primary(), root.fill) >= 4.5);
    }
}
