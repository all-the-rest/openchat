use super::*;
use crate::{
    components::{
        button::{ButtonVariant, button},
        spinner::{SpinnerSize, spinner},
        text_input::text_input,
    },
    islands::{remove_worktree_copy, worktrees_note_copy},
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{Cx, El, LiveRegion, ScrollSpec, TextStyle, Tx, col, row, text};
use rune_kit::{ControlSize, Dialog as KitDialog};

const TITLE_FONT: TextStyle = TextStyle::new(18.0, 600.0).lh(28.0);
const SECTION_FONT: TextStyle = TextStyle::new(16.0, 600.0).lh(24.0);
const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
const SMALL_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(17.0);
const DIRECTORY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0).mono();

fn note_view(tokens: &Tokens, note_text: &str) -> El {
    let mut note = col()
        .key("worktrees-note")
        .test_id("worktrees-note")
        .role("note")
        .w_full()
        .px(worktrees_note_copy::NOTE_PAD_X)
        .py(worktrees_note_copy::NOTE_PAD_Y)
        .radius(tokens.radius_sm())
        .fill(tokens.bg_surface())
        .border(1.0, tokens.border_subtle())
        .child(
            text(note_text.to_owned())
                .key("worktrees-note-text")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .font(worktrees_note_copy::NOTE_FONT)
                .color(tokens.text_secondary()),
        );
    if let Some(min_h) = note_min_height(note_text) {
        note = note.min_h(min_h);
    }
    note
}

fn row_view(tokens: &Tokens, kit: &rune_kit::Kit, entry: &WorktreeInfo) -> El {
    let directory = entry.directory.clone();
    let open_directory = directory.clone();
    let aria = fmt(
        "worktrees.action.remove",
        &[("directory", Arg::Text(&directory))],
    );
    let branch_value = match &entry.branch {
        Some(branch) => text(branch.clone())
            .key(format!("worktree-branch:{directory}"))
            .test_id("worktree-branch")
            .wrap_anywhere()
            .font(SMALL_FONT)
            .color(tokens.text_secondary()),
        None => text(t("worktrees.branchUnknown"))
            .key(format!("worktree-branch-unknown:{directory}"))
            .test_id("worktree-branch-unknown")
            .wrap_anywhere()
            .font(SMALL_FONT)
            .color(tokens.text_muted()),
    };
    col()
        .key(format!("worktree-row:{directory}"))
        .test_id("worktree-row")
        .w_full()
        .gap(8.0)
        .px(12.0)
        .py(8.0)
        .radius(tokens.radius_sm())
        .fill(tokens.bg_surface())
        .border(1.0, tokens.border_subtle())
        .child(
            col()
                .key(format!("worktree-details:{directory}"))
                .w_full()
                .min_w(0.0)
                .gap(4.0)
                .child(
                    text(directory.clone())
                        .key(format!("worktree-directory:{directory}"))
                        .test_id("worktree-directory")
                        .w_full()
                        .wrap_anywhere()
                        .font(DIRECTORY_FONT)
                        .color(tokens.text_primary()),
                )
                .child(
                    row()
                        .key(format!("worktree-branch-line:{directory}"))
                        .w_full()
                        .flex_wrap()
                        .gap(4.0)
                        .child(
                            text(format!("{}: ", t("worktrees.branch")))
                                .wrap_anywhere()
                                .font(SMALL_FONT)
                                .color(tokens.text_muted()),
                        )
                        .child(branch_value),
                ),
        )
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("worktrees.action.removeShort"),
                remove_button_key(&directory),
                false,
                false,
                move |state: &mut AppState, tx: &mut Tx| open_remove(state, tx, &open_directory),
            )
            .label(aria)
            .shrink_by(0.0),
        )
}

fn create_field(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    value: &TextEdit,
    value_key: &'static str,
    label_key: &'static str,
    hint_key: &'static str,
    edit: fn(&mut AppState) -> &mut TextEdit,
) -> El {
    text_input(
        tokens,
        kit,
        value,
        value_key,
        t(label_key),
        "",
        Some(t(hint_key)),
        None,
        false,
        edit,
        |_: &mut AppState, _: &mut Tx| {},
        Some(submit_create),
    )
    // No test_id here: React's branch input id (`worktree-branch`) is an
    // id, not a testid, and the row branch span owns that testid.
}

