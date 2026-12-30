//! Rune fact rows and own-notes section for the native Memory archive.
//!
//! Mirrors React's `MemoryFactRow` and `MemorySections::OwnNotesSection`:
//! untrusted fact data is plain text only, chain links jump to a fact id, and
//! inline edit/delete controls keep per-fact draft state in `State::drafts`.

use super::*;
use crate::kit_adapter::kit_from_tokens;
use rune::{LiveRegion, TextStyle, tok::type_};
use rune_kit::{Kit, TextArea, TextInput};

const HEADING_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
const ID_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(17.0).mono();
const META_FONT: TextStyle = TextStyle::new(12.0, 400.0).lh(17.0);
// React bounds only the own-notes excerpt (`boundRawText(text, 120)`); row
// text, topic, tags, chain reason and source render in full.
const MAX_SHORT: usize = 120;

/// A bounded metadata cell keyed `{test_id}-{fact_id}`.
fn cell(k: &Tokens, id: &str, test_id: &str, value: impl Into<String>) -> El {
    line(k, value)
        .key(format!("{test_id}-{id}"))
        .test_id(test_id)
        .font(META_FONT)
}

fn source_cell(k: &Tokens, f: &Fact) -> El {
    let id = &f.id;
    let base = row()
        .key(format!("memory-source-{id}"))
        .test_id("memory-source")
        .gap(4.0)
        .flex_wrap()
        .center_y();
    if f.session.is_empty() && f.message.is_empty() && f.at.is_empty() {
        return base.child(cell(
            k,
            id,
            "memory-source-text",
            t("memory.source.notRecorded"),
        ));
    }
    let rest = [f.message.as_str(), f.at.as_str()]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    let mut content = base;
    if !f.session.is_empty() {
        let session_id = f.session.clone();
        let aria = format!("{} {}", t("memory.source.openChat"), session_id);
        content = content.child(
            row()
                .key(format!("memory-source-link-{id}"))
                .role("link")
                .label(aria)
                .focusable(true)
                .press_on_return()
                .on_press(move |s: &mut AppState, tx: &mut Tx| {
                    crate::history::navigate(
                        s,
                        tx,
                        Route::Chat {
                            session_id: session_id.clone(),
                            message_id: None,
                        },
                    );
                })
                .child(line(k, f.session.clone()).color(k.accent())),
        );
    }
    if !f.session.is_empty() && !rest.is_empty() {
        content = content.child(cell(k, id, "memory-source-separator", " · "));
    }
    if !rest.is_empty() {
        content = content.child(cell(k, id, "memory-source-meta", rest));
    }
    content
}

fn chain_link(k: &Tokens, fact_id: &str, target: &str, forward: bool, excerpt: String) -> El {
    let key_name = if forward {
        "memory.chain.supersedesFact"
    } else {
        "memory.chain.supersededByFact"
    };
    let aria = fmt(
        key_name,
        &[("id", Arg::Text(target)), ("excerpt", Arg::Text(&excerpt))],
    );
    let target_id = target.to_owned();
    button(
        k,
        "memory-chain-link",
        target,
        move |s: &mut AppState, tx: &mut Tx| act(s, tx, &target_id, Action::Jump),
    )
    .key(format!("memory-chain-link-{fact_id}-{target}"))
    .label(aria)
}

fn chain(k: &Tokens, m: &State, f: &Fact) -> Option<El> {
    let reverse = m.reverse(&f.id);
    if f.supersedes.is_empty() && reverse.is_empty() && f.reason.is_empty() {
        return None;
    }
    let id = &f.id;
    let mut view = col()
        .key(format!("memory-chain-{id}"))
        .test_id("memory-chain")
        .gap(4.0)
        .w_full();
    if !f.supersedes.is_empty() {
        let mut links = row()
            .key(format!("memory-chain-supersedes-{id}"))
            .gap(4.0)
            .flex_wrap()
            .center_y()
            .child(cell(
                k,
                id,
                "memory-chain-supersedes-label",
                t("memory.chain.supersedes"),
            ));
        for target in &f.supersedes {
            links = links.child(chain_link(k, id, target, true, m.excerpt(target)));
        }
        view = view.child(links);
    }
    if !f.supersedes.is_empty() || !f.reason.is_empty() {
        let reason = if f.reason.is_empty() {
            t("memory.chain.reasonNotRecorded").to_owned()
        } else {
            f.reason.clone()
        };
        view = view.child(
            line(k, format!("{}: {}", t("memory.chain.reason"), reason))
                .key(format!("memory-chain-reason-{id}"))
                .test_id("memory-chain-reason")
                .font(META_FONT),
        );
    }
    if !reverse.is_empty() {
        let mut links = row()
            .key(format!("memory-chain-superseded-by-{id}"))
            .gap(4.0)
            .flex_wrap()
            .center_y()
            .child(cell(
                k,
                id,
                "memory-chain-superseded-by-label",
                t("memory.chain.supersededBy"),
            ));
        for target in reverse {
            links = links.child(chain_link(k, id, target, false, m.excerpt(target)));
        }
        view = view.child(links);
    }
    Some(view)
}

