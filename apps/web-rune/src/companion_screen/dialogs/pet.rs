//! Pet selection dialog (`PetSelectionDialog`), split from `dialogs` for
//! the 600-line file limit; the opener is re-exported as
//! `dialogs::open_pet` for the profile popover.
use super::super::model::*;
use super::super::sprite::sprite_frame;
use super::super::*;
use super::{BODY, SMALL};
use crate::components::{
    button::{ButtonVariant, button},
    dialog::dialog,
    text_input::text_input,
};
use rune::{TextStyle, col, row, text};
use rune_kit::ControlSize;

// --- Pet selection dialog --------------------------------------------------

pub(in crate::companion_screen) fn open_pet(
    s: &mut AppState,
    tx: &mut Tx,
    companion_id: &str,
    return_key: &str,
) {
    let Some(record) = s.history.companion(companion_id).cloned() else {
        return;
    };
    s.companion.pet_for = Some(companion_id.to_owned());
    s.companion.pet_return = Some(return_key.to_owned());
    s.companion.pet_selected = record
        .pet_id
        .clone()
        .unwrap_or_else(|| PRESET_PET_ID.to_owned());
    s.companion.pet_nickname = TextEdit::new(record.pet_nickname.clone().unwrap_or_default());
    s.companion.pet_ticket = None;
    s.companion.pet_save_failed = false;
    tx.focus_in("pet-selection-nickname", "input", false);
}

fn close_pet_quiet(s: &mut AppState) {
    if s.companion.pet_ticket.is_some() {
        return;
    }
    s.companion.pet_for = None;
}

fn close_pet(s: &mut AppState, tx: &mut Tx, restore_focus: bool) {
    if s.companion.pet_ticket.is_some() {
        return;
    }
    let target = s.companion.pet_return.take();
    s.companion.pet_for = None;
    if restore_focus {
        restore(tx, &target, &["pet-selection-nickname"]);
    }
}

fn pet_dirty(s: &AppState, record: &CompanionRecord) -> bool {
    let saved_id = record
        .pet_id
        .clone()
        .unwrap_or_else(|| PRESET_PET_ID.to_owned());
    let saved_nickname = record.pet_nickname.clone().unwrap_or_default();
    s.companion.pet_selected != saved_id || s.companion.pet_nickname.text.trim() != saved_nickname
}

fn save_pet(s: &mut AppState, record: &CompanionRecord) {
    if s.companion.pet_ticket.is_some() || !pet_dirty(s, record) {
        return;
    }
    let saved_id = record
        .pet_id
        .clone()
        .unwrap_or_else(|| PRESET_PET_ID.to_owned());
    let saved_nickname = record.pet_nickname.clone().unwrap_or_default();
    let nickname = truncate_utf16(s.companion.pet_nickname.text.trim(), NAME_MAX_UTF16);
    let patch = PetPatch {
        pet_id: (s.companion.pet_selected != saved_id).then(|| s.companion.pet_selected.clone()),
        pet_nickname: (nickname != saved_nickname).then(|| nickname.clone()),
    };
    let request = update_request(&record.id, &patch);
    let seq = s.companion.next_seq();
    let visit = s.companion.visit;
    let ticket = PetTicket {
        visit,
        seq,
        companion: record.id.clone(),
        version: record.session_id.clone(),
        selected: s.companion.pet_selected.clone(),
        nickname,
    };
    s.companion.pet_save_failed = false;
    s.companion.pet_ticket = Some(ticket);
    let stored = s.companion.pet_ticket.as_ref().unwrap();
    browser::send(
        s,
        FetchJob::PetSave {
            ticket: PetTicket {
                visit: stored.visit,
                seq: stored.seq,
                companion: stored.companion.clone(),
                version: stored.version.clone(),
                selected: stored.selected.clone(),
                nickname: stored.nickname.clone(),
            },
            request,
        },
    );
}

fn reload_pets(s: &mut AppState) {
    s.companion.pets = PetsList::Loading;
    let ticket = s.companion.ticket();
    s.companion.pets_ticket = Some(ticket);
    browser::send(s, FetchJob::Pets(ticket));
}