fn dialog_layer(
    state: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    layer: &mut Vec<El>,
    target: &WorktreeInfo,
) {
    let title = t("worktrees.remove.title");
    let body = fmt(
        "worktrees.remove.body",
        &[("directory", Arg::Text(&target.directory))],
    );
    let dirty_body = t("worktrees.remove.dirtyBody");
    let seat = remove_worktree_copy::host_seat(title, &body, dirty_body);
    let mut content = col()
        .key(DIALOG_CONTENT)
        .test_id(DIALOG_KEY)
        .focusable(state.worktrees.removing())
        .tab_index(-1)
        .w_full()
        .gap(12.0)
        .child(
            text(body)
                .key("worktree-remove-body")
                .w_full()
                .wrap_anywhere()
                .font(remove_worktree_copy::BODY_FONT)
                .color(tokens.text_secondary()),
        )
        .child(
            text(dirty_body.to_owned())
                .key("worktree-remove-dirty-body")
                .w_full()
                .wrap_anywhere()
                .font(remove_worktree_copy::BODY_FONT)
                .color(tokens.text_secondary()),
        );
    if let Some(min_h) = dialog_body_min_height(title, seat) {
        content = content.min_h(min_h);
    }
    if let Some(problem) = state.worktrees.remove_problem {
        content = content.child(
            text(t(problem.key()))
                .key("worktree-remove-error")
                .test_id("worktree-remove-error")
                .role("alert")
                .w_full()
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(tokens.danger()),
        );
    }
    let removing = state.worktrees.removing();
    let confirm_label = if removing {
        t("worktrees.remove.busy")
    } else {
        t("worktrees.remove.confirm")
    };
    let footer = row()
        .key("worktree-remove-actions")
        .w_full()
        .gap(8.0)
        .justify_end()
        .flex_wrap()
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                t("worktrees.remove.cancel"),
                REMOVE_CANCEL,
                removing,
                false,
                cancel_remove,
            )
            .test_id(REMOVE_CANCEL),
        )
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Neutral,
                ControlSize::Small,
                confirm_label,
                REMOVE_CONFIRM,
                removing,
                false,
                |state: &mut AppState, tx: &mut Tx| submit_remove(state, tx, false),
            )
            .test_id(REMOVE_CONFIRM),
        )
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Danger,
                ControlSize::Small,
                t("worktrees.remove.force"),
                REMOVE_FORCE,
                removing,
                false,
                |state: &mut AppState, tx: &mut Tx| submit_remove(state, tx, true),
            )
            .test_id(REMOVE_FORCE),
        );
    KitDialog::alert(DIALOG_KEY, title)
        .open(true)
        .fit()
        .body_scrollable(true)
        .close_button(false)
        .on_close_tx(cancel_remove)
        .child(content)
        .footer(footer)
        .build(kit, layer);
}

