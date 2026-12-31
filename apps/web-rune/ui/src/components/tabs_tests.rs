use super::*;
use crate::theme::Tokens;
use rune::{Cx, Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (420.0, 320.0);
const OPTIONS: [(&str, &str); 3] = [
    ("general", "General"),
    ("network", "Network"),
    ("security", "Security"),
];

#[derive(Default)]
struct TabState {
    changed_to: Option<String>,
}

fn view(_: &TabState, cx: &mut Cx<TabState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    let kit = crate::kit_adapter::kit_from_tokens(tokens);
    let mut root = rune::col().gap(8.0).child(tabs(
        tokens,
        &kit,
        &OPTIONS,
        "general",
        |index, _id| format!("settings-panel-{index}"),
        "Settings sections",
        "settings-tabs",
        |state: &mut TabState, id, _| state.changed_to = Some(id.to_owned()),
    ));
    // Panels stay mounted like the React tablists (inactive contents are
    // conditional there, the tabpanel wrappers are not) so the tabs'
    // aria-controls relations resolve in the accessibility tree.
    for (index, (_id, label)) in OPTIONS.iter().enumerate() {
        root = root.child(
            rune::col()
                .key(format!("settings-panel-{index}"))
                .role("tabpanel")
                .labelled_by(format!("settings-tabs-tab-{index}"))
                .child(rune::text(*label)),
        );
    }
    root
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
fn kit_tabs_expose_tablist_tab_names_and_selected_state() {
    let mut runtime = Runtime::new(TabState::default(), view, SIZE, Env::new(true, 1.0));
    runtime.frame(0.0);
    let tree = runtime.accessibility_json();
    let wrapper = by_key(&tree, "settings-tabs").expect("tabs wrapper");
    // Kit puts the caller key on the groove wrapper (group); the tablist
    // node lives inside it.
    fn by_role<'a>(node: &'a Value, role: &str) -> Option<&'a Value> {
        if node.get("role").and_then(Value::as_str) == Some(role) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_role(child, role))
    }
    let list = by_role(wrapper, "tab-list").expect("tablist inside wrapper");
    assert_eq!(list.get("role").and_then(Value::as_str), Some("tab-list"));
    for (index, label) in ["General", "Network", "Security"].iter().enumerate() {
        let tab = by_key(&tree, &format!("settings-tabs-tab-{index}")).expect("tab");
        assert_eq!(tab.get("role").and_then(Value::as_str), Some("tab"));
        assert_eq!(tab.get("name").and_then(Value::as_str), Some(*label));
        assert_eq!(
            tab.get("controls"),
            Some(&rune::rune_json::json!([format!("settings-panel-{index}")])),
            "tab {index} must control its panel"
        );
        let panel = by_key(&tree, &format!("settings-panel-{index}")).expect("mounted tabpanel");
        assert_eq!(panel.get("role").and_then(Value::as_str), Some("tab-panel"));
        assert_eq!(panel.get("name").and_then(Value::as_str), Some(*label));
        let selected = tab
            .get("states")
            .and_then(Value::as_array)
            .is_some_and(|states| {
                states
                    .iter()
                    .any(|state| state.as_str() == Some("selected"))
            });
        assert_eq!(selected, index == 0);
        let target = runtime
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(&format!("settings-tabs-tab-{index}")))
            .expect("tab target");
        assert!(target.rect[3] >= 44.0, "tab target is at least 44 pt");
    }
}

#[test]
fn selection_passes_option_id_to_caller() {
    let mut runtime = Runtime::new(TabState::default(), view, SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime.click("settings-tabs-tab-2");
    runtime.frame(1.0 / 60.0);
    assert_eq!(runtime.state.changed_to.as_deref(), Some("security"));
}

#[test]
fn kit_focus_ink_clears_three_to_one_on_tab_surfaces_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        let kit = crate::kit_adapter::kit_from_tokens(tokens);
        for background in [kit.c.page, kit.c.bg_base, kit.c.layer_03] {
            assert!(
                tokens.contrast(kit.c.border_focus, background) >= 3.0,
                "focus contrast in dark={dark} on {background:?}"
            );
        }
    }
}
