use super::*;
use crate::theme::Tokens;
use rune::{Cx, Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (440.0, 240.0);

#[derive(Default)]
struct NoticeState {
    dismissed: usize,
}

fn view(_: &NoticeState, cx: &mut Cx<NoticeState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    notice_stack(
        "notices",
        [
            notice(
                tokens,
                &kit,
                NoticeTone::Info,
                "Saved",
                "Your settings are up to date.",
                "info-notice",
                None::<(String, fn(&mut NoticeState))>,
            ),
            notice(
                tokens,
                &kit,
                NoticeTone::Error,
                "Could not save",
                "Try again.",
                "error-notice",
                Some(("Dismiss".into(), |state: &mut NoticeState| {
                    state.dismissed += 1
                })),
            ),
        ],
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
fn tone_roles_and_caller_copy_are_exposed() {
    for dark in [false, true] {
        let mut runtime = Runtime::new(NoticeState::default(), view, SIZE, Env::new(dark, 1.0));
        runtime.frame(0.0);
        let tree = runtime.accessibility_json();
        assert_eq!(
            by_key(&tree, "info-notice")
                .and_then(|node| node.get("role"))
                .and_then(Value::as_str),
            Some("status")
        );
        assert_eq!(
            by_key(&tree, "error-notice")
                .and_then(|node| node.get("role"))
                .and_then(Value::as_str),
            Some("alert")
        );
        assert_eq!(
            by_key(&tree, "info-notice-title")
                .and_then(|node| node.get("name"))
                .and_then(Value::as_str),
            Some("Saved")
        );
        assert_eq!(
            by_key(&tree, "error-notice-message")
                .and_then(|node| node.get("name"))
                .and_then(Value::as_str),
            Some("Try again.")
        );
        let dismiss = by_key(&tree, "error-notice-dismiss").expect("dismiss button");
        assert_eq!(dismiss.get("role").and_then(Value::as_str), Some("button"));
        assert_eq!(dismiss.get("name").and_then(Value::as_str), Some("Dismiss"));
        let target = runtime
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some("error-notice-dismiss"))
            .expect("dismiss target");
        assert!(target.rect[3] >= 44.0);
        let elements = runtime.elements();
        let info = elements
            .iter()
            .find(|element| element.key.as_deref() == Some("info-notice"))
            .expect("info row");
        let error = elements
            .iter()
            .find(|element| element.key.as_deref() == Some("error-notice"))
            .expect("error row");
        assert!(
            error.rect[1] >= info.rect[1] + info.rect[3] + 7.5,
            "stack keeps its 8 pt gap"
        );
    }
}

#[test]
fn dismiss_uses_the_caller_handler() {
    let mut runtime = Runtime::new(NoticeState::default(), view, SIZE, Env::new(true, 1.0));
    runtime.frame(0.0);
    runtime.click("error-notice-dismiss");
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.dismissed, 1);
}

#[test]
fn palette_text_and_dismiss_focus_clear_contrast_floors_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        for tone in [
            NoticeTone::Info,
            NoticeTone::Success,
            NoticeTone::Warning,
            NoticeTone::Error,
        ] {
            let palette = colors(&kit, tone);
            assert!(
                tokens.contrast(palette.fg, palette.bg) >= 4.5,
                "fg/bg dark={dark} {tone:?} fg={:?} bg={:?} ratio={}",
                palette.fg,
                palette.bg,
                tokens.contrast(palette.fg, palette.bg)
            );
            assert!(
                tokens.contrast(kit.c.border_focus, palette.bg) >= 3.0,
                "focus/bg dark={dark} {tone:?} focus={:?} bg={:?} ratio={}",
                kit.c.border_focus,
                palette.bg,
                tokens.contrast(kit.c.border_focus, palette.bg)
            );
        }
    }
}
