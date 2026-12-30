//! Pet metadata edit dialog (P2), mirroring React's `PetEditDialog` and
//! `usePets.update`: `PATCH /api/pets/{id}` with the trimmed name and the
//! description as-is, then an authoritative re-read — the list is never
//! written optimistically, and a failed save keeps an open dialog open
//! with its localized error. The name field caps user input at 80 UTF-16 units
//! (React's `maxLength=80`; the BFF schema stays the backstop for a stored
//! name) and is the modal's autofocus target, so it takes focus first;
//! the description counter counts UTF-16 units like JS `String.length`
//! and blocks saving past 500. Cancel discards the draft and stays
//! disabled during a save flight (React's pending Cancel); Escape/X
//! also close the dialog during a flight, but then only the UI goes
//! away — the ticket is retained and its completion still applies the
//! authoritative re-read (or nothing, on PATCH failure) without
//! focusing dialog elements. Focus parks inside the modal form
//! while a save flies, so completions settle
//! displaced-only focus: to Save after a failed PATCH, to Retry after
//! a failed re-read. Remaining deviations from React: Kit's
//! close (X) button has no React counterpart, and Escape/X return
//! focus explicitly via Kit's transaction-aware close callback. Draft state lives in
//! `PetsState.edit` (always present, cleared on close and on visit
//! reset), with a single flight ticketed by visit + sequence like the
//! delete flight in the parent module.
use super::*;
use crate::components::textarea::textarea;
use rune::TextEdit;
use rune::rune_json::{self, Value};
use rune_kit::{Field as KitField, TextInput as KitTextInput};

const FORM_KEY: &str = "pet-edit-form";
const NAME_MAX: usize = 80;
const DESCRIPTION_MAX: usize = 500;
const DIALOG_KEY: &str = "pet-edit-dialog";
const NAME_KEY: &str = "pet-edit-name";
const NAME_FIELD_KEY: &str = "pet-edit-name-field";
const DESCRIPTION_KEY: &str = "pet-edit-description";
const COUNTER_KEY: &str = "pet-description-counter";
const SAVE_KEY: &str = "pet-edit-save";
const CANCEL_KEY: &str = "pet-edit-cancel";

pub(super) fn edit_key(id: &str) -> String {
    format!("pet-row-edit:{id}")
}

// ECMAScript trim and \s include BOM but exclude NEXT LINE (the
// rules_screen draft precedent).
fn whitespace(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}
fn trim(text: &str) -> &str {
    text.trim_matches(whitespace)
}
fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// A begun save flight. `visit` + `seq` must both still match for its
/// completion to apply, so a flight from a previous visit can neither
/// clear the new visit's busy state nor announce into it.
#[derive(Clone)]
struct EditTicket {
    visit: u64,
    seq: u64,
    id: String,
    request: FetchRequest,
}

/// The edit draft: always present on `PetsState` (like the rules form's
/// editor), cleared on close. `id` is `Some` exactly while the dialog
/// is open; after an Escape-dismiss during a flight it is `None` while
/// `flight` is retained for the completion. The two `TextEdit`s are the
/// bound fields themselves.
#[derive(Default)]
pub(super) struct EditState {
    pub(super) id: Option<String>,
    pub(super) name: TextEdit,
    pub(super) description: TextEdit,
    pub(super) name_error: bool,
    pub(super) save_failed: bool,
    flight: Option<EditTicket>,
}

impl EditState {
    pub(super) fn is_open(&self) -> bool {
        self.id.is_some()
    }
    pub(super) fn pending(&self) -> bool {
        self.flight.is_some()
    }
    fn trimmed_name(&self) -> &str {
        trim(&self.name.text)
    }
    fn description_len(&self) -> usize {
        utf16_len(&self.description.text)
    }
    fn over_limit(&self) -> bool {
        self.description_len() > DESCRIPTION_MAX
    }
}

