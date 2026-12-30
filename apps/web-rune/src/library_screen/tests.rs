use super::*;
use rune::{Env, Key, KeyEvent, Mods, Runtime};
const PIN: &str = "https://files.test";
const INFO: &str = r#"{"artifacts":{"available":true,"origin":"https://files.test"}}"#;
fn item(c: char, mime: &str) -> String {
    let id = c.to_string().repeat(64);
    let sig = "A".repeat(43);
    format!(
        r#"{{"id":"{id}","title":"item {c}","mime":"{mime}","bytes":1024,"createdAt":"today","url":"{PIN}/a/{id}?exp=123&sig={sig}"}}"#
    )
}
fn mixed() -> String {
    format!(
        "[{},{},{}]",
        item('a', "image/png"),
        item('b', "application/pdf"),
        item('c', "application/octet-stream")
    )
}
fn runtime(path: &str) -> Runtime<AppState> {
    let mut rt = Runtime::new(
        AppState::from_url(path),
        crate::app::view,
        (1280., 720.),
        Env::new(false, 1.),
    );
    rt.frame(0.016);
    rt
}
fn answer(rt: &mut Runtime<AppState>, read: Read, body: Option<&str>) {
    rt.update(|s, tx| {
        let ticket = Ticket {
            visit: s.library.visit,
            seq: s.library.seq,
            read,
        };
        assert!(complete(s, tx, ticket, body))
    });
    rt.frame(0.016);
    rt.frame(0.016);
}
fn ids(rt: &Runtime<AppState>, ids: &[&str]) {
    for id in ids {
        assert!(has(rt, id), "{id}")
    }
}
fn has(rt: &Runtime<AppState>, id: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.test_id.as_deref() == Some(id))
}
fn focused(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements()
        .iter()
        .any(|e| e.focused && e.key.as_deref() == Some(key))
}
fn enter(rt: &mut Runtime<AppState>, key: &str) {
    rt.update(|_, tx| tx.focus(key.to_owned(), false));
    rt.frame(0.016);
    rt.key(KeyEvent {
        key: Key::Enter,
        mods: Mods::default(),
    });
    rt.frame(0.016);
}
#[test]
fn endpoints_and_surface_gate() {
    for (read, path) in [(Read::Info, "/api/info"), (Read::List, "/api/artifacts")] {
        let request = State::default().begin(read).request();
        assert_eq!(request.url, path);
        assert_eq!(request.method, "GET");
        assert!(request.body.is_none());
    }
    for bad in [
        None,
        Some("{}"),
        Some(r#"{"artifacts":{"available":1}}"#),
        Some(r#"{"artifacts":{"available":false}}"#),
    ] {
        let mut rt = runtime("/images");
        assert!(rt.state.history.pending);
        assert!(!has(&rt, "nav-library"));
        assert!(!has(&rt, "images-loading"));
        answer(&mut rt, Read::Info, bad);
        assert!(rt.state.route == Route::Home);
        assert!(!rt.state.library.available());
        let history = rt.take_history_requests();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].url, "/");
        assert_eq!(history[0].action, rune::HistoryAction::Replace);
    }
    assert_eq!(
        surface(Some(r#"{"artifacts":{"available":true}}"#)),
        (Some(true), None)
    );
}
#[test]
fn stable_exhaustive_mime_groups() {
    let rows = [
        item('1', "text/html"),
        item('2', "image/gif"),
        item('3', "application/pdf"),
        item('4', "text/html; charset=utf-8"),
        item('5', "image/webp"),
        item('6', "image/jpeg"),
        item('7', "image/png"),
        item('8', "image/svg+xml"),
        item('9', "application/octet-stream"),
        item('a', "").replace(r#""mime":"","#, ""),
        item('b', "image/png").replace(PIN, "https://other.test"),
    ];
    let raw = format!(r#"{{"artifacts":[{}]}}"#, rows.join(","));
    let groups = partition(&raw, Some(PIN)).unwrap();
    let order = |items: &[Item]| {
        items
            .iter()
            .map(|i| i.id.chars().next().unwrap())
            .collect::<String>()
    };
    assert_eq!(order(&groups.documents), "134a");
    assert_eq!(order(&groups.images), "2567");
    assert_eq!(order(&groups.files), "89b");
    assert_eq!(groups.image_count, 5);
    assert!(groups.files.iter().all(|i| i.thumbnail.is_none()));
    let groups = partition(&raw, None).unwrap();
    assert!(groups.empty(true));
    assert!(!groups.empty(false));
    assert_eq!(groups.image_count, 5);
    let mut example = groups.files.into_iter().next().unwrap();
    example.id = "a/b ?".into();
    assert_eq!(
        crate::app_router::path_for_route(&example.target()),
        "/artifacts/a%2Fb%20%3F"
    );
}
#[test]
fn malformed_and_duplicate_rows_fail_closed() {
    let raw = mixed();
    for bad in [
        "null".into(),
        "{}".into(),
        "[{}]".into(),
        raw.replace("1024", "-1"),
        raw.replace(&"a".repeat(64), ".."),
        raw.replace(&"a".repeat(64), &"b".repeat(64)),
        raw.replace("\"image/png\"", "false"),
    ] {
        assert!(partition(&bad, Some(PIN)).is_none())
    }
    for bad in [
        raw.replace("sig=", "other="),
        raw.replace("exp=123", "exp=x"),
        raw.replace("/a/", "/wrong/"),
        raw.replace(PIN, "https://u@files.test"),
    ] {
        let groups = partition(&bad, Some(PIN)).unwrap();
        assert!(groups.empty(true));
        assert_eq!(groups.files.len(), 2)
    }
}
#[test]
fn prefixed_owner_and_namespaced_images_stay_in_the_gallery() {
    let owner = item('a', "image/png").replace("/a/", "/prefix/a/");
    let other = item('b', "image/jpeg").replace("/a/", &format!("/prefix/a/o/{}/", "c".repeat(32)));
    let raw = format!("[{owner},{other}]");
    let groups = partition(&raw, Some(PIN)).unwrap();
    assert_eq!(groups.images.len(), 2);
    assert!(groups.files.is_empty());
    let mut rt = runtime("/images");
    answer(&mut rt, Read::Info, Some(INFO));
    answer(&mut rt, Read::List, Some(&raw));
    assert!(!has(&rt, "images-empty"));
    assert_eq!(
        rt.elements()
            .iter()
            .filter(|e| e.test_id.as_deref() == Some("artifact-gallery-image"))
            .count(),
        2
    );
}

#[test]
fn lists_render_exclusive_status_sections_and_opener() {
    let _locale = crate::i18n::locale_lock();
    for name in ["library", "images"] {
        let mut rt = runtime(&format!("/{name}"));
        let from = rt.state.route.clone();
        assert!(rt.state.history.pending);
        answer(&mut rt, Read::Info, Some(INFO));
        ids(
            &rt,
            &[
                "nav-library",
                &format!("{name}-scroll"),
                &format!("{name}-loading"),
                &format!("{name}-status"),
            ],
        );
        assert!(focused(&rt, &format!("{name}-heading")));
        answer(&mut rt, Read::List, Some(&mixed()));
        ids(
            &rt,
            &[
                "artifact-gallery",
                "artifact-gallery-item",
                "artifact-gallery-image",
            ],
        );
        let tree = rt.accessibility_json().to_string();
        assert!(!tree.contains("approvals-status"));
        assert!(!tree.contains("search-status"));
        assert!(tree.contains("item a"));
        assert!(tree.contains("link"));
        assert!(!tree.contains("sig="));
        if name == "library" {
            ids(
                &rt,
                &[
                    "library-documents",
                    "library-document-item",
                    "artifact-title",
                    "artifact-meta",
                    "library-view-all-images",
                    "library-files",
                    "library-file-item",
                ],
            );
            let positions = ["library-documents", "artifact-gallery", "library-files"].map(|key| {
                rt.elements()
                    .iter()
                    .position(|e| e.test_id.as_deref() == Some(key))
                    .unwrap()
            });
            assert!(positions[0] < positions[1] && positions[1] < positions[2]);
            for key in [
                "library.documentsTitle",
                "artifacts.galleryTitle",
                "library.filesTitle",
            ] {
                assert!(tree.contains(i18n::text(i18n::key(key))))
            }
        } else {
            ids(&rt, &["images-back-to-library"]);
            assert!(!has(&rt, "library-files"));
            assert!(!has(&rt, "library-documents"));
        }
        let id = "a".repeat(64);
        enter(&mut rt, &format!("artifact-link-{id}"));
        assert_eq!(rt.state.path, format!("/artifacts/{id}"));
        assert!(rt.state.library.viewer_from == Some(from));
    }
}
#[test]
fn retry_parks_then_settles_without_stealing_focus() {
    for name in ["library", "images"] {
        let mut rt = runtime(&format!("/{name}"));
        answer(&mut rt, Read::Info, Some(INFO));
        answer(&mut rt, Read::List, None);
        let retry = format!("{name}-retry");
        ids(&rt, &[&retry, "diagnostics-link"]);
        assert!(rt.accessibility_json().to_string().contains("alert"));
        enter(&mut rt, &retry);
        assert!(focused(&rt, &format!("{name}-status")));
        answer(&mut rt, Read::List, None);
        assert!(focused(&rt, &retry));
        enter(&mut rt, &retry);
        rt.update(|_, tx| tx.focus("nav-memory", false));
        rt.frame(0.016);
        answer(&mut rt, Read::List, Some("[]"));
        assert!(focused(&rt, "nav-memory"));
        ids(
            &rt,
            &[&format!("{name}-empty"), &format!("{name}-empty-action")],
        );
    }
}
#[test]
fn untrusted_empty_and_missing_opener_fallback() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime("/images");
    rt.state.library.arrival.opener = Some("a".repeat(64));
    answer(
        &mut rt,
        Read::Info,
        Some(r#"{"artifacts":{"available":true}}"#),
    );
    answer(&mut rt, Read::List, Some(&mixed()));
    assert!(focused(&rt, "images-heading"));
    assert!(has(&rt, "images-empty"));
    assert!(
        rt.accessibility_json()
            .to_string()
            .contains(i18n::text(i18n::key("images.emptyUntrustedTitle")))
    );
}
#[test]
fn restore_after_layout_once() {
    assert_eq!(position(f32::NAN), 0.);
    assert_eq!(position(-1.), 0.);
    assert_eq!(position(12.6), 13.);
    assert_eq!(position(200000.), 100000.);
    let mut rt = runtime("/library");
    rt.state.library.arrival = Arrival {
        opener: Some("a".repeat(64)),
        offset: 115.,
        done: false,
    };
    answer(&mut rt, Read::Info, Some(INFO));
    let rows = (0..16)
        .map(|i| item(char::from_digit(i, 16).unwrap(), "application/pdf"))
        .collect::<Vec<_>>();
    answer(&mut rt, Read::List, Some(&format!("[{}]", rows.join(","))));
    assert!(rt.state.library.arrival.done);
    assert!(focused(&rt, &format!("artifact-link-{}", "a".repeat(64))));
    assert_eq!(rt.scroll_offset_f64("library-scroll").unwrap().1, 115.);
    rt.update(|_, tx| tx.scroll_to_instant("library-scroll", 0., 44.));
    rt.frame(0.016);
    rt.frame(0.016);
    assert_eq!(rt.state.library.arrival.offset, 44.);
}
#[test]
fn route_identity_and_sequence_fences() {
    let mut rt = runtime("/library");
    rt.update(|s, tx| {
        let old = s.library.begin(Read::Info);
        s.apply_url("/images");
        assert!(!complete(s, tx, old, Some(INFO)));
        let old = s.library.begin(Read::List);
        crate::history::identity_boundary(s);
        assert!(!complete(s, tx, old, Some(&mixed())));
        assert!(!s.library.available());
        let old = s.library.begin(Read::List);
        let new = s.library.begin(Read::List);
        assert!(!complete(s, tx, old, None));
        assert!(complete(s, tx, new, Some("[]")));
        assert!(!complete(s, tx, new, None));
    });
}

#[test]
fn navigation_and_empty_destinations() {
    let mut rt = runtime("/");
    assert!(!has(&rt, "nav-library"));
    answer(&mut rt, Read::Info, Some(INFO));
    enter(&mut rt, "nav-library");
    assert!(rt.state.route == Route::Library);
    answer(&mut rt, Read::Info, Some(INFO));
    answer(&mut rt, Read::List, Some(&mixed()));
    enter(&mut rt, "library-view-all-images");
    assert!(rt.state.route == Route::Images);
    answer(&mut rt, Read::Info, Some(INFO));
    answer(&mut rt, Read::List, Some("[]"));
    enter(&mut rt, "images-empty-action");
    assert!(rt.state.route == Route::Library);
    answer(&mut rt, Read::Info, Some(INFO));
    answer(&mut rt, Read::List, Some("[]"));
    enter(&mut rt, "library-empty-action");
    assert!(rt.state.route == Route::Home);
}

#[test]
fn shell_announcers_remain_exclusive_after_apps_merge() {
    let routes = [
        ("/approvals", "approvals-status"),
        ("/search", "search-status"),
        ("/tasks", "tasks-status"),
        ("/memory", "memory-jump-announcement"),
        ("/apps", "apps-announcer"),
        ("/library", "library-status"),
        ("/images", "images-status"),
        ("/artifacts/abc", "artifact-announcer"),
    ];
    for (path, expected) in routes {
        let rt = runtime(path);
        assert!(rt.state.history.pending, "{path}");
        let elements = rt.elements();
        let mounted: Vec<_> = elements
            .iter()
            .filter_map(|e| e.key.as_deref())
            .filter(|key| routes.iter().any(|(_, id)| id == key))
            .collect();
        assert_eq!(mounted, [expected], "{path}");
    }
}

#[test]
fn viewer_uses_library_info_gate_even_with_cached_navigation() {
    for bad in [
        None,
        Some("{}"),
        Some(r#"{"artifacts":{"available":"true"}}"#),
        Some(r#"{"artifacts":{"available":false}}"#),
    ] {
        let mut rt = runtime("/library");
        answer(&mut rt, Read::Info, Some(INFO));
        let path = format!("/artifacts/{}", "a".repeat(64));
        rt.update(|s, _| s.apply_url(&path));
        rt.frame(0.016);
        assert!(has(&rt, "artifact-surface-loading"));
        answer(&mut rt, Read::Info, bad);
        assert!(rt.state.route == Route::Home);
        assert!(!rt.state.library.available());
        let requests = rt.take_history_requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].action, rune::HistoryAction::Replace);
        assert_eq!(requests[0].url, "/");
    }
}

#[test]
fn viewer_back_restores_the_actual_activating_row_once() {
    for name in ["images", "library"] {
        let path = format!("/{name}");
        let mut rt = runtime(&path);
        answer(&mut rt, Read::Info, Some(INFO));
        answer(&mut rt, Read::List, Some(&mixed()));
        let id = "a".repeat(64);
        let key = format!("artifact-link-{id}");
        enter(&mut rt, &key);
        assert_eq!(browser::read("focus", name), Some(id));
        answer(&mut rt, Read::Info, Some(INFO));
        assert_eq!(rt.state.library.origin(), PIN);
        ids(
            &rt,
            &[
                "artifact-announcer",
                "artifact-back",
                "artifact-viewer-loading",
            ],
        );
        // elements() still lists the previous route's announcer while its
        // exit transition plays; settle it before asserting absence.
        rt.settle_all();
        rt.frame(0.016);
        assert!(!has(&rt, "library-status") && !has(&rt, "images-status"));
        enter(&mut rt, "artifact-back");
        assert_eq!(rt.state.path, path);
        assert!(focused(&rt, &format!("{name}-status")));
        answer(&mut rt, Read::Info, Some(INFO));
        answer(&mut rt, Read::List, Some(&mixed()));
        assert!(focused(&rt, &key));
        assert_eq!(browser::read("focus", name), None);
    }
}

#[test]
fn drawer_keeps_only_the_route_announcer() {
    let mut state = AppState::from_url("/images");
    state.history.narrow_open = true;
    let mut rt = Runtime::new(state, crate::app::view, (320., 640.), Env::new(false, 1.));
    rt.frame(0.016);
    answer(&mut rt, Read::Info, Some(INFO));
    ids(&rt, &["images-status", "nav-library"]);
    assert!(!has(&rt, "images-scroll"));
    answer(&mut rt, Read::List, Some(&mixed()));
    assert!(!rt.state.library.arrival.done);
    enter(&mut rt, "session-toggle");
    rt.frame(0.016);
    assert!(rt.state.library.arrival.done);
    ids(&rt, &["images-scroll", "artifact-gallery-item"]);
}
