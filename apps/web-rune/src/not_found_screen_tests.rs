use super::*;
use crate::{
    app::{self, AppState},
    i18n,
};
use rune::{Cx, Env, Runtime, rune_json::Value};

const SIZE: (f32, f32) = (390.0, 760.0);

struct ScreenCopy {
    title: String,
    body: String,
    new_chat: String,
    search_chats: String,
}

fn copy(path: &str) -> ScreenCopy {
    let path = bounded_path(path);
    ScreenCopy {
        title: i18n::text(i18n::key("notFound.title")).to_owned(),
        body: i18n::format(
            i18n::key("notFound.description"),
            &[("path", i18n::Arg::Text(&path))],
        ),
        new_chat: i18n::text(i18n::key("notFound.newChat")).to_owned(),
        search_chats: i18n::text(i18n::key("notFound.searchChats")).to_owned(),
    }
}

fn screen_view(state: &ScreenCopy, cx: &mut Cx<ScreenCopy>) -> El {
    view(
        Tokens::resolve(cx.system_dark()),
        &state.title,
        &state.body,
        &state.new_chat,
        &state.search_chats,
        [0.0; 4],
    )
}

fn runtime(state: ScreenCopy, dark: bool) -> Runtime<ScreenCopy> {
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, screen_view)
        .with_state(state)
        .headless_runtime(SIZE, Env::new(dark, 1.0));
    runtime.frame(0.0);
    runtime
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
fn pathname_bound_is_eighty_unicode_scalar_values() {
    let exact = "a".repeat(PATH_LIMIT);
    assert_eq!(bounded_path(&exact), exact);

    let over = "a".repeat(PATH_LIMIT + 1);
    assert_eq!(bounded_path(&over), format!("{}…", "a".repeat(PATH_LIMIT)));

    let multibyte = "é".repeat(PATH_LIMIT + 1);
    assert_eq!(
        bounded_path(&multibyte),
        format!("{}…", "é".repeat(PATH_LIMIT))
    );
}

#[test]
fn renders_localized_heading_description_and_action_links() {
    let state = copy("/missing");
    let expected = ScreenCopy {
        title: i18n::text(i18n::key("notFound.title")).to_owned(),
        body: i18n::format(
            i18n::key("notFound.description"),
            &[("path", i18n::Arg::Text("/missing"))],
        ),
        new_chat: i18n::text(i18n::key("notFound.newChat")).to_owned(),
        search_chats: i18n::text(i18n::key("notFound.searchChats")).to_owned(),
    };
    let screen_runtime = runtime(state, false);
    let tree = screen_runtime.accessibility_json();

    let heading = by_key(&tree, "not-found-title").expect("not-found heading");
    assert_eq!(heading.get("role").and_then(Value::as_str), Some("heading"));
    assert_eq!(heading.get("level").and_then(Value::as_u64), Some(1));
    assert_eq!(
        heading.get("name").and_then(Value::as_str),
        Some(expected.title.as_str())
    );
    // React text-2xl title: one line box is the 33pt line height, not the
    // generic 13pt TITLE token.
    let elements = screen_runtime.elements();
    let heading_element = elements
        .iter()
        .find(|element| element.key.as_deref() == Some("not-found-title"))
        .expect("heading element");
    assert!(
        heading_element.rect[3] >= 30.0,
        "title line box should be ~33pt, was {:?}",
        heading_element.rect
    );
    assert_eq!(
        by_key(&tree, "not-found-description")
            .and_then(|node| node.get("name"))
            .and_then(Value::as_str),
        Some(expected.body.as_str())
    );
    assert_eq!(
        by_key(&tree, "not-found-new-chat")
            .and_then(|node| node.get("name"))
            .and_then(Value::as_str),
        Some(expected.new_chat.as_str())
    );
    assert_eq!(
        by_key(&tree, "not-found-search-chats")
            .and_then(|node| node.get("name"))
            .and_then(Value::as_str),
        Some(expected.search_chats.as_str())
    );
    assert_eq!(
        i18n::text_in(i18n::locale_index("de"), i18n::key("notFound.title")),
        "Seite nicht gefunden"
    );
    let german = ScreenCopy {
        title: i18n::text_in(i18n::locale_index("de"), i18n::key("notFound.title")).to_owned(),
        body: expected.body,
        new_chat: expected.new_chat,
        search_chats: expected.search_chats,
    };
    let german_tree = runtime(german, false).accessibility_json();
    assert_eq!(
        by_key(&german_tree, "not-found-title")
            .and_then(|node| node.get("name"))
            .and_then(Value::as_str),
        Some("Seite nicht gefunden")
    );
}