/// `PATCH /api/pets/{id}` with `{name, description}` (`petsApi.updatePet`
/// in React). The name arrives trimmed, the description exactly as typed.
fn patch_request(id: &str, name: &str, description: &str) -> Option<FetchRequest> {
    let body = rune_json::to_string(&Value::Object(vec![
        ("name".into(), Value::String(name.into())),
        ("description".into(), Value::String(description.into())),
    ]))
    .ok()?;
    Some(FetchRequest { method: "PATCH".into(), url: format!("{LIST_URL}/{}", encode_segment(id)), body: Some(body) })
}

impl PetsState {
    /// Opens the dialog for one row, prefilled from the listed record
    /// (React `setEditing({pet, trigger})`). Refuses unknown rows, during
    /// a delete flight and during a save flight; reopening a non-pending
    /// dialog discards the previous draft.
    fn open_edit(&mut self, id: &str) -> bool {
        if self.flight.is_some() || self.edit.pending() {
            return false;
        }
        let Some(row) = self.row(id).cloned() else { return false };
        self.edit = EditState {
            id: Some(row.id.clone()),
            name: TextEdit::new(&row.name),
            description: TextEdit::new(row.description.as_deref().unwrap_or_default()),
            ..EditState::default()
        };
        true
    }
    /// Cancel-button close without writing (the draft only lives in
    /// the dialog). Never during its own flight, like React's
    /// pending-disabled Cancel; Escape/X use `dismiss_edit` instead.
    fn close_edit(&mut self) -> bool {
        if self.edit.pending() || self.edit.id.is_none() {
            return false;
        }
        self.edit = EditState::default();
        true
    }
    /// Escape/X dismissal: closes the dialog UI without writing, even
    /// during a save flight — the begun ticket is retained (only the
    /// draft goes), so its completion still applies the authoritative
    /// re-read, like React's unmounted dialog whose `update` resolves.
    /// A second dismissal with no dialog open is a no-op and never
    /// drops the retained ticket.
    fn dismiss_edit(&mut self) -> bool {
        if self.edit.id.is_none() {
            return false;
        }
        let flight = self.edit.flight.take();
        self.edit = EditState::default();
        self.edit.flight = flight;
        true
    }
    /// Begins the single save flight; the caller's `PATCH` runs from the
    /// returned ticket. An empty trimmed name records the localized
    /// name error and begins nothing (React `submit`); an over-limit
    /// description likewise (its Save button is disabled anyway). The
    /// list is untouched here — no optimistic write.
    fn begin_edit_save(&mut self) -> Option<EditTicket> {
        if self.edit.id.is_none() || self.edit.pending() {
            return None;
        }
        if self.edit.trimmed_name().is_empty() {
            self.edit.name_error = true;
            return None;
        }
        if self.edit.over_limit() {
            return None;
        }
        self.edit.name_error = false;
        self.edit.save_failed = false;
        let id = self.edit.id.clone()?;
        self.edit_seq = self.edit_seq.wrapping_add(1);
        let request = patch_request(&id, self.edit.trimmed_name(), &self.edit.description.text)?;
        let ticket = EditTicket { visit: self.visit, seq: self.edit_seq, id, request };
        self.edit.flight = Some(ticket.clone());
        Some(ticket)
    }
    /// Save completion, for a dialog open at completion and for one
    /// Escape-dismissed during the flight alike (the retained ticket
    /// matches either way). Failure with the dialog open keeps dialog,
    /// draft and list, records the localized note and settles
    /// displaced-only focus to Save (the submitter, from the form
    /// park); failure after dismissal surfaces nothing. Success closes
    /// (or stays closed) and applies the re-read list — no optimistic
    /// write ever happened — with a failed re-read landing on the
    /// load-error state, like delete. Focus on success: the explicit
    /// return to the row's Edit trigger for the submitter path, and
    /// only displaced-only settling (to Retry on load error, else to
    /// the trigger) after a dismissal, never into dialog elements.
    fn finish_edit_save(
        &mut self,
        visit: u64,
        seq: u64,
        id: &str,
        ok: bool,
        reload: Option<Vec<PetEntry>>,
        tx: &mut Tx,
        persist: impl FnOnce(&str) -> Result<(), String>,
    ) -> bool {
        let current = self.edit.flight.as_ref().is_some_and(|flight| flight.visit == visit && flight.seq == seq && flight.id == id);
        if !current {
            return false;
        }
        let dialog_open = self.edit.is_open();
        self.edit.flight = None;
        if !ok {
            if dialog_open {
                self.edit.save_failed = true;
                if matches!(tx.focused(), None | Some(FORM_KEY)) {
                    tx.focus(SAVE_KEY, false);
                }
            }
            return true;
        }
        self.edit = EditState::default();
        match reload {
            Some(rows) => {
                self.list = List::Ready(rows);
                self.revalidate(persist);
            }
            None => self.list = List::Error,
        }
        if matches!(self.list, List::Error) {
            // Closing the modal displaces every in-dialog focus target.
            if dialog_open {
                tx.focus(RETRY, false);
            } else {
                settle(tx, RETRY);
            }
        } else if dialog_open {
            tx.focus(edit_key(id), false);
        } else {
            settle(tx, &edit_key(id));
        }
        true
    }
}