fn pets_rows(s: &AppState) -> &[PetEntry] {
    match &s.companion.pets {
        PetsList::Ready(rows) => rows,
        _ => &[],
    }
}

fn pet_tile(
    s: &AppState,
    tokens: &Tokens,
    pet_id: &str,
    label: &str,
    version: u8,
    pending: bool,
) -> El {
    let selected = s.companion.pet_selected == pet_id;
    let (sheet, sheet_version) = sheet_for_pet(Some(pet_id), pets_rows(s));
    let _ = version;
    let frame = frame_for(PetState::Idle, None, false, sheet_version, false);
    let id = pet_id.to_owned();
    col()
        .key(format!("pet-choice-{pet_id}"))
        .test_id("pet-choice")
        .role("button")
        .label(label.to_owned())
        .focusable(true)
        .press_on_return()
        .disabled(pending)
        .on_press(move |s: &mut AppState, _: &mut Tx| {
            s.companion.pet_selected = id.clone();
            s.companion.pet_save_failed = false;
        })
        .w(96.)
        .gap(4.)
        .padding(6.)
        .radius(tokens.radius_md())
        .border(
            1.,
            if selected {
                tokens.accent()
            } else {
                tokens.border_subtle()
            },
        )
        .center()
        .child(sprite_frame(
            &sheet,
            sheet_version,
            frame,
            48.,
            &format!("pet-choice-{pet_id}-sprite"),
        ))
        .child(
            text(label.to_owned())
                .truncate()
                .font(SMALL)
                .color(tokens.text_primary()),
        )
}

