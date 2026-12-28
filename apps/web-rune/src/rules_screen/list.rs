use super::*;

#[test]
fn inline_confirmation_focuses_cancel_then_restores_delete() {
    let mut state = AppState::from_url("/settings/agents");
    state.settings.agents.rules.rows = Some(vec![Rule {
        id: "x".into(),
        draft: Draft {
            tool: "read".into(),
            ..Draft::default()
        },
    }]);
    let mut rt = rune::Runtime::new(state, super::view, (600., 1600.), rune::Env::new(false, 1.));
    rt.frame(0.);
    for (action, key) in [
        (Action::Request, "rule-delete-cancel:x"),
        (Action::Cancel, "rule-delete:x"),
    ] {
        rt.update(|state, tx| action.press("x", state, tx));
        rt.frame(0.);
        assert!(
            rt.elements()
                .iter()
                .any(|e| e.focused && e.key.as_deref() == Some(key))
        );
    }
}

#[derive(Clone, Copy)]
enum Action {
    Edit,
    Request,
    Confirm,
    Cancel,
}
impl Action {
    fn press(self, id: &str, state: &mut AppState, tx: &mut Tx) {
        let s = &mut state.settings.agents.rules;
        if s.busy() {
            return;
        }
        match self {
            Self::Edit => {
                s.edit(id);
                tx.focus(TOOL, true);
            }
            Self::Request => {
                s.confirming = Some(id.into());
                s.delete_failed = false;
                s.retry_after = None;
                tx.focus(format!("rule-delete-cancel:{id}"), false);
            }
            Self::Cancel => {
                s.confirming = None;
                tx.focus(format!("rule-delete:{id}"), false);
            }
            Self::Confirm => submit(state, tx, Some(id)),
        }
    }
    fn control(self, rule: &Rule, busy: bool, tokens: &Tokens, kit: &Kit) -> El {
        let (key, label, variant) = match self {
            Self::Edit => ("rule-edit", "settings.ruleEdit", ButtonVariant::Outline),
            Self::Request => ("rule-delete", "settings.ruleDelete", ButtonVariant::Ghost),
            Self::Confirm => (
                "rule-delete-confirm-button",
                "settings.ruleDelete",
                ButtonVariant::Danger,
            ),
            Self::Cancel => (
                "rule-delete-cancel",
                "settings.ruleCancel",
                ButtonVariant::Ghost,
            ),
        };
        let id = rule.id.clone();
        let label = t(label);
        button(
            tokens,
            kit,
            variant,
            ControlSize::Small,
            label,
            format!("{key}:{id}"),
            busy,
            false,
            move |state: &mut AppState, tx: &mut Tx| self.press(&id, state, tx),
        )
        .test_id(key)
        .label(format!("{label} {}", rule.summary()))
    }
}
fn card(s: &RulesState, rule: &Rule, tokens: &Tokens, kit: &Kit) -> El {
    let mut card = col()
        .key(format!("rule-row-{}", rule.id))
        .test_id("rule-row")
        .role("listitem")
        .w_full()
        .gap(4.)
        .px(12.)
        .py(12.)
        .border(1., tokens.border_subtle())
        .radius(tokens.radius_md())
        .fill(tokens.bg_surface())
        .child(
            text(rule.summary())
                .wrap_anywhere()
                .font(TextStyle::new(14., 500.).lh(20.))
                .color(tokens.text_primary()),
        )
        .child(hint(tokens, t(rule.draft.mode.label_key())));
    if !rule.draft.note.is_empty() {
        card = card.child(hint(tokens, rule.draft.note.clone()).color(tokens.text_primary()));
    }
    let controls = |a: Action, b: Action| {
        row()
            .gap(8.)
            .wrap()
            .w_full()
            .mt(4.)
            .child(a.control(rule, s.busy(), tokens, kit))
            .child(b.control(rule, s.busy(), tokens, kit))
    };
    if s.confirming.as_ref() == Some(&rule.id) {
        card.child(
            col()
                .w_full()
                .gap(4.)
                .key("rule-delete-confirm")
                .test_id("rule-delete-confirm")
                .child(hint(tokens, t("settings.ruleDeleteConfirm")).color(tokens.text_primary()))
                .child(hint(tokens, t("settings.ruleDeleteBody")))
                .child(controls(Action::Confirm, Action::Cancel)),
        )
    } else {
        card.child(controls(Action::Edit, Action::Request))
    }
}
pub(super) fn view(s: &RulesState, rows: &[Rule], tokens: &Tokens, kit: &Kit) -> El {
    let mut root = col().w_full().gap(8.);
    if rows.is_empty() {
        root = root.child(hint(tokens, t("settings.rulesEmpty")));
    } else {
        root = root.child(
            rows.iter()
                .fold(col().w_full().gap(8.).role("list"), |list, rule| {
                    list.child(card(s, rule, tokens, kit))
                }),
        );
    }
    if s.delete_failed {
        root = root.child(failure(tokens, s, "settings.rulesDeleteFailed"));
    }
    if s.saved_stale {
        root = root.child(hint(tokens, t("settings.rulesSavedStale")).role("status"));
    }
    root
}
