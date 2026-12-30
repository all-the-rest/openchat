use super::*;
use crate::chat_screen::draft_store::{TestStorage, bind_owner};
use compose::compose;
const URL: &str = "/share?stash=0123456789abcdefghij";
#[test]
fn decoded_first_values_and_inert_urls() {
    for (query, want) in [
        ("", ""),
        ("?text=+&title=%0a&url=", ""),
        ("?text=%EF%BB%BFhi%C2%85", "hi\u{85}"),
        (
            "?title=Hello%20there&text=one+two&url=https%3A%2F%2Fx%3Fa%3D1#ignored",
            "Hello there\n\none two\n\nhttps://x?a=1",
        ),
        ("?t%65xt=first%2B&text=second", "first+"),
        ("?text&text=second", ""),
        ("?text=%ZZ%FF%C3%28%ED%A0%80", "%ZZ��(���"),
        ("?url=javascript:alert(1)", "javascript:alert(1)"),
        ("?text=%3Cb%3Ex%3C%2Fb%3E", "<b>x</b>"),
        ("?title=Same&text=Same", "Same"),
        ("?title=Same&text=Same+longer", "Same\n\nSame longer"),
        ("?title=url&url=url", "url"),
        ("?text=see+url&url=url", "see url"),
        ("?title=T&url=u", "T\n\nu"),
    ] {
        let input = parse(&format!("/share{query}")).unwrap();
        assert_eq!(input.draft.unwrap_or_default(), want);
    }
    let mut s = AppState::default();
    assert_eq!(
        s.apply_url_with_redirect("/share?text=+").as_deref(),
        Some("/")
    );
}
#[test]
fn unicode_limits_dedup_after_caps_and_single_marker() {
    for (i, n) in [200, 4000, 2048].into_iter().enumerate() {
        let mut v = [String::new(), String::new(), String::new()];
        v[i] = "😀".repeat(n);
        let run = |v: &[String; 3]| compose(&v[0], &v[1], &v[2]).unwrap();
        assert_eq!(run(&v), v[i]);
        v[i].push('x');
        assert_eq!(run(&v), format!("{}…", "😀".repeat(n)));
    }
    let long = "x".repeat(4000);
    let url = "u".repeat(2049);
    assert_eq!(compose(&url, &url, &url), Some(url.clone()));
    assert_eq!(
        compose("", &format!("{long}url"), "url").unwrap(),
        format!("{long}\n\nurl…")
    );
    assert!(
        compose("", &format!("{}url", "x".repeat(3999)), "url")
            .unwrap()
            .ends_with("u\n\nurl…")
    );
    for n in [1796, 1797, 2049] {
        let result = compose(&"a".repeat(200), &long, &"u".repeat(n)).unwrap();
        assert_eq!(result.chars().count(), 6000);
        assert_eq!(result.matches('…').count(), usize::from(n > 1796));
    }
}
#[test]
fn stash_before_redirect_error_before_text() {
    assert!(
        parse(&format!("{URL}&shareError=busy&text=x"))
            .unwrap()
            .token
            .is_some()
    );
    for token in ["short".into(), "a".repeat(129), "/".repeat(30)] {
        let input = parse(&format!("/share?stash={token}&shareError=busy&text=x")).unwrap();
        assert!(input.token.is_none() && input.draft.is_none());
        assert_eq!(input.error, Some("pwa.shareErrorBusy"));
    }
    assert!(parse("/share?shareError=expired").unwrap().error.is_none());
}
fn hint(s: &mut AppState, hint: Option<&'static str>) {
    s.chat.install_test_storage(TestStorage {
        hint,
        get: |_| Ok(None),
        set: |_, _| Err(String::new()),
        remove: |_| Ok(()),
    });
}
fn state() -> AppState {
    let mut s = AppState::from_url(URL);
    hint(&mut s, Some("a"));
    crate::auth_boot::verified_for_test(&mut s, r#"{"user":"a"}"#);
    s
}
fn file() -> File {
    File {
        name: "example.txt".into(),
        size: "1 B".into(),
        failed: false,
    }
}
#[test]
fn claim_once_and_expiry() {
    let mut s = state();
    let ticket = begin(&mut s, true).unwrap();
    assert_eq!(s.apply_url_with_redirect(URL).as_deref(), Some("/share"));
    assert!(begin(&mut s, true).is_none());
    assert!(settle(&mut s, ticket.clone(), Err("pwa.shareErrorExpired")));
    assert!(!settle(&mut s, ticket, Ok((None, vec![file()]))));
    s.apply_url("/");
    assert_eq!(s.share.error, Some("pwa.shareErrorExpired"));
}
#[test]
fn navigation_identity_and_hint_veto() {
    for change in 0..4 {
        let mut s = state();
        let ticket = begin(&mut s, true).unwrap();
        match change {
            0 => s.apply_url("/tasks"),
            1 => crate::history::identity_boundary(&mut s),
            2 => hint(&mut s, Some("b")),
            _ => crate::auth_boot::verified_for_test(&mut s, r#"{"user":"b"}"#),
        };
        settle(&mut s, ticket, Ok((Some("private".into()), vec![file()])));
        assert!(s.share.files.is_empty());
        assert!(s.chat.landing_edit().text.is_empty());
    }
    for h in [None, Some("b")] {
        let mut s = state();
        hint(&mut s, h);
        assert!(begin(&mut s, true).is_none());
    }
}
fn pending() -> AppState {
    let mut s = state();
    let ticket = begin(&mut s, true).unwrap();
    assert!(settle(&mut s, ticket, Ok((None, vec![file()]))));
    s.apply_url("/");
    assert!(bind_owner(&mut s, "a".into()));
    s
}
#[test]
fn pending_only_removable_and_discarded() {
    let mut s = pending();
    assert!(can_send(&s));
    assert!(!s.history.pending_mutation);
    s.share.remove(0);
    assert!(!can_send(&s));
    let mut s = pending();
    crate::history::identity_boundary(&mut s);
    assert!(s.share.files.is_empty());
}
#[test]
fn chip_semantics_and_single_status() {
    let mut rt = rune::Runtime::new(
        pending(),
        crate::app::view,
        (1280., 760.),
        rune::Env::new(false, 1.),
    );
    rt.frame(0.);
    for (id, role) in [
        ("pending-share-files", "list"),
        ("pending-share-file", "listitem"),
        ("pending-share-file-remove", "button"),
        ("share-arrival-announcement", "status"),
    ] {
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.test_id.as_deref() == Some(id) && e.role == role),
            "{id}"
        );
    }
}