/// Opens the dialog from a row's Edit button. The name field's autofocus
/// (set in `layer`) is what places focus there when the modal opens.
pub(super) fn open(state: &mut AppState, _tx: &mut Tx, id: &str) {
    if state.route == ROUTE {
        state.settings.pets.open_edit(id);
    }
}

/// Cancels, discarding the draft, and restores focus to the row's Edit
/// trigger (React's `returnFocus`).
fn cancel(state: &mut AppState, tx: &mut Tx) {
    if state.route != ROUTE {
        return;
    }
    let Some(id) = state.settings.pets.edit.id.clone() else { return };
    if state.settings.pets.close_edit() {
        tx.focus(edit_key(&id), false);
    }
}

/// Dialog `on_close` dismissal (Escape / facade close button): closes
/// the UI without writing, retaining any save flight for its
/// completion. The facade lacks a transaction-aware close callback.
fn dismiss(state: &mut AppState, tx: &mut Tx) {
    if state.route != ROUTE {
        return;
    }
    let Some(id) = state.settings.pets.edit.id.clone() else { return };
    if state.settings.pets.dismiss_edit() {
        tx.focus(edit_key(&id), false);
    }
}

pub(super) fn save(state: &mut AppState, tx: &mut Tx) {
    if state.route != ROUTE {
        return;
    }
    let Some(ticket) = state.settings.pets.begin_edit_save() else {
        if state.settings.pets.edit.name_error {
            tx.focus(NAME_KEY, false);
        }
        return;
    };
    let EditTicket { visit, seq, id, request } = ticket;
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        // The modal trap rejects the page status while Save is disabled.
        tx.focus(FORM_KEY, false);
        wasm_bindgen_futures::spawn_local(async move {
            let ok = crate::bridge::fetch(&request).await.map_or(false, |response| (200..300).contains(&response.status));
            // Re-read after a successful PATCH: the list the server holds
            // is authoritative, never a locally edited one. A failed
            // re-read applies as the load-error state.
            let reload = if ok { fetch_pets().await } else { None };
            handle.update_if(move |state, tx| {
                state.route == ROUTE
                    && state.settings.pets.finish_edit_save(visit, seq, &id, ok, reload, tx, |value| crate::bridge::storage_set(ACTIVE_KEY, value))
            });
        });
        return;
    }
    // Native/headless has no browser; synthetic saves fail
    // synchronously (the delete precedent), keeping the dialog open.
    #[cfg(not(target_arch = "wasm32"))]
    let _ = &request;
    tx.focus(SAVE_KEY, false);
    state.settings.pets.finish_edit_save(visit, seq, &id, false, None, tx, |value| crate::bridge::storage_set(ACTIVE_KEY, value));
}

