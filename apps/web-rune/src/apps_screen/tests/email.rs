use super::super::email::{EmailDone, EmailLoad, EmailPanel};
use super::*;

const EMAIL: &str = r#"{"accounts":[
{"id":"acc1","label":"Work","address":"a@example.com","username":"alice","imap":{"host":"imap.example.com","port":993,"secure":true},"smtp":{"host":"smtp.example.com","port":465,"secure":true},"authKind":"password","draftsFolder":"Drafts","sentFolder":"Sent","allowDelete":false,"hasSecret":true,"createdAt":"x","updatedAt":"y"},
{"id":"acc2","label":"Two","address":"b@example.com","username":"","imap":{"host":"h","port":143,"secure":false},"smtp":{"host":"h2","port":587,"secure":false},"authKind":"oauth2","draftsFolder":"","sentFolder":"","allowDelete":true,"hasSecret":false,"createdAt":"x","updatedAt":"y"}
],"policy":{"allow":["a@example.com",{"domain":"example.com"},"/.*@example\\.com/"],"deny":[],"recipientLists":{"team":["a@example.com","b@example.com"]},"applyToDrafts":true,"allowSelf":false},"active":true}"#;

fn by_key(rt: &Runtime<AppState>, key: &str) -> bool {
    rt.elements().iter().any(|e| e.key.as_deref() == Some(key))
}

fn failure(status: u16) -> Failure {
    Failure {
        status,
        code: None,
        retry_after: None,
    }
}

fn ready_email_state() -> State {
    let mut st = ready_state();
    st.email.load = EmailLoad::Ready;
    st.email.settings = Some(email_settings_from(200, EMAIL).unwrap());
    st
}

#[test]
fn email_endpoint_mapping_exact() {
    let id = "a/b ü+";
    let enc = "a%2Fb%20%C3%BC%2B";
    for (job, method, url, body) in [
        (Job::EmailLoad(1), "GET", "/api/email".to_owned(), None),
        (
            Job::EmailSave {
                seq: 1,
                edit_id: None,
                body: "{\"label\":\"x\"}".into(),
            },
            "POST",
            "/api/email/accounts".to_owned(),
            Some("{\"label\":\"x\"}"),
        ),
        (
            Job::EmailSave {
                seq: 1,
                edit_id: Some(id.into()),
                body: "{}".into(),
            },
            "PATCH",
            format!("/api/email/accounts/{enc}"),
            Some("{}"),
        ),
        (
            Job::EmailDelete {
                seq: 1,
                id: id.into(),
            },
            "DELETE",
            format!("/api/email/accounts/{enc}"),
            None,
        ),
        (
            Job::EmailTest {
                seq: 1,
                id: id.into(),
            },
            "POST",
            format!("/api/email/accounts/{enc}/test"),
            Some("{}"),
        ),
        (
            Job::EmailPolicy {
                seq: 1,
                body: "{\"allow\":[]}".into(),
            },
            "PUT",
            "/api/email/policy".to_owned(),
            Some("{\"allow\":[]}"),
        ),
    ] {
        let req = job.request();
        assert_eq!(req.method, method);
        assert_eq!(req.url, url);
        assert_eq!(req.body.as_deref(), body);
    }
}

