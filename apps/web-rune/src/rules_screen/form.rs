use super::*;
use crate::components::choice::radio_group;
use rune::TextEdit;
use rune_kit::{Field as KitField, TextInput};

pub(super) struct Editor {
    fields: [TextEdit; 4],
    mode: Mode,
}
impl Default for Editor {
    fn default() -> Self {
        Self::from(&Draft::default())
    }
}
impl From<&Draft> for Editor {
    fn from(d: &Draft) -> Self {
        Self {
            fields: [&d.tool, &d.server, &d.resource, &d.note].map(TextEdit::new),
            mode: d.mode,
        }
    }
}
impl Editor {
    pub(super) fn draft(&self) -> Draft {
        let [tool, server, resource, note] = self.fields.each_ref().map(|edit| edit.text.clone());
        Draft {
            tool,
            server,
            resource,
            note,
            mode: self.mode,
        }
    }
}
fn input(s: &RulesState, kit: &Kit, index: usize) -> El {
    let (key, label, max, field) = [
        (TOOL, "settings.ruleTool", 128, Some(Field::Tool)),
        (SERVER, "settings.ruleServer", 128, Some(Field::Server)),
        ("rule-resource", "settings.ruleResource", 512, None),
        ("rule-note", "settings.ruleNote", 1000, None),
    ][index];
    let label = if index == 0 {
        format!("{} {}", t(label), t("settings.ruleRequired"))
    } else {
        t(label).into()
    };
    let error = s
        .error
        .filter(|error| Some(error.field) == field)
        .map(|error| t(error.key));
    // Kit directly: the shared facade has no required or UTF-16 budget slots.
    let description = (index == 2).then(|| t("settings.ruleResourceHint"));
    let control = TextInput::new(&s.editor.fields[index])
        .label(label.clone())
        .description(description.unwrap_or_default())
        .width(None)
        .height(44.)
        .required(index == 0)
        .invalid(error.is_some())
        .input_budget(rune::InputBudget::utf16_user(max))
        .disabled(s.busy())
        .on_edit(move |state: &mut AppState| &mut state.settings.agents.rules.editor.fields[index])
        .on_change(|state: &mut AppState, _: &mut Tx| state.settings.agents.rules.error = None)
        .build(kit)
        .key(key)
        .test_id(key)
        .min_h(44.);
    let mut group = KitField::new().label(label).control(control);
    if let Some(description) = description {
        group = group.prefix(description);
    }
    if let Some(error) = error {
        group = group.error(error);
    }
    group.build(kit).key(format!("{key}-field"))
}
fn modes(s: &RulesState, tokens: &Tokens, kit: &Kit) -> El {
    let mode = s.editor.mode;
    let options = [Mode::Auto, Mode::ExplicitOnly, Mode::Ask, Mode::Handoff]
        .map(|m| (m.as_str().into(), t(m.label_key()).into()));
    let label = t("settings.ruleMode");
    let mut root = col().w_full().gap(4.).child(
        radio_group(
            tokens,
            kit,
            "rule-mode",
            label,
            Some(t(mode.hint_key())),
            &options,
            Some(mode.as_str()),
            s.busy(),
            |state: &mut AppState, id, _| {
                let s = &mut state.settings.agents.rules;
                if !s.busy()
                    && let Some(mode) = Mode::ALL.into_iter().find(|m| m.as_str() == id)
                {
                    s.editor.mode = mode;
                    s.error = None;
                }
            },
        )
        .test_id("rule-mode"),
    );

    if mode == Mode::Auto {
        let draft = s.editor.draft();
        let preview = draft.preview();
        if !preview.is_empty() {
            root = root.child(
                hint(
                    tokens,
                    i18n::format(
                        i18n::key("settings.rulePatternPreview"),
                        &[("pattern", i18n::Arg::Text(&preview))],
                    ),
                )
                .key("rule-pattern-preview")
                .test_id("rule-pattern-preview"),
            );
        }
        if draft::trim(&draft.resource).is_empty() {
            root = root.child(
                hint(tokens, t("settings.ruleAutoAnyResource"))
                    .key("rule-auto-any-resource")
                    .test_id("rule-auto-any-resource"),
            );
        }
    }
    root
}
pub(super) fn view(s: &RulesState, tokens: &Tokens, kit: &Kit) -> El {
    let mut root = col()
        .key("rule-form")
        .test_id("rule-form")
        .w_full()
        .mt(16.)
        .gap(12.);
    for index in 0..3 {
        root = root.child(input(s, kit, index));
    }
    root = root.child(modes(s, tokens, kit)).child(input(s, kit, 3));
    if s.save_failed {
        root = root.child(failure(tokens, s, "settings.rulesFailed"));
    }
    let mut actions = row().w_full().wrap().gap(8.).child(
        button(
            tokens,
            kit,
            ButtonVariant::Primary,
            ControlSize::Small,
            t(if s.editing.is_some() {
                "settings.ruleSave"
            } else {
                "settings.ruleAdd"
            }),
            "rule-save",
            s.busy(),
            false,
            |state: &mut AppState, tx: &mut Tx| submit(state, tx, None),
        )
        .test_id("rule-save"),
    );
    if s.editing.is_some() {
        actions = actions.child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("settings.ruleCancel"),
                "rule-cancel-edit",
                s.busy(),
                false,
                |state: &mut AppState, tx: &mut Tx| {
                    let s = &mut state.settings.agents.rules;
                    if !s.busy()
                        && let Some(id) = s.editing.take()
                    {
                        s.reset();
                        tx.focus(format!("rule-edit:{id}"), false);
                    }
                },
            )
            .test_id("rule-cancel-edit"),
        );
    }
    root.child(actions)
}
