use super::*;
use rune::rune_json::Value;

const SUPER_VIEWER: &str = r#"{"user":"me@example.com","role":"super-admin"}"#;
const USER_VIEWER: &str = r#"{"user":"me@example.com","role":"user"}"#;
const LIST: &str = r#"{"accounts":[
{"id":"u1","email":"me@example.com","role":"super-admin","disabledAt":null},
{"id":"u2","email":"user@example.com","role":"user","disabledAt":null}]}"#;

fn runtime() -> rune::Runtime<AppState> {
    rune::Runtime::new(
        AppState::from_url("/settings/accounts"),
        view,
        (600., 1600.),
        rune::Env::new(false, 1.),
    )
}
fn settle_load(rt: &mut rune::Runtime<AppState>, viewer: &str, list: &str) {
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let request = a.start_load().expect("loading flight arms");
        assert!(a.finish_load(
            request,
            viewer_from(200, viewer),
            accounts_from(200, list),
            tx
        ));
    });
    rt.frame(1. / 60.);
}
fn find<'a>(v: &'a Value, field: &str, value: &str) -> Option<&'a Value> {
    if v.get(field).and_then(Value::as_str) == Some(value) {
        return Some(v);
    }
    v.get("children")?
        .as_array()?
        .iter()
        .find_map(|c| find(c, field, value))
}
fn node<'a>(v: &'a Value, key: &str) -> &'a Value {
    find(v, "key", key).unwrap_or_else(|| panic!("missing {key}"))
}
fn focused_key(rt: &rune::Runtime<AppState>) -> Option<String> {
    rt.elements()
        .iter()
        .find(|e| e.focused)
        .and_then(|e| e.key.clone())
}
fn click(rt: &mut rune::Runtime<AppState>, key: &str) {
    let _ = rt.accessibility_action(key, rune::a11y::Action::Click, None);
    rt.frame(1. / 60.);
}

#[test]
fn invite_card_phases_and_native_failure() {
    let _locale = crate::i18n::locale_lock();
    let mut rt = runtime();
    settle_load(&mut rt, SUPER_VIEWER, LIST);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-invite");
    assert_eq!(
        node(&tree, "invite-title")["name"],
        t("invites.createTitle")
    );
    assert_eq!(
        node(&tree, "invite-description")["name"],
        t("invites.createDescription")
    );
    assert_eq!(node(&tree, INVITE_CREATE)["name"], t("invites.create"));
    assert!(find(&tree, "key", INVITE_ERROR).is_none());
    assert!(find(&tree, "key", INVITE_HIDE).is_none());
    assert!(find(&tree, "key", "invite-spacer").is_none());
    assert!(find(&tree, "key", "invite-url").is_none());

    // Headless/native bridge creation fails closed: CreateFailed phase,
    // the canvas alert carries the failure and takes focus.
    click(&mut rt, INVITE_CREATE);
    rt.frame(0.);
    assert_eq!(
        rt.state.settings.accounts.invite_phase,
        InvitePhase::CreateFailed
    );
    let tree = rt.accessibility_json();
    assert_eq!(node(&tree, INVITE_ERROR)["role"], "alert");
    assert_eq!(node(&tree, INVITE_ERROR)["name"], t("invites.createFailed"));
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_ERROR));

    // A successful retry reveals: spacer + Hide, CreateAnother label,
    // and no error alert.
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let (visit, generation) = a.begin_create().expect("retry begins");
        assert!(a.finish_create(
            visit,
            generation,
            crate::bridge::InviteCreateOutcome::Created,
            tx
        ));
        assert_eq!(a.invite_phase, InvitePhase::Revealed(generation));
    });
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    node(&tree, "invite-spacer");
    assert_eq!(node(&tree, INVITE_HIDE)["name"], t("invites.hide"));
    assert_eq!(
        node(&tree, INVITE_CREATE)["name"],
        t("invites.createAnother")
    );
    assert!(find(&tree, "key", INVITE_ERROR).is_none());
    assert!(find(&tree, "key", "invite-url").is_none());

    // Hide dismisses back to Hidden and parks focus on Create.
    click(&mut rt, INVITE_HIDE);
    rt.frame(0.);
    assert_eq!(rt.state.settings.accounts.invite_phase, InvitePhase::Hidden);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_CREATE));
    let tree = rt.accessibility_json();
    assert!(find(&tree, "key", INVITE_HIDE).is_none());
    assert!(find(&tree, "key", "invite-spacer").is_none());
    assert_eq!(node(&tree, INVITE_CREATE)["name"], t("invites.create"));
}

