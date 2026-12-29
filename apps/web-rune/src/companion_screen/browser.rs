//! Fetch dispatch and ticketed completions for the Companion screen.
//! Every completion checks its complete visit+sequence ticket (and
//! companion identity where the action is companion-bound) before
//! touching state, so an answer that lands after a companion/identity
//! switch is dropped.
use super::*;
#[cfg(target_arch = "wasm32")]
pub(super) fn send(s: &AppState, job: FetchJob) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let response = crate::bridge::fetch(&job.request())
            .await
            .ok()
            .map(|r| (r.status, r.body));
        handle.update_if(move |s, tx| complete(s, tx, job, response));
    });
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, job: FetchJob) {
    // No bridge off-wasm: the request is built (and read) exactly as on
    // wasm, but never dispatched; tests drive `complete` directly.
    let _ = job.request();
}

fn parsed(response: Option<&(u16, String)>) -> Option<(u16, &str)> {
    response.map(|(status, body)| (*status, body.as_str()))
}
fn code_of(response: Option<&(u16, String)>) -> Option<String> {
    response.and_then(|(_, body)| error_code(body))
}
fn ok2xx(response: &Option<(u16, String)>) -> bool {
    response
        .as_ref()
        .is_some_and(|(status, _)| (200..300).contains(status))
}