/// The dialog layer, built only while a draft is open. The name field is
/// Kit-direct (the rules-form precedent: the shared facade has no budget
/// or autofocus slot) so the modal autofocuses it and user input stops
/// at the 80-unit budget; the description uses the facade textarea with
/// the counter and over-limit styling React renders around it.
pub(super) fn layer(state: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let edit = &state.settings.pets.edit;
    if !edit.is_open() {
        return;
    }
    let pending = edit.pending();
    let over = edit.over_limit();
    let name_label = t("pets.edit.name");
    let control = KitTextInput::new(&edit.name)
        .label(name_label.to_owned())
        .description(String::new())
        .width(None)
        .height(44.)
        .invalid(edit.name_error)
        .input_budget(rune::InputBudget::utf16_user(NAME_MAX))
        .autofocus()
        .on_edit(|state: &mut AppState| &mut state.settings.pets.edit.name)
        .on_change(|state: &mut AppState, _: &mut Tx| state.settings.pets.edit.name_error = false)
        .on_submit(|state: &mut AppState, tx: &mut Tx| save(state, tx))
        .build(kit)
        .key(NAME_KEY)
        .test_id(NAME_KEY)
        .min_h(44.);
    let mut name_field = KitField::new().label(name_label).control(control);
    if edit.name_error {
        name_field = name_field.error(t("pets.edit.nameRequired"));
    }
    let mut content = col()
        .key(FORM_KEY)
        .test_id(FORM_KEY)
        .focusable(pending)
        .tab_index(-1)
        .w_full()
        .gap(12.)
        .child(name_field.build(kit).key(NAME_FIELD_KEY))
        .child(
            textarea(
                tokens,
                kit,
                &edit.description,
                t("pets.edit.description"),
                None,
                over.then(|| t("pets.edit.overLimit").to_owned()),
                4,
                DESCRIPTION_KEY,
                false,
                |state: &mut AppState| &mut state.settings.pets.edit.description,
                |_: &mut AppState, _: &mut Tx| {},
            )
            .test_id(DESCRIPTION_KEY),
        )
        .child(
            text(i18n::format(i18n::key("pets.edit.counter"), &[("count", i18n::Arg::Int(edit.description_len() as i64))]))
                .key(COUNTER_KEY)
                .test_id(COUNTER_KEY)
                .wrap_anywhere()
                .font(SMALL)
                .color(if over { tokens.danger() } else { tokens.text_muted() }),
        );
    if edit.save_failed {
        content = content.child(
            text(t("pets.edit.failed"))
                .key("pet-edit-error")
                .test_id("pet-edit-error")
                .role("alert")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.danger()),
        );
    }
    let save_label = if pending { t("pets.edit.saving") } else { t("pets.edit.save") };
    content = content.child(
        row()
            .key("pet-edit-actions")
            .w_full()
            .gap(8.)
            .justify_end()
            .child(
                button(tokens, kit, ButtonVariant::Ghost, rune_kit::ControlSize::Small, t("pets.edit.cancel"), CANCEL_KEY, pending, false, cancel)
                    .test_id(CANCEL_KEY),
            )
            .child(
                button(tokens, kit, ButtonVariant::Primary, rune_kit::ControlSize::Small, save_label, SAVE_KEY, over, pending, save)
                    .test_id(SAVE_KEY),
            ),
    );
    rune_kit::Dialog::new(DIALOG_KEY, t("pets.edit.title"))
        .open(true)
        .fit()
        .close_label(t("pets.edit.cancel"))
        .on_close_tx(dismiss)
        .child(content)
        .build(&kit.with_touch_controls(true), layer);
}

#[cfg(test)]
#[path = "../pets_screen_edit_tests.rs"]
mod tests;