#[test]
fn invite_guards_admin_stale_leave_and_no_focus_steal() {
    let mut rt = runtime();
    let mut flight = None;
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        // Non-admins never begin, whatever the phase.
        a.viewer.role = Some("user".into());
        assert!(a.begin_create().is_none());
        assert_eq!(a.invite_phase, InvitePhase::Hidden);

        // Admin begins; a second begin while creating is refused.
        a.viewer.role = Some("admin".into());
        flight = a.begin_create();
        let (_, generation) = flight.expect("admin begins");
        assert_eq!(a.invite_phase, InvitePhase::Creating(generation));
        assert!(a.begin_create().is_none(), "single creating flight");
        tx.focus(STATUS, false);
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));

    let (visit, generation) = flight.unwrap();
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        // Stale visit or generation completions are ignored entirely.
        assert!(!a.finish_create(
            visit,
            generation.wrapping_add(9),
            crate::bridge::InviteCreateOutcome::Failed,
            tx
        ));
        assert!(!a.finish_create(
            visit.wrapping_add(9),
            generation,
            crate::bridge::InviteCreateOutcome::Created,
            tx
        ));
        assert_eq!(a.invite_phase, InvitePhase::Creating(generation));
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));

    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        // Failure lands on CreateFailed and focuses the canvas alert.
        assert!(a.finish_create(
            visit,
            generation,
            crate::bridge::InviteCreateOutcome::Failed,
            tx
        ));
        assert_eq!(a.invite_phase, InvitePhase::CreateFailed);
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_ERROR));

    // Apply the user's focus move before the completion transaction.
    rt.update(|_, tx| tx.focus(INVITE_CREATE, false));
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_CREATE));
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        let (visit, generation) = a.begin_create().expect("retry after failure begins");
        assert!(a.finish_create(
            visit,
            generation,
            crate::bridge::InviteCreateOutcome::Created,
            tx
        ));
        assert_eq!(a.invite_phase, InvitePhase::Revealed(generation));
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(INVITE_CREATE));

    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        // Hide clears the reveal exactly once.
        assert!(a.hide_invite());
        assert_eq!(a.invite_phase, InvitePhase::Hidden);
        assert!(!a.hide_invite());

        // Leave dismisses the current generation before clearing: the
        // native stub is a no-op, so the observable contract here is
        // phase cleared, the stale completion ignored, and the
        // generation counter surviving the reset (monotonic).
        flight = a.begin_create();
        a.leave();
        assert_eq!(a.invite_phase, InvitePhase::Hidden);
        tx.focus(STATUS, false);
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    let (visit, generation) = flight.expect("begin before leave");
    rt.update(|state, tx| {
        let a = &mut state.settings.accounts;
        assert!(!a.finish_create(
            visit,
            generation,
            crate::bridge::InviteCreateOutcome::Created,
            tx
        ));
    });
    rt.frame(0.);
    assert_eq!(focused_key(&rt).as_deref(), Some(STATUS));
    rt.update(|state, _| {
        let a = &mut state.settings.accounts;
        // The next visit re-probes the viewer; a fresh admin begin must
        // use a strictly newer generation than the dismissed one.
        a.viewer.role = Some("admin".into());
        let (_, next) = a.begin_create().expect("begin after leave");
        assert!(next > generation, "generation survives reset monotonically");
    });
    rt.frame(1. / 60.);
}

#[test]
fn invite_card_never_renders_for_non_admins() {
    // Unknown viewer (still loading): no card.
    let mut rt = runtime();
    rt.frame(1. / 60.);
    let tree = rt.accessibility_json();
    assert!(find(&tree, "key", "accounts-invite").is_none());

    // Genuine non-admin: forbidden list, and no invite card or button.
    let mut rt = runtime();
    settle_load(&mut rt, USER_VIEWER, LIST);
    let tree = rt.accessibility_json();
    node(&tree, "accounts-forbidden");
    assert!(find(&tree, "key", "accounts-invite").is_none());
    assert!(find(&tree, "key", INVITE_CREATE).is_none());
    assert!(find(&tree, "key", INVITE_ERROR).is_none());
}