pub(crate) fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let tokens = Tokens::resolve(state.dark(cx.system_dark()));
    let kit = kit_from_tokens(tokens);
    let w = &state.worktrees;
    let [top, right, bottom, left] = cx.safe_area();
    let note_text = t("worktrees.note");

    let mut inner = col()
        .key("worktrees-content")
        .w_full()
        .max_w(768.0)
        .px(16.0)
        .py(24.0)
        .gap(20.0)
        // Persistent announcer inside this screen's subtree (approvals
        // lesson): mounted whenever the screen is, never drained by a
        // shell drawer toggle. Carries the create notice live.
        .child(
            text(w.notice.clone().unwrap_or_default())
                .key(STATUS)
                .test_id(STATUS)
                .role("status")
                .live_region(LiveRegion::Polite)
                .focusable(true)
                .tab_index(-1)
                .absolute(0.0, 0.0)
                .size(2.0, 2.0)
                .color(tokens.bg_app()),
        )
        .child(
            col()
                .key("worktrees-header")
                .w_full()
                .gap(4.0)
                .child(
                    text(t("worktrees.title").to_owned())
                        .key(HEADING)
                        .role("heading")
                        .level(1)
                        .focusable(true)
                        .tab_index(-1)
                        .w_full()
                        .wrap_anywhere()
                        .font(TITLE_FONT)
                        .color(tokens.text_primary()),
                )
                .child(
                    text(t("worktrees.description").to_owned())
                        .key("worktrees-description")
                        .w_full()
                        .wrap_anywhere()
                        .font(BODY_FONT)
                        .color(tokens.text_muted()),
                ),
        )
        .child(note_view(tokens, note_text));

    if let Some(project) = &w.project_id {
        inner = inner.child(
            text(fmt("worktrees.project", &[("project", Arg::Text(project))]))
                .key("worktrees-project")
                .test_id("worktrees-project")
                .w_full()
                .wrap_anywhere()
                .font(SMALL_FONT)
                .color(tokens.text_muted()),
        );
    }

    inner = match w.status {
        LoadStatus::Loading => inner.child(
            row()
                .key("worktrees-loading")
                .test_id("worktrees-loading")
                .role("status")
                .w_full()
                .gap(8.0)
                .items_center()
                .child(spinner(
                    tokens,
                    &kit,
                    SpinnerSize::Small,
                    "worktrees-spinner",
                    false,
                ))
                .child(
                    text(t("worktrees.loading").to_owned())
                        .key("worktrees-loading-text")
                        .wrap_anywhere()
                        .font(BODY_FONT)
                        .color(tokens.text_muted()),
                ),
        ),
        LoadStatus::Error => inner
            .child(
                text(t("worktrees.loadFailed").to_owned())
                    .key("worktrees-load-error")
                    .test_id("worktrees-load-error")
                    .role("alert")
                    .w_full()
                    .wrap_anywhere()
                    .font(BODY_FONT)
                    .color(tokens.danger()),
            )
            .child(
                button(
                    tokens,
                    &kit,
                    ButtonVariant::Outline,
                    ControlSize::Small,
                    t("worktrees.retry"),
                    RETRY,
                    false,
                    false,
                    retry,
                )
                .test_id(RETRY),
            ),
        LoadStatus::Ready if w.rows.is_empty() => inner.child(
            text(t("worktrees.empty").to_owned())
                .key("worktrees-empty")
                .test_id("worktrees-empty")
                .w_full()
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(tokens.text_muted()),
        ),
        LoadStatus::Ready => {
            let list = col()
                .key("worktrees-list-section")
                .role("region")
                .label(t("worktrees.title").to_owned())
                .w_full()
                .child(
                    text(t("worktrees.title").to_owned())
                        .key("worktrees-list-heading")
                        .role("heading")
                        .level(2)
                        .w_full()
                        .wrap_anywhere()
                        .font(SECTION_FONT)
                        .color(tokens.text_primary()),
                );
            let mut ul = col()
                .key("worktrees-list")
                .test_id("worktrees-list")
                .w_full()
                .gap(8.0)
                .mt(8.0);
            for row in &w.rows {
                ul = ul.child(row_view(tokens, &kit, row));
            }
            inner.child(list.child(ul))
        }
    };

    if let Some(notice) = &w.notice {
        inner = inner.child(
            text(notice.clone())
                .key("worktrees-notice")
                .test_id("worktrees-notice")
                .w_full()
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(tokens.success()),
        );
    }

    let mut form = col()
        .key("worktree-create-form")
        .w_full()
        .gap(12.0)
        .padding(12.0)
        .radius(tokens.radius_sm())
        .fill(tokens.bg_surface())
        .border(1.0, tokens.border_subtle())
        .child(
            text(t("worktrees.create.title").to_owned())
                .key("worktrees-create-heading")
                .role("heading")
                .level(2)
                .w_full()
                .wrap_anywhere()
                .font(SECTION_FONT)
                .color(tokens.text_primary()),
        )
        .child(create_field(
            tokens,
            &kit,
            &state.worktrees.branch,
            BRANCH_KEY,
            "worktrees.create.branch",
            "worktrees.create.branchHint",
            |s: &mut AppState| &mut s.worktrees.branch,
        ))
        .child(create_field(
            tokens,
            &kit,
            &state.worktrees.from,
            FROM_KEY,
            "worktrees.create.from",
            "worktrees.create.fromHint",
            |s: &mut AppState| &mut s.worktrees.from,
        ))
        .child(create_field(
            tokens,
            &kit,
            &state.worktrees.name,
            NAME_KEY,
            "worktrees.create.name",
            "worktrees.create.nameHint",
            |s: &mut AppState| &mut s.worktrees.name,
        ));
    if let Some(problem) = w.create_problem {
        form = form.child(
            text(t(problem.key()).to_owned())
                .key(CREATE_ERROR)
                .test_id(CREATE_ERROR)
                .role("alert")
                .w_full()
                .wrap_anywhere()
                .font(BODY_FONT)
                .color(tokens.danger()),
        );
    }
    let submit_label = if w.creating {
        t("worktrees.create.creating")
    } else {
        t("worktrees.create.submit")
    };
    form = form.child(
        button(
            tokens,
            &kit,
            ButtonVariant::Primary,
            ControlSize::Small,
            submit_label,
            SUBMIT,
            w.creating || w.branch_ref().is_empty(),
            false,
            submit_create,
        )
        .test_id(SUBMIT),
    );
    inner = inner.child(form);

    let root = col()
        .key("worktrees-screen")
        .test_id("worktrees-screen")
        .scroll(ScrollSpec::default())
        .w_full()
        .h_full()
        .pt(top)
        .pb(bottom)
        .pl(left)
        .pr(right)
        .fill(tokens.bg_app())
        .child(inner);

    if let Some(target) = &state.worktrees.target {
        let mut layer = Vec::new();
        let target = target.clone();
        dialog_layer(state, tokens, &kit, &mut layer, &target);
        rune_kit::root(root, layer)
    } else {
        root
    }
}