#[test]
fn email_payloads_fail_safe_and_rules() {
    let settings = email_settings_from(200, EMAIL).unwrap();
    assert!(settings.active);
    assert_eq!(settings.accounts.len(), 2);
    assert_eq!(settings.accounts[0].imap.port, 993);
    assert_eq!(settings.policy.allow.len(), 3);
    assert!(email_settings_from(500, EMAIL).is_none());
    assert!(email_settings_from(200, r#"{"accounts":[{"id":"a"},{"id":"a"}]}"#).is_none());
    assert!(email_settings_from(200, r#"{"accounts":[{"id":""}]}"#).is_none());
    assert!(email_settings_from(
        200,
        r#"{"accounts":[{"id":"a","authKind":"password","imap":{"host":"","port":993},"smtp":{"host":"h","port":25}}]}"#
    )
    .is_none());
    assert!(email_settings_from(
        200,
        r#"{"accounts":[{"id":"a","authKind":"password","imap":{"host":"h","port":70000},"smtp":{"host":"h","port":25}}]}"#
    )
    .is_none());

    assert_eq!(
        parse_rules("@example.com\ndomain: sub.example.com\n/foo.*/\na@b.c\n\n/x/"),
        [
            EmailRule::Domain("example.com".into()),
            EmailRule::Domain("sub.example.com".into()),
            EmailRule::Regex("foo.*".into()),
            EmailRule::Literal("a@b.c".into()),
            EmailRule::Regex("x".into()),
        ]
    );
    assert_eq!(
        format_rules(&settings.policy.allow),
        "a@example.com\n@example.com\n/.*@example\\.com/"
    );
    assert_eq!(
        parse_lists("team: a@x, b@x\nbadline\nops: c@x\nteam: only@x"),
        [
            ("team".to_owned(), vec!["only@x".to_owned()]),
            ("ops".to_owned(), vec!["c@x".to_owned()]),
        ]
    );
    assert_eq!(
        format_lists(&settings.policy.lists),
        "team: a@example.com, b@example.com"
    );

    let test = email_test_from(200, r#"{"ok":false,"code":"imap_auth"}"#).unwrap();
    assert!(!test.ok);
    assert_eq!(test.code, "imap_auth");
    assert!(email_test_from(200, r#"{}"#).is_none());
}

#[test]
fn email_account_body_secret_omission() {
    let settings = email_settings_from(200, EMAIL).unwrap();
    // Edit, unchanged auth, empty secrets: nothing secret crosses.
    let mut draft = email::AccountDraft::edit(&settings.accounts[0]);
    let body = draft.body();
    let parsed = rune_json::parse_owned(&body).unwrap();
    assert!(parsed.get("authKind").is_none());
    assert!(parsed.get("password").is_none());
    assert_eq!(parsed.get("username").unwrap().as_str(), Some("alice"));
    assert_eq!(
        parsed.get("imap").unwrap().get("port").unwrap().as_i64(),
        Some(993)
    );
    // Changed auth sends the new kind and only its own secret.
    draft.auth_kind = "oauth2".into();
    draft.password.text = "should-not-send".into();
    draft.access_token.text = "tok".into();
    let body = draft.body();
    let parsed = rune_json::parse_owned(&body).unwrap();
    assert_eq!(parsed.get("authKind").unwrap().as_str(), Some("oauth2"));
    assert_eq!(parsed.get("accessToken").unwrap().as_str(), Some("tok"));
    assert!(parsed.get("password").is_none());
    assert!(parsed.get("refreshToken").is_none());
    // A filled password on a password edit is sent exactly once.
    let mut draft = email::AccountDraft::edit(&settings.accounts[0]);
    draft.password.text = "newpw".into();
    let parsed = rune_json::parse_owned(&draft.body()).unwrap();
    assert_eq!(parsed.get("password").unwrap().as_str(), Some("newpw"));
    // Create always sends authKind; trimmed-empty optionals omitted.
    let mut draft = email::AccountDraft::create();
    draft.label.text = "New".into();
    draft.address.text = "n@example.com".into();
    draft.username.text = "  ".into();
    let parsed = rune_json::parse_owned(&draft.body()).unwrap();
    assert_eq!(parsed.get("authKind").unwrap().as_str(), Some("password"));
    assert!(parsed.get("username").is_none());
    assert!(parsed.get("draftsFolder").is_none());
    assert!(parsed.get("password").is_none());
}

#[test]
fn email_load_and_mutation_flows() {
    let mut st = ready_state();
    let job = st.begin_email_load(true);
    let Job::EmailLoad(seq) = job else {
        unreachable!()
    };
    assert_eq!(
        st.finish_email_load(seq - 1, Ok(email_settings_from(200, EMAIL).unwrap())),
        None
    );
    assert_eq!(st.email.load, EmailLoad::Loading);
    let gone_job = st.begin_email_load(false);
    let Job::EmailLoad(gseq) = gone_job else {
        unreachable!()
    };
    assert_eq!(st.finish_email_load(gseq, Err(failure(404))), Some(true));
    assert_eq!(st.email.load, EmailLoad::Gone);
    let job = st.begin_email_load(true);
    let Job::EmailLoad(seq) = job else {
        unreachable!()
    };
    assert_eq!(st.finish_email_load(seq, Err(failure(500))), Some(false));
    assert_eq!(st.email.load, EmailLoad::Error);
    let job = st.begin_email_load(true);
    let Job::EmailLoad(seq) = job else {
        unreachable!()
    };
    assert_eq!(
        st.finish_email_load(seq, Ok(email_settings_from(200, EMAIL).unwrap())),
        Some(false)
    );
    assert_eq!(st.email.load, EmailLoad::Ready);

    // Save: stale success never erases newer typing.
    let account = st.email.settings.as_ref().unwrap().accounts[0].clone();
    st.open_email_edit(&account);
    st.email.draft.label.text = "Renamed".into();
    let job = st.begin_email_account_save().unwrap();
    let Job::EmailSave { seq, edit_id, .. } = job else {
        unreachable!()
    };
    assert_eq!(edit_id.as_deref(), Some("acc1"));
    assert!(st.begin_email_account_save().is_none());
    st.email.draft.label.text = "Newer".into();
    assert_eq!(st.finish_email_save(seq, Ok(())), EmailDone::Refresh);
    assert_eq!(st.email.panel, EmailPanel::Account);
    assert_eq!(st.email.draft.label.text, "Newer");
    assert_eq!(st.email.notice.as_ref().unwrap().key, "apps.email.saved");
    assert!(!st.email.busy);

    // Failure keeps the draft and maps by status only.
    let job = st.begin_email_account_save().unwrap();
    let Job::EmailSave { seq, .. } = job else {
        unreachable!()
    };
    assert_eq!(
        st.finish_email_save(seq - 1, Err(failure(400))),
        EmailDone::Stale
    );
    assert_eq!(
        st.finish_email_save(seq, Err(failure(400))),
        EmailDone::Applied
    );
    assert_eq!(
        st.email.problem.as_ref().unwrap().key,
        "apps.email.errorInvalid"
    );
    assert_eq!(st.email.draft.label.text, "Newer");

    // Clean save closes the panel.
    let job = st.begin_email_account_save().unwrap();
    let Job::EmailSave { seq, .. } = job else {
        unreachable!()
    };
    assert_eq!(st.finish_email_save(seq, Ok(())), EmailDone::Refresh);
    assert_eq!(st.email.panel, EmailPanel::None);
}

#[test]
fn email_delete_identity_and_policy_body() {
    let mut st = ready_email_state();
    st.ask_email_delete("acc1");
    // Delete is bound to the confirming identity.
    assert!(st.begin_email_delete("acc2").is_none());
    let job = st.begin_email_delete("acc1").unwrap();
    let Job::EmailDelete { seq, id } = job else {
        unreachable!()
    };
    assert_eq!(id, "acc1");
    assert_eq!(st.finish_email_delete(seq - 1, Ok(())), EmailDone::Stale);
    assert_eq!(
        st.finish_email_delete(seq, Err(failure(409))),
        EmailDone::Applied
    );
    assert_eq!(
        st.email.problem.as_ref().unwrap().key,
        "apps.email.errorLimit"
    );
    assert_eq!(st.email.confirming.as_deref(), Some("acc1"));
    let job = st.begin_email_delete("acc1").unwrap();
    let Job::EmailDelete { seq, .. } = job else {
        unreachable!()
    };
    assert_eq!(st.finish_email_delete(seq, Ok(())), EmailDone::Refresh);
    assert!(st.email.confirming.is_none());
    assert_eq!(st.email.notice.as_ref().unwrap().key, "apps.email.deleted");

    // Policy PUT body and clean close.
    st.open_email_policy();
    st.email.policy_draft.allow.text = "@example.com\nbad@x.io".into();
    st.email.policy_draft.lists.text = "team: a@x.io".into();
    let job = st.begin_email_policy_save().unwrap();
    let Job::EmailPolicy { seq, body } = job else {
        unreachable!()
    };
    let parsed = rune_json::parse_owned(&body).unwrap();
    assert_eq!(parsed.get("allow").unwrap().as_array().unwrap().len(), 2);
    assert_eq!(
        parsed.get("allow").unwrap().as_array().unwrap()[0]
            .get("domain")
            .unwrap()
            .as_str(),
        Some("example.com")
    );
    assert_eq!(
        parsed
            .get("recipientLists")
            .unwrap()
            .get("team")
            .unwrap()
            .as_array()
            .unwrap()[0]
            .as_str(),
        Some("a@x.io")
    );
    assert_eq!(st.finish_email_policy(seq, Ok(())), EmailDone::Refresh);
    assert_eq!(st.email.panel, EmailPanel::None);
    assert_eq!(
        st.email.notice.as_ref().unwrap().key,
        "apps.email.policySaved"
    );

    // Per-account tests run concurrently; stale tickets drop.
    let job_a = st.begin_email_test("acc1").unwrap();
    let job_b = st.begin_email_test("acc2").unwrap();
    let Job::EmailTest { seq: seq_a, .. } = job_a else {
        unreachable!()
    };
    let Job::EmailTest { seq: seq_b, .. } = job_b else {
        unreachable!()
    };
    assert!(
        !st.finish_email_test(seq_a, "acc1", Err(failure(500)))
            || st.email.testing.contains("acc2")
    );
    assert!(st.finish_email_test(
        seq_b,
        "acc2",
        Ok(EmailTest {
            ok: true,
            code: "ok".into()
        })
    ));
    assert_eq!(st.email.tested.get("acc2").unwrap().code, "ok");
    assert!(st.begin_email_test("acc2").is_some());
}

#[test]
fn runtime_email_and_skills_render() {
    let mut s = ready_app();
    s.apps.email = ready_email_state().email;
    s.apps.data.as_mut().unwrap().skills = vec![
        Skill {
            id: "s1".into(),
            name: "Helper".into(),
            description: Some("helps".into()),
            autoinvoke: true,
        },
        Skill {
            id: "s2".into(),
            name: "Quiet".into(),
            description: None,
            autoinvoke: false,
        },
    ];
    let mut rt = runtime(s);
    for id in [
        "apps-email-card",
        "apps-email-account-acc1",
        "apps-email-add",
        "apps-email-policy",
        "apps-skill",
        "apps-skill-auto",
    ] {
        assert!(has(&rt, id), "{id}");
    }
    assert!(by_key(&rt, "apps-skills-heading"));

    // Account editor opens with the save control; policy editor swaps in.
    rt.update(|s, _| s.apps.open_email_create());
    rt.frame(0.016);
    assert!(has(&rt, "email-account-save"));
    assert!(by_key(&rt, "email-label-field"));
    assert!(by_key(&rt, "email-auth-kind-field"));
    rt.update(|s, _| s.apps.open_email_policy());
    rt.frame(0.016);
    assert!(has(&rt, "email-policy-save"));
    assert!(by_key(&rt, "email-policy-allow"));

    // Empty skills keep the honest empty copy (keyed section, no rows).
    let mut s = ready_app();
    s.apps.email = ready_email_state().email;
    let rt = runtime(s);
    assert!(!has(&rt, "apps-skill"));
    assert!(by_key(&rt, "apps-skills-heading"));

    // Error card shows Retry; gone/loading render nothing.
    let mut s = ready_app();
    s.apps.email.load = EmailLoad::Error;
    let rt = runtime(s);
    assert!(by_key(&rt, "apps-email-retry"));
    assert!(!has(&rt, "apps-email-card"));
    let mut s = ready_app();
    s.apps.email.load = EmailLoad::Gone;
    let rt = runtime(s);
    assert!(!by_key(&rt, "apps-email-retry"));
    assert!(!has(&rt, "apps-email-card"));
}

#[test]
fn email_gone_settles_focus_from_card() {
    // Focus inside the card when a 404 takes it away: settle on the page
    // heading (the captured card identity counts as displaced-parked).
    let mut s = ready_app();
    s.apps.email = ready_email_state().email;
    let mut rt = runtime(s);
    rt.update(|s, tx| tx.focus("apps-email-add", false));
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some("apps-email-add"));
    rt.update(|s, tx| {
        let job = s.apps.begin_email_load(false);
        assert!(browser::complete(s, tx, s.apps.visit, job, resp(404, "{}")));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some(HEADING));
    // Removed subtrees linger briefly in the retained tree (exit grace).
    rt.frame(0.1);
    rt.frame(0.1);
    rt.frame(0.1);
    assert!(!has(&rt, "apps-email-card"));
    // Focus on a third element meanwhile: never stolen.
    let mut s = ready_app();
    s.apps.email = ready_email_state().email;
    let mut rt = runtime(s);
    rt.update(|s, tx| tx.focus("apps-add-open", false));
    rt.frame(0.016);
    rt.update(|s, tx| {
        let job = s.apps.begin_email_load(false);
        assert!(browser::complete(s, tx, s.apps.visit, job, resp(404, "{}")));
    });
    rt.frame(0.016);
    assert_eq!(focused_key(&rt).as_deref(), Some("apps-add-open"));
}