#[derive(Clone, Copy)]
enum Field {
    Body,
    Topic,
    EditReason,
    Reason,
}

fn draft_field(
    id: &str,
    which: Field,
) -> impl for<'a> Fn(&'a mut AppState) -> &'a mut TextEdit + 'static {
    let id = id.to_owned();
    move |s: &mut AppState| {
        let d = s.memory.drafts.entry(id.clone()).or_default();
        match which {
            Field::Body => &mut d.body,
            Field::Topic => &mut d.topic,
            Field::EditReason => &mut d.edit_reason,
            Field::Reason => &mut d.reason,
        }
    }
}

fn edit_fields(_k: &Tokens, kit: &Kit, id: &str, d: &Draft) -> El {
    let body = draft_field(id, Field::Body);
    let topic = draft_field(id, Field::Topic);
    let reason = draft_field(id, Field::EditReason);
    col()
        .key(format!("memory-edit-form-{id}"))
        .test_id("memory-edit-form")
        .w_full()
        .gap(8.0)
        .child(
            TextArea::new(&d.body)
                .label(t("memory.textLabel"))
                .rows(3)
                .width(None)
                .disabled(d.busy)
                .on_edit(body)
                .on_change(|_: &mut AppState, _: &mut Tx| {})
                .build(kit)
                .key(format!("memory-edit-text-{id}"))
                .test_id("memory-edit-text")
                .min_h(44.0),
        )
        .child(
            TextInput::new(&d.topic)
                .label(t("memory.topicLabel"))
                .disabled(d.busy)
                .on_edit(topic)
                .on_change(|_: &mut AppState, _: &mut Tx| {})
                .build(kit)
                .key(format!("memory-edit-topic-{id}"))
                .test_id("memory-edit-topic")
                .min_h(44.0),
        )
        .child(
            TextInput::new(&d.edit_reason)
                .label(t("memory.editReasonLabel"))
                .placeholder(t("memory.editReasonPlaceholder"))
                .disabled(d.busy)
                .on_edit(reason)
                .on_change(|_: &mut AppState, _: &mut Tx| {})
                .build(kit)
                .key(format!("memory-edit-reason-{id}"))
                .test_id("memory-edit-reason")
                .min_h(44.0),
        )
}

fn delete_panel(k: &Tokens, kit: &Kit, id: &str, d: &Draft) -> El {
    let confirm_id = id.to_owned();
    let cancel_id = id.to_owned();
    let empty_reason = d.reason.text.trim().is_empty();
    col()
        .key(format!("memory-delete-panel-{id}"))
        .test_id("memory-delete-panel")
        .role("group")
        .w_full()
        .gap(8.0)
        .padding(8.0)
        .border(1.0, k.border_subtle())
        .radius(k.radius_sm())
        .child(line(k, t("memory.deleteReasonLabel")).font(META_FONT))
        .child(
            TextInput::new(&d.reason)
                .label(t("memory.deleteReasonLabel"))
                .placeholder(t("memory.deleteReasonPlaceholder"))
                .disabled(d.busy)
                .on_edit(draft_field(id, Field::Reason))
                .on_change(|_: &mut AppState, _: &mut Tx| {})
                .build(kit)
                .key(format!("memory-delete-reason-{id}"))
                .test_id("memory-delete-reason")
                .min_h(44.0),
        )
        .child(
            button(
                k,
                "memory-delete",
                t("memory.deleteConfirm"),
                move |s: &mut AppState, tx: &mut Tx| act(s, tx, &confirm_id, Action::Delete),
            )
            .key(format!("memory-delete-{id}"))
            .label(fmt(
                "memory.action.confirmDeleteFact",
                &[("id", Arg::Text(id))],
            ))
            .disabled(d.busy || empty_reason)
            .focusable(!d.busy && !empty_reason),
        )
        .child(
            button(
                k,
                "memory-delete-cancel",
                t("memory.cancel"),
                move |s: &mut AppState, tx: &mut Tx| act(s, tx, &cancel_id, Action::CancelDelete),
            )
            .key(format!("memory-delete-cancel-{id}"))
            .label(fmt("memory.action.cancelDelete", &[("id", Arg::Text(id))]))
            .disabled(d.busy)
            .focusable(!d.busy),
        )
}