#[test]
fn action_links_have_link_role_and_forty_four_point_hit_targets() {
    let runtime = runtime(copy("/missing"), false);
    let tree = runtime.accessibility_json();

    // The headless accessibility JSON does not surface link hrefs (only the
    // web mirror does); destinations are the "/" and "/search" arguments
    // passed to the link facade in not_found_screen::view.
    for key in ["not-found-new-chat", "not-found-search-chats"] {
        let link = by_key(&tree, key).unwrap_or_else(|| panic!("missing {key}"));
        assert_eq!(link.get("role").and_then(Value::as_str), Some("link"));
        let element = runtime
            .elements()
            .into_iter()
            .find(|element| element.key.as_deref() == Some(key))
            .unwrap_or_else(|| panic!("missing live element {key}"));
        assert!(
            element.rect[3] >= 44.0,
            "{key} hit target: {:?}",
            element.rect
        );
    }
}

#[test]
fn muted_body_ink_meets_aa_on_the_app_background_in_both_themes() {
    for dark in [false, true] {
        let tokens = Tokens::resolve(dark);
        assert!(
            tokens.contrast(body_ink(tokens), tokens.bg_app()) >= 4.5,
            "body ink must meet WCAG AA for dark={dark}"
        );
    }
}

#[test]
fn arrival_focus_lands_on_the_negative_tab_index_heading() {
    // Exercises the same helper the wasm URL-change hook calls; the hook
    // itself is target-gated glue around this pure decision.
    let mut runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(AppState::default())
        .headless_runtime(SIZE, Env::new(false, 1.0));
    runtime.frame(0.0);
    runtime.update(|state, tx| {
        state.apply_url("/nope");
        app::arrival_focus(state, tx, &crate::app_router::Route::Home);
    });
    runtime.frame(1.0 / 60.0);
    let tree = runtime.accessibility_json();
    let heading = by_key(&tree, "not-found-title").expect("heading after arrival focus");
    assert!(
        heading["states"]
            .as_array()
            .is_some_and(|states| states.iter().any(|state| state == "focused")),
        "heading states were: {:?}",
        heading["states"]
    );
}

#[test]
fn long_path_is_bounded_and_only_not_found_replaces_the_app_skeleton() {
    let not_found = AppState::from_url("/nope");
    let mut not_found_runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(not_found)
        .headless_runtime(SIZE, Env::new(false, 1.0));
    not_found_runtime.frame(0.0);
    let not_found_tree = not_found_runtime.accessibility_json();
    assert!(by_key(&not_found_tree, "not-found-screen").is_some());
    assert!(by_key(&not_found_tree, "app-route").is_none());
    assert!(
        by_key(&not_found_tree, "not-found-description")
            .and_then(|node| node.get("name"))
            .and_then(Value::as_str)
            .is_some_and(|description| description.contains("/nope"))
    );

    let path = format!("/{}?private=query#fragment", "x".repeat(PATH_LIMIT));
    let bounded_path = AppState::from_url(&path);
    let mut bounded_runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(bounded_path)
        .headless_runtime(SIZE, Env::new(false, 1.0));
    bounded_runtime.frame(0.0);
    let tree = bounded_runtime.accessibility_json();
    let description = by_key(&tree, "not-found-description")
        .and_then(|node| node.get("name"))
        .and_then(Value::as_str)
        .expect("bounded not-found description");
    assert!(description.contains(&format!("{}…", "x".repeat(PATH_LIMIT - 1))));
    assert!(!description.contains(&"x".repeat(PATH_LIMIT)));
    assert!(!description.contains("private=query"));
    assert!(!description.contains("fragment"));

    let home = AppState::from_url("/");
    let mut home_runtime = rune::AppSpec::without_init("OpenChat", SIZE, app::view)
        .with_state(home)
        .headless_runtime(SIZE, Env::new(false, 1.0));
    home_runtime.frame(0.0);
    let home_tree = home_runtime.accessibility_json();
    assert!(by_key(&home_tree, "not-found-screen").is_none());
    let route = by_key(&home_tree, "app-route").expect("home skeleton path");
    assert_eq!(route.get("name").and_then(Value::as_str), Some("/"));
}