pub(super) fn pet_dialog(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    layer: &mut Vec<El>,
    record: &CompanionRecord,
) {
    let pending = s.companion.pet_ticket.is_some();
    let dirty = pet_dirty(s, record);
    let rows = pets_rows(s).to_vec();
    let (sheet, version) = sheet_for_pet(Some(&s.companion.pet_selected), &rows);
    let frame = frame_for(PetState::Idle, None, false, version, false);
    let mut content = col()
        .key("pet-selection-dialog")
        .test_id("pet-selection-dialog")
        .role("dialog")
        .label(t("companion.pets.title").to_owned())
        .w_full()
        .gap(12.);
    let mut head = row()
        .key("pet-selection-head")
        .w_full()
        .gap(8.)
        .center_y()
        .child(
            text(t("companion.pets.title"))
                .role("heading")
                .level(2)
                .wrap_anywhere()
                .grow(1.)
                .font(TextStyle::new(18., 600.).lh(26.))
                .color(tokens.text_primary()),
        );
    if dirty {
        let record = record.clone();
        head = head.child(
            button(
                tokens,
                kit,
                ButtonVariant::Primary,
                ControlSize::Small,
                if pending {
                    t("companion.pets.saving")
                } else {
                    t("companion.pets.save")
                },
                "pet-selection-save",
                pending,
                pending,
                move |s: &mut AppState, _: &mut Tx| save_pet(s, &record),
            )
            .test_id("pet-selection-save"),
        );
    }
    head = head.child(
        button(
            tokens,
            kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            t("companion.pets.close"),
            "pet-selection-close",
            pending,
            false,
            |s: &mut AppState, tx: &mut Tx| close_pet(s, tx, true),
        )
        .test_id("pet-selection-close"),
    );
    content = content.child(head);
    content = content.child(
        col()
            .key("pet-selection-preview")
            .test_id("pet-selection-preview")
            .role("img")
            .label(t("companion.pets.preview").to_owned())
            .w_full()
            .min_h(128.)
            .center()
            .padding(16.)
            .radius(tokens.radius_md())
            .border(1., tokens.border_subtle())
            .fill(tokens.bg_app())
            .child(sprite_frame(
                &sheet,
                version,
                frame,
                112.,
                "pet-selection-preview-sprite",
            )),
    );
    content = content.child(
        text_input(
            tokens,
            kit,
            &s.companion.pet_nickname,
            "pet-selection-nickname",
            t("companion.pets.nickname"),
            "",
            None,
            None,
            pending,
            |s: &mut AppState| &mut s.companion.pet_nickname,
            |s: &mut AppState, _: &mut Tx| s.companion.pet_save_failed = false,
            None::<fn(&mut AppState, &mut Tx)>,
        )
        .test_id("pet-selection-nickname"),
    );
    content = content.child(
        col()
            .key("pet-selection-presets")
            .w_full()
            .gap(8.)
            .child(section_head(tokens, t("companion.pets.presets")))
            .child(
                row()
                    .key("pet-selection-preset-tiles")
                    .gap(8.)
                    .flex_wrap()
                    .child(pet_tile(
                        s,
                        tokens,
                        PRESET_PET_ID,
                        t("pets.presetCatName"),
                        2,
                        pending,
                    )),
            ),
    );
    let mut own = col()
        .key("pet-selection-own")
        .w_full()
        .gap(8.)
        .child(section_head(tokens, t("companion.pets.ownPets")));
    match &s.companion.pets {
        PetsList::Loading => {
            own = own.child(
                text(t("pets.loading"))
                    .key("pet-selection-pets-loading")
                    .role("status")
                    .wrap_anywhere()
                    .font(BODY)
                    .color(tokens.text_muted()),
            );
        }
        PetsList::Error => {
            own = own.child(
                row()
                    .key("pet-selection-pets-error")
                    .w_full()
                    .gap(8.)
                    .center_y()
                    .child(
                        text(t("pets.loadFailed"))
                            .wrap_anywhere()
                            .grow(1.)
                            .font(BODY)
                            .color(tokens.danger()),
                    )
                    .child(
                        button(
                            tokens,
                            kit,
                            ButtonVariant::Ghost,
                            ControlSize::Small,
                            t("pets.retry"),
                            "pet-selection-pets-retry",
                            pending,
                            false,
                            |s: &mut AppState, _: &mut Tx| reload_pets(s),
                        )
                        .test_id("pet-selection-pets-retry"),
                    ),
            );
        }
        PetsList::Ready(pets) if pets.is_empty() => {
            own = own.child(
                text(t("pets.empty"))
                    .wrap_anywhere()
                    .font(BODY)
                    .color(tokens.text_muted()),
            );
        }
        PetsList::Ready(pets) => {
            let mut tiles = row()
                .key("pet-selection-own-tiles")
                .w_full()
                .gap(8.)
                .flex_wrap();
            for pet in pets {
                tiles = tiles.child(pet_tile(
                    s,
                    tokens,
                    pet.id(),
                    pet.name(),
                    pet.atlas_version(),
                    pending,
                ));
            }
            own = own.child(tiles);
        }
    }
    let session_id = record.session_id.clone();
    own = own.child(
        button(
            tokens,
            kit,
            ButtonVariant::Ghost,
            ControlSize::Small,
            t("companion.pets.create"),
            "pet-selection-create",
            pending,
            false,
            move |s: &mut AppState, tx: &mut Tx| {
                s.chat
                    .fill_composer(&session_id, t("companion.pets.createSeed"), true, tx);
                close_pet(s, tx, true);
            },
        )
        .test_id("pet-selection-create"),
    );
    content = content.child(own);
    if s.companion.pet_save_failed {
        content = content.child(
            text(t("companion.pets.saveFailed"))
                .key("pet-selection-error")
                .test_id("pet-selection-error")
                .role("alert")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    dialog(
        tokens,
        kit,
        "pet-selection-dialog-modal",
        t("companion.pets.title"),
        None,
        t("companion.pets.close"),
        true,
        content,
        |s: &mut AppState| close_pet_quiet(s),
        layer,
    );
}

fn section_head(tokens: &Tokens, value: &str) -> El {
    text(value.to_owned())
        .role("heading")
        .level(3)
        .wrap_anywhere()
        .font(TextStyle::new(14., 600.).lh(20.))
        .color(tokens.text_secondary())
}