fn actions(k: &Tokens, kit: &Kit, id: &str, draft: Option<&Draft>) -> El {
    let mut view = col()
        .key(format!("memory-actions-{id}"))
        .test_id("memory-actions")
        .w_full()
        .gap(8.0);
    if let Some(d) = draft
        && d.editing
    {
        let save_id = id.to_owned();
        let cancel_id = id.to_owned();
        let over_limit = d.edit_reason_over_limit();
        view = view
            .child(
                button(
                    k,
                    "memory-save",
                    t("memory.save"),
                    move |s: &mut AppState, tx: &mut Tx| act(s, tx, &save_id, Action::Save),
                )
                .key(format!("memory-save-{id}"))
                .label(fmt("memory.action.saveFact", &[("id", Arg::Text(id))]))
                .disabled(d.busy || over_limit)
                .focusable(!d.busy && !over_limit),
            )
            .child(
                button(
                    k,
                    "memory-cancel-edit",
                    t("memory.cancel"),
                    move |s: &mut AppState, tx: &mut Tx| act(s, tx, &cancel_id, Action::CancelEdit),
                )
                .key(format!("memory-cancel-edit-{id}"))
                .label(fmt("memory.action.cancelEdit", &[("id", Arg::Text(id))]))
                .disabled(d.busy)
                .focusable(!d.busy),
            );
    } else {
        let edit_id = id.to_owned();
        let delete_id = id.to_owned();
        view = view
            .child(
                button(
                    k,
                    "memory-edit",
                    t("memory.edit"),
                    move |s: &mut AppState, tx: &mut Tx| act(s, tx, &edit_id, Action::Edit),
                )
                .key(format!("memory-edit-{id}"))
                .label(fmt("memory.action.editFact", &[("id", Arg::Text(id))])),
            )
            .child({
                let deleting = draft.is_some_and(|d| d.deleting);
                let mut toggle = button(
                    k,
                    "memory-delete-toggle",
                    t("memory.delete"),
                    move |s: &mut AppState, tx: &mut Tx| {
                        act(s, tx, &delete_id, Action::DeleteToggle)
                    },
                )
                .key(format!("memory-delete-toggle-{id}"))
                .label(fmt("memory.action.deleteFact", &[("id", Arg::Text(id))]))
                .expanded(deleting);
                if deleting {
                    toggle = toggle.controls(format!("memory-delete-panel-{id}"));
                }
                toggle
            });
    }
    if let Some(d) = draft
        && d.deleting
    {
        view = view.child(delete_panel(k, kit, id, d));
    }
    if let Some(error) = draft.and_then(|d| d.error) {
        view = view.child(
            line(k, t(error))
                .key(format!("memory-error-{id}"))
                .test_id("memory-error")
                .role("alert")
                .live_region(LiveRegion::Assertive)
                .color(k.danger()),
        );
    }
    view
}