#[test]
fn explicit_send_only_uses_stored_names_and_handles_file_only() {
    for body in ["", "body"] {
        let mut s = pending();
        if !body.is_empty() {
            s.chat.ingest_landing_seed(body);
        }
        crate::history::mutation::send_landing(&mut s);
        assert!(s.history.pending_mutation);
        assert!(finish_upload(&mut s, vec![Some("stored.txt".into())]));
        s.apply_url("/c/fresh");
        s.chat.finish_landing(Some("fresh"));
        assert!(s.share.files.is_empty());
        let prefix = if body.is_empty() { "" } else { "body\n\n" };
        assert_eq!(
            s.chat.composer_text(),
            format!(
                "{prefix}Attached files:\n- stored.txt (/workspace/chats/fresh/files/stored.txt)"
            )
        );
    }
}

#[test]
fn partial_failure_keeps_files_and_draft_without_a_prompt() {
    let mut s = pending();
    s.share.files.push(file());
    s.chat.ingest_landing_seed("body");
    crate::history::mutation::send_landing(&mut s);
    assert!(!finish_upload(&mut s, vec![Some("stored".into()), None]));
    assert!(!s.history.pending_mutation);
    assert_eq!(s.chat.landing_edit().text, "body");
    assert_eq!(s.share.files.len(), 2);
    assert!(!s.share.files[0].failed);
    assert!(s.share.files[1].failed);
    assert_eq!(s.share.error, Some("composer.sharedFilesFailed"));
    s.share.remove(1);
    assert!(s.share.error.is_none());
    assert!(can_send(&s));
}
#[test]
fn blocked_storage_coalesces_text_and_files_only_after_matching_me() {
    let mut s = state();
    let ticket = begin(&mut s, true).unwrap();
    assert!(settle(
        &mut s,
        ticket,
        Ok((Some("body".into()), vec![file()]))
    ));
    s.apply_url("/");
    assert!(!can_send(&s));
    assert!(!s.share.pending(&s));
    assert!(s.chat.landing_edit().text.is_empty());
    assert!(bind_owner(&mut s, "a".into()));
    assert_eq!(s.chat.landing_edit().text, "body");
    assert!(s.share.pending(&s));
    assert!(!s.history.pending_mutation);
}
#[test]
fn redispatch_preserves_first_success_but_other_token_replaces_it() {
    let mut s = state();
    let dispatch = |s: &mut AppState, url: &str| {
        if s.apply_url_with_redirect(url).is_some() {
            return None;
        }
        begin(s, true)
    };
    let first = dispatch(&mut s, URL).unwrap();
    assert!(dispatch(&mut s, URL).is_none());
    assert!(settle(&mut s, first, Ok((None, vec![file()]))));
    assert_eq!(s.share.files.len(), 1);
    assert!(dispatch(&mut s, URL).is_none());
    let old = dispatch(&mut s, &format!("{URL}y")).unwrap();
    let new = dispatch(&mut s, &format!("{URL}x")).unwrap();
    assert!(!settle(&mut s, old, Err("pwa.shareErrorExpired")));
    assert!(settle(&mut s, new, Ok((None, vec![file()]))));
    let old = dispatch(&mut s, URL).unwrap();
    s.apply_url("/");
    assert!(dispatch(&mut s, URL).is_some());
    assert!(!settle(&mut s, old, Err("pwa.shareErrorExpired")));
}
#[test]
fn arrival_content_is_delivered_once_files_win_combined() {
    let _locale = i18n::locale_lock();
    for (text, files, key) in [
        (true, false, "pwa.shareFilled"),
        (false, true, "pwa.shareFilesFilled"),
        (true, true, "pwa.shareFilesFilled"),
    ] {
        let mut s = state();
        if files {
            let ticket = begin(&mut s, true).unwrap();
            assert!(settle(
                &mut s,
                ticket,
                Ok((text.then(|| "body".into()), vec![file()]))
            ));
            s.apply_url("/");
        } else {
            s.apply_url("/share?text=body");
        }
        assert!(s.share.announcement(&s).is_none());
        assert!(bind_owner(&mut s, "a".into()));
        let mut rt = rune::Runtime::new(
            s,
            crate::app::view,
            (1280., 760.),
            rune::Env::new(false, 1.),
        );
        rt.poll = crate::app::spec().poll;
        for frame in 0..4 {
            rt.frame(0.016);
            let status: Vec<_> = rt
                .elements()
                .into_iter()
                .filter(|e| {
                    !e.exiting
                        && e.role == "status"
                        && e.test_id.as_deref() == Some("share-arrival-announcement")
                })
                .collect();
            if frame == 0 {
                assert_eq!(status.len(), 1);
                assert_eq!(status[0].text.as_deref(), Some(t(key)));
            } else {
                assert!(status.is_empty());
            }
        }
    }
}
#[test]
fn navigation_during_create_or_upload_discards_only_own_share_session() {
    for uploading in [false, true] {
        let mut s = pending();
        s.share.files.push(file());
        crate::history::mutation::send_landing(&mut s);
        let ticket = SendTicket::new(&s);
        if uploading {
            assert!(
                ticket
                    .abandoned(&mut s, Some("fresh"), |_| panic!())
                    .is_none()
            );
        }
        s.apply_url("/tasks");
        let mut delete = None;
        assert_eq!(
            ticket.abandoned(&mut s, Some("fresh"), |r| delete = Some(r)),
            Some(false)
        );
        let delete = delete.unwrap();
        assert_eq!(delete.method, "DELETE");
        assert_eq!(delete.url, "/api/sessions/fresh");
        assert_eq!(delete.body.as_deref(), Some("{}"));
        assert!(s.route == Route::Tasks);
        assert!(s.share.files.is_empty());
    }
}
#[test]
fn cleanup_never_borrows_a_new_login_or_deletes_ordinary_creates() {
    for change in 0..4 {
        let mut s = pending();
        if change == 3 {
            s.share.remove(0);
        }
        let ticket = SendTicket::new(&s);
        s.apply_url("/tasks");
        match change {
            0 => crate::auth_boot::verified_for_test(&mut s, r#"{"user":"b"}"#),
            1 => {
                crate::history::identity_boundary(&mut s);
                crate::auth_boot::verified_for_test(&mut s, r#"{"user":"a"}"#);
            }
            2 => hint(&mut s, Some("b")),
            _ => {}
        }
        assert_eq!(
            ticket.abandoned(&mut s, Some("fresh"), |_| panic!("foreign cleanup")),
            Some(false)
        );
    }
}

#[test]
fn veto_never_dispatches_and_landing_keeps_the_failure() {
    let _locale = i18n::locale_lock();
    for (device, scrubbed) in [(None, true), (Some("b"), true), (Some("a"), false)] {
        let mut s = state();
        hint(&mut s, device);
        assert!(!s.share.claiming());
        // The browser only schedules request() with a returned ticket.
        assert!(begin(&mut s, scrubbed).is_none());
        assert!(!s.share.claiming());
        s.apply_url("/");
        assert!(s.route == Route::Home);
        assert_eq!(s.share.error, Some("pwa.shareErrorFailed"));
        // Even a recovered hint must not replay the same landing capability.
        hint(&mut s, Some("a"));
        assert_eq!(s.apply_url_with_redirect(URL).as_deref(), Some("/"));
        assert!(begin(&mut s, true).is_none());
        assert!(s.route == Route::Home);
        let mut rt = rune::Runtime::new(
            s,
            crate::app::view,
            (1280., 760.),
            rune::Env::new(false, 1.),
        );
        rt.frame(0.);
        assert!(rt.elements().iter().any(|e| !e.exiting
            && e.role == "status"
            && e.text.as_deref() == Some(t("pwa.shareErrorFailed"))));
        assert!(
            rt.elements()
                .iter()
                .any(|e| !e.exiting && e.key.as_deref() == Some("share-dismiss"))
        );
    }
}
#[test]
fn terminal_claim_errors_survive_home_and_duplicate_dispatch() {
    for key in [
        "pwa.shareErrorExpired",
        "pwa.shareErrorFailed",
        "pwa.shareErrorTooLarge",
        "pwa.shareErrorTooMany",
    ] {
        let mut s = state();
        let ticket = begin(&mut s, true).unwrap();
        assert!(s.share.claiming());
        assert!(settle(&mut s, ticket, Err(key)));
        assert!(!s.share.claiming());
        s.apply_url("/");
        assert_eq!(s.apply_url_with_redirect(URL).as_deref(), Some("/"));
        assert_eq!(s.share.error, Some(key));
        assert!(begin(&mut s, true).is_none());
        s.apply_url(&format!("{URL}x"));
        assert!(s.share.error.is_none());
        assert!(begin(&mut s, true).is_some());
    }
}