pub(super) fn complete(
    s: &mut AppState,
    tx: &mut Tx,
    job: FetchJob,
    response: Option<(u16, String)>,
) -> bool {
    match job {
        FetchJob::Pets(ticket) => {
            if s.companion.pets_ticket != Some(ticket) {
                return false;
            }
            s.companion.pets_ticket = None;
            s.companion.pets = match parsed(response.as_ref())
                .and_then(|(status, body)| crate::pets_screen::pets_from(status, body))
            {
                Some(rows) => PetsList::Ready(rows),
                None => PetsList::Error,
            };
            true
        }
        FetchJob::Info(ticket) => {
            if s.companion.info_ticket != Some(ticket) {
                return false;
            }
            s.companion.info_ticket = None;
            if let Some(available) = parsed(response.as_ref())
                .and_then(|(status, body)| apps_available_from(status, body))
            {
                s.companion.apps_available = Some(available);
            }
            true
        }
        FetchJob::Agents(ticket) => {
            if s.companion.agents_ticket != Some(ticket) {
                return false;
            }
            s.companion.agents_ticket = None;
            s.companion.agents = match parsed(response.as_ref())
                .and_then(|(status, body)| crate::agents_screen::agents_from(status, body))
            {
                Some(rows) => AgentsList::Ready(rows),
                None => AgentsList::Error,
            };
            true
        }
        FetchJob::Activity(ticket) => {
            let current = s.companion.activity_ticket.as_ref();
            if current.is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq) {
                return false;
            }
            s.companion.activity_ticket = None;
            let rows = parsed(response.as_ref()).and_then(|(status, body)| jobs_from(status, body));
            let activity = &mut s.companion.activity;
            match rows {
                Some(jobs) => {
                    activity.jobs = jobs;
                    activity.status = ActivityStatus::Ready;
                    activity.stale = false;
                    activity.ready_ever = true;
                }
                None => {
                    if ticket.silent && activity.ready_ever {
                        activity.stale = true;
                    } else {
                        activity.status = ActivityStatus::Error;
                        activity.stale = false;
                        activity.ready_ever = false;
                    }
                }
            }
            activity::refresh_counts(s);
            true
        }
        FetchJob::Create { ticket, .. } => {
            if s.companion
                .create_ticket
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            s.companion.create_ticket = None;
            let created =
                parsed(response.as_ref()).and_then(|(status, body)| record_from(status, body));
            match created {
                Some(record) => {
                    s.history.insert_companion_record(record);
                    crate::history::reload(s);
                    let target = s.companion.create_return.take();
                    s.companion.create_open = false;
                    s.companion.create_name = TextEdit::default();
                    s.companion.create_name_error = None;
                    s.companion.create_error = None;
                    restore(tx, &target, &["companion-create-name"]);
                    true
                }
                None => {
                    s.companion.create_error = Some(
                        if code_of(response.as_ref()).as_deref() == Some("companion_limit") {
                            "companion.create.limitReached"
                        } else {
                            "companion.create.failed"
                        },
                    );
                    true
                }
            }
        }
        FetchJob::Onboard { ticket, .. } => {
            if s.companion
                .onboarding_ticket
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            s.companion.onboarding_ticket = None;
            let created =
                parsed(response.as_ref()).and_then(|(status, body)| record_from(status, body));
            match created {
                Some(record) => {
                    let id = record.id.clone();
                    s.history.insert_companion_record(record);
                    crate::history::reload(s);
                    s.companion.onboarding_open = false;
                    s.companion.onboarding_error = false;
                    crate::history::navigate(s, tx, Route::Companion(id));
                    true
                }
                None => {
                    s.companion.onboarding_error = true;
                    true
                }
            }
        }
        FetchJob::PetSave { ticket, .. } => {
            if s.companion
                .pet_ticket
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            // Identity-bound: the companion must still be the same record
            // (same long-lived session) the save started from.
            let bound = s
                .history
                .companion(&ticket.companion)
                .is_some_and(|r| r.session_id == ticket.version);
            if !bound {
                return false;
            }
            s.companion.pet_ticket = None;
            let updated =
                parsed(response.as_ref()).and_then(|(status, body)| record_from(status, body));
            match updated {
                Some(record) => {
                    s.history.apply_companion_record(record);
                    let target = s.companion.pet_return.take();
                    s.companion.pet_for = None;
                    s.companion.pet_save_failed = false;
                    restore(tx, &target, &["pet-selection-nickname"]);
                    true
                }
                None => {
                    s.companion.pet_save_failed = true;
                    true
                }
            }
        }
        FetchJob::Profile { ticket, .. } => {
            if s.companion
                .profile_ticket
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            let bound = s
                .history
                .companion(&ticket.companion)
                .is_some_and(|r| r.session_id == ticket.version);
            if !bound {
                return false;
            }
            s.companion.profile_ticket = None;
            match ticket.action {
                ProfileAction::Pause | ProfileAction::Resume => {
                    if ok2xx(&response) {
                        crate::history::reload(s);
                    } else {
                        s.companion.profile_error = Some("companion.profile.actionFailed");
                    }
                }
                ProfileAction::Freeze | ProfileAction::Unfreeze => {
                    match parsed(response.as_ref())
                        .and_then(|(status, body)| record_from(status, body))
                    {
                        Some(record) => {
                            s.history.apply_companion_record(record);
                            crate::history::reload(s);
                        }
                        None => {
                            s.companion.profile_error = Some("companion.profile.actionFailed");
                        }
                    }
                }
                ProfileAction::Delete => {
                    if ok2xx(&response) {
                        let id = ticket.companion.clone();
                        s.history.records.retain(|r| r.id != id);
                        profile::close_panel(s, tx, false);
                        crate::history::reload(s);
                        if matches!(&s.route, Route::Companion(current) if current == &id) {
                            let _ = tx.replace_url("/");
                            s.apply_url("/");
                            crate::chat_screen::spawn_load(s);
                            tx.focus("app-title", false);
                        }
                    } else {
                        s.companion.profile_error = Some("companion.delete.failed");
                    }
                }
            }
            true
        }
        FetchJob::HeaderPause { ticket, .. } => {
            if s.companion
                .header_pause
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            s.companion.header_pause = None;
            // A menu closed (or reopened) while the request ran keeps its
            // cleared error/focus; the pause itself still applies.
            let menu_current = s.companion.menu_seq == ticket.menu_seq;
            if ok2xx(&response) {
                crate::history::reload(s);
                if menu_current {
                    s.companion.header_pause_failed = false;
                    s.companion.menu_seq += 1;
                    s.companion.panel = Panel::None;
                    if parked(
                        tx,
                        &[
                            "companion-more-browser",
                            "companion-more-profile",
                            "companion-more-pause",
                        ],
                    ) {
                        tx.focus("companion-header-more", false);
                    }
                }
            } else if menu_current {
                s.companion.header_pause_failed = true;
            }
            true
        }
        FetchJob::Steer { ticket, .. } => {
            if s.companion
                .steer_ticket
                .as_ref()
                .is_none_or(|t| t.visit != ticket.visit || t.seq != ticket.seq)
            {
                return false;
            }
            s.companion.steer_ticket = None;
            activity::finish_steer(s, tx, &ticket, ok2xx(&response));
            true
        }
    }
}