fn fact_row(m: &State, k: &Tokens, kit: &Kit, f: &Fact) -> El {
    let id = &f.id;
    let draft = m.drafts.get(id);
    let editing = draft.is_some_and(|d| d.editing);
    let mut head = row()
        .key(format!("memory-row-head-{id}"))
        .w_full()
        .flex_wrap()
        .gap(8.0)
        .center_y()
        .child(
            line(k, id.clone())
                .key(format!("memory-id-{id}"))
                .test_id("memory-id")
                .font(ID_FONT)
                .color(k.text_primary()),
        )
        .child(cell(k, id, "memory-kind", label("kind", &f.kind)))
        .child(cell(
            k,
            id,
            "memory-status",
            label("status", &effective_fact(f, browser::now())),
        ))
        .child(cell(k, id, "memory-trust", label("trust", &f.trust)));
    // Absent scope is unknown: render no badge at all, never a guess.
    if !f.scope.is_empty() {
        head = head.child(cell(k, id, "memory-scope", label("scope", &f.scope)));
    }
    let topic = if editing {
        draft.map_or(f.topic.as_str(), |d| d.topic.text.as_str())
    } else {
        f.topic.as_str()
    };
    let mut topic_row = row()
        .key(format!("memory-topic-row-{id}"))
        .w_full()
        .flex_wrap()
        .gap(8.0)
        .center_y()
        .child(cell(k, id, "memory-topic", topic.to_owned()));
    if !f.tags.is_empty() {
        topic_row = topic_row.child(cell(k, id, "memory-tags", f.tags.join(", ")));
    }
    let created = if f.created.is_empty() {
        t("memory.date.notRecorded")
    } else {
        &f.created
    };
    let confirmed = if f.confirmed.is_empty() {
        t("memory.date.notRecorded")
    } else {
        &f.confirmed
    };
    let expires = if f.expires.is_empty() {
        t("memory.neverExpires")
    } else {
        &f.expires
    };
    let mut view = col()
        .key(format!("memory-row-{id}"))
        .test_id("memory-row")
        .focusable(true)
        .tab_index(-1)
        .w_full()
        .gap(6.0)
        .padding(12.0)
        .border(1.0, k.border_subtle())
        .radius(k.radius_sm())
        .fill(k.bg_surface())
        .child(head)
        .child(topic_row)
        .child(
            col()
                .key(format!("memory-provenance-{id}"))
                .w_full()
                .gap(2.0)
                .child(cell(k, id, "memory-actor", label("actor", m.actor(f))))
                .child(source_cell(k, f))
                .child(
                    row()
                        .key(format!("memory-dates-{id}"))
                        .w_full()
                        .flex_wrap()
                        .gap(8.0)
                        .child(cell(k, id, "memory-created", created))
                        .child(cell(k, id, "memory-confirmed", confirmed))
                        .child(cell(k, id, "memory-expires", expires)),
                ),
        );
    if editing && let Some(d) = draft {
        view = view.child(edit_fields(k, kit, id, d));
    } else {
        view = view.child(
            line(k, f.text.clone())
                .key(format!("memory-text-{id}"))
                .test_id("memory-text")
                .font(type_::BODY)
                .color(k.text_primary()),
        );
    }
    if let Some(links) = chain(k, m, f) {
        view = view.child(links);
    }
    view.child(actions(k, kit, id, draft))
}

fn own_notes(k: &Tokens, facts: &[&Fact]) -> El {
    let mut view = col()
        .key("memory-own-notes")
        .test_id("memory-own-notes")
        .role("region")
        .label(t("memory.ownNotes.heading"))
        .focusable(true)
        .tab_index(0)
        .w_full()
        .gap(8.0)
        .child(
            text(t("memory.ownNotes.heading"))
                .key("memory-own-notes-heading")
                .role("heading")
                .level(2)
                .font(HEADING_FONT)
                .color(k.text_secondary()),
        )
        .child(line(k, t("memory.ownNotes.body")));
    for f in facts {
        let id = &f.id;
        view = view.child(
            row()
                .key(format!("memory-own-notes-row-{id}"))
                .test_id("memory-own-notes-row")
                .w_full()
                .flex_wrap()
                .gap(8.0)
                .padding(8.0)
                .border(1.0, k.border_subtle())
                .radius(k.radius_sm())
                .fill(k.bg_surface())
                .child(cell(k, id, "memory-own-notes-id", id.clone()))
                .child(cell(k, id, "memory-own-notes-topic", f.topic.clone()))
                .child(cell(
                    k,
                    id,
                    "memory-own-notes-text",
                    bounded(&f.text, MAX_SHORT),
                ))
                .child(cell(
                    k,
                    id,
                    "memory-own-notes-status",
                    label("status", &effective_fact(f, browser::now())),
                )),
        );
    }
    view
}

pub(super) fn archive(m: &State, k: &Tokens) -> El {
    let kit = kit_from_tokens(k);
    let shown = m.shown();
    let mut view = col().key("memory-archive").w_full().gap(8.0).child(
        text(t("memory.archiveHeading"))
            .key("memory-archive-heading")
            .test_id("memory-archive-heading")
            .role("heading")
            .level(2)
            .focusable(true)
            .tab_index(-1)
            .font(HEADING_FONT)
            .color(k.text_secondary()),
    );
    if shown.is_empty() {
        // React branches on `fullActive` (full mode with a completed result):
        // while searching or after a failed search the loaded-window copy stays.
        let no_matches = if m.result.is_some() {
            "memory.search.noMatches"
        } else {
            "memory.filter.noMatches"
        };
        view = view.child(
            line(k, t(no_matches))
                .key("memory-no-matches")
                .test_id("memory-no-matches"),
        );
    } else {
        let mut region = col()
            .key("memory-archive-region")
            .test_id("memory-archive-region")
            .role("region")
            .label(t("memory.archiveHeading"))
            .focusable(true)
            .tab_index(0)
            .w_full()
            .gap(8.0);
        for f in &shown {
            region = region.child(fact_row(m, k, &kit, f));
        }
        view = view.child(region);
    }
    let own: Vec<&Fact> = shown.iter().copied().filter(|f| f.scope == "own").collect();
    if !own.is_empty() {
        view = view.child(own_notes(k, &own));
    }
    view
}
