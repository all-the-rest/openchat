//! Wasm dispatch: every job is one bridge fetch (the created-phase test
//! chains its steps through state-machine completions, like React's
//! awaited sequence). Completions are dropped whole when the visit
//! epoch moved, the route left Apps, or the job's ticket was superseded.
use super::*;
use email::EmailDone;
use google::{DisconnectDone, GOOGLE_HEADING, GooglePhase};
use servers::{CreateDone, CreatedTestNext, RemoveDone};
use tools::{PanelDone, PanelReadKind};

#[cfg(target_arch = "wasm32")]
pub(super) fn origin() -> String {
    rune::web::current_url()
        .map(|url| origin_from(&url))
        .unwrap_or_default()
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn origin() -> String {
    String::new()
}
/// `scheme://host[:port]` of a URL (the JS `location.origin` spelling the
/// setup guide interpolates).
pub(super) fn origin_from(url: &str) -> String {
    let Some(scheme_end) = url.find("://") else {
        return String::new();
    };
    let rest = &url[scheme_end + 3..];
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    url[..scheme_end + 3 + end].to_owned()
}

#[cfg(target_arch = "wasm32")]
pub(super) fn send(s: &AppState, job: Job) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let visit = s.apps.visit;
    wasm_bindgen_futures::spawn_local(async move {
        let result = crate::bridge::fetch(&job.request()).await;
        handle.update_if(move |s, tx| complete(s, tx, visit, job, result));
    });
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, _: Job) {}

fn failure(result: &Result<crate::bridge::FetchResponse, String>) -> Failure {
    match result {
        Ok(response) => failure_from(response.status, &response.body, response.retry_after),
        Err(_) => Failure::network(),
    }
}

fn panel_done(s: &mut AppState, tx: &mut Tx, server: &str, done: PanelDone) -> bool {
    match done {
        PanelDone::Stale => false,
        PanelDone::Applied => {
            s.apps.settle_panel(server, tx);
            tx.invalidate_memos_by_prefix("");
            true
        }
        PanelDone::SyncJob(job) => {
            send(s, job);
            true
        }
        PanelDone::LearnedUnsupported => {
            s.apps.learn_tools_unsupported(server, tx);
            true
        }
    }
}

fn email_refresh(s: &mut AppState) {
    let job = s.apps.begin_email_load(false);
    send(s, job);
    if let Some(job) = s.apps.reload() {
        send(s, job);
    }
}

pub(super) fn complete(
    s: &mut AppState,
    tx: &mut Tx,
    visit: u64,
    job: Job,
    result: Result<crate::bridge::FetchResponse, String>,
) -> bool {
    if s.apps.visit != visit || s.route != Route::Apps {
        return false;
    }
    let ok_body = |result: &Result<crate::bridge::FetchResponse, String>| {
        result
            .as_ref()
            .ok()
            .filter(|response| (200..300).contains(&response.status))
            .map(|response| (response.status, response.body.clone()))
    };
    match job {
        Job::Load(seq) => {
            let apps = &mut s.apps;
            let (silent, feedback) = (apps.load_silent, apps.load_feedback);
            let data = ok_body(&result).and_then(|(status, body)| apps_from(status, &body));
            let Some((after, ok)) = apps.finish_load(seq, silent, feedback, data, tx) else {
                return false;
            };
            if ok {
                if s.apps.data.as_ref().is_some_and(|data| !data.available) {
                    s.apps.reset_all_panels(tx);
                } else {
                    s.apps.reset_stale_panels(tx);
                    if !s.apps.email_started {
                        s.apps.email_started = true;
                        let job = s.apps.begin_email_load(true);
                        send(s, job);
                    }
                }
            } else if !silent {
                s.apps.reset_all_panels(tx);
            }
            match after {
                Some(LoadAfter::RowSettle) => {
                    s.apps.settle_busy();
                    s.apps.settle_row(tx);
                }
                Some(LoadAfter::CreatedRefresh) => {
                    if let Some(next) = s.apps.after_created_refresh(ok) {
                        send(s, next);
                    }
                }
                None => {}
            }
            tx.invalidate_memos_by_prefix("");
            true
        }
        Job::GoogleStatus {
            seq,
            recheck,
            op,
            reset,
        } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| google_from(status, &body))
                .ok_or_else(|| failure(&result));
            // A malformed 2xx body is a retryable error, never a guess.
            let outcome = match (&result, outcome) {
                (Ok(response), Err(_)) if (200..300).contains(&response.status) => Err(Failure {
                    status: response.status,
                    code: None,
                    retry_after: response.retry_after,
                }),
                (_, outcome) => outcome,
            };
            if !s
                .apps
                .google
                .finish_status(seq, recheck, op, reset, outcome)
            {
                return false;
            }
            tx.invalidate_memos_by_prefix("");
            if let Some(target) = s.apps.google.take_settle() {
                // The completion lands while focus still names the
                // disappearing control (Recheck/Connect/Retry): that
                // counts as displaced. A third element is never stolen.
                settle(
                    tx,
                    &[
                        google::RECHECK,
                        "apps-google-connect",
                        "apps-google-reconnect",
                        google::GOOGLE_RETRY,
                        "apps-google-disconnect",
                    ],
                    &target,
                );
            }
            true
        }
        Job::GoogleLogin(seq) => {
            match &result {
                Ok(response) if (200..300).contains(&response.status) => {
                    let url = rune::rune_json::parse_owned(&response.body)
                        .ok()
                        .as_ref()
                        .and_then(|value| value.get("url"))
                        .and_then(rune::rune_json::Value::as_str)
                        .map(str::to_owned);
                    match url {
                        // The page unloads now; busy stays set so no
                        // second click can race the redirect.
                        Some(url) => {
                            let _ = tx.open_url_same_tab(&url);
                            true
                        }
                        None => s.apps.google.finish_login(
                            seq,
                            Failure {
                                status: response.status,
                                code: None,
                                retry_after: response.retry_after,
                            },
                        ),
                    }
                }
                _ => {
                    let done = s.apps.google.finish_login(seq, failure(&result));
                    if done && s.apps.google.phase == GooglePhase::Gone {
                        settle_gone(s, tx);
                    }
                    done
                }
            }
        }
        Job::GoogleDisconnect(seq) => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.google.finish_disconnect(seq, outcome) {
                None => false,
                Some(DisconnectDone::Disconnected) => {
                    settle(tx, &["apps-google-disconnect"], GOOGLE_HEADING);
                    if let Some(job) = s.apps.google.begin_status(false) {
                        send(s, job);
                    }
                    if let Some(job) = s.apps.reload() {
                        send(s, job);
                    }
                    true
                }
                Some(DisconnectDone::Gone) => {
                    settle_gone(s, tx);
                    true
                }
                Some(DisconnectDone::Failed) => {
                    settle(
                        tx,
                        &["apps-google-disconnect"],
                        "apps-google-disconnect-cancel",
                    );
                    true
                }
            }
        }
        Job::ServerAction { seq, .. } => {
            let outcome = match ok_body(&result) {
                Some((status, body)) => Ok(probe_from(status, &body).unwrap_or_default()),
                None => Err(failure(&result)),
            };
            match s.apps.finish_action(seq, outcome) {
                servers::ActionDone::Stale => false,
                servers::ActionDone::Failed => {
                    s.apps.settle_row(tx);
                    true
                }
                servers::ActionDone::Reload(job) => {
                    if let Some(job) = job {
                        send(s, job);
                    }
                    true
                }
            }
        }
        Job::DeleteServer { seq, .. } => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.finish_remove(seq, outcome) {
                RemoveDone::Stale => false,
                RemoveDone::Removed => {
                    settle(tx, &["apps-remove"], HEADING);
                    if let Some(job) = s.apps.reload_with(s.apps.remove.feedback) {
                        send(s, job);
                    }
                    true
                }
                RemoveDone::Closed => {
                    settle(tx, &["apps-remove"], HEADING);
                    true
                }
                RemoveDone::Failed => {
                    settle(tx, &["apps-remove"], "apps-remove-cancel");
                    true
                }
            }
        }
        Job::CreateServer { seq, .. } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| created_from(status, &body))
                .ok_or_else(|| failure(&result));
            let outcome = match (&result, &outcome) {
                (Ok(response), Err(_)) if (200..300).contains(&response.status) => Err(Failure {
                    status: response.status,
                    code: None,
                    retry_after: response.retry_after,
                }),
                _ => outcome,
            };
            match s.apps.finish_create(seq, outcome) {
                CreateDone::Stale => false,
                CreateDone::Created(name) => {
                    settle(tx, &["apps-add"], "apps-add-created-heading");
                    if let Some(job) = s.apps.reload() {
                        send(s, job);
                    }
                    let _ = name;
                    if let Some(job) = s.apps.begin_tools(Vec::new()) {
                        send(s, job);
                    }
                    true
                }
                CreateDone::Failed => {
                    settle(tx, &["apps-add-dialog"], "apps-add-submit");
                    true
                }
            }
        }
        Job::CreatedTest { seq, .. } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| probe_from(status, &body))
                .ok_or_else(|| failure(&result));
            match s.apps.finish_created_test(seq, outcome) {
                CreatedTestNext::Stale => false,
                CreatedTestNext::Done => true,
                CreatedTestNext::Refresh => {
                    s.apps.after_load = Some(LoadAfter::CreatedRefresh);
                    if let Some(job) = s.apps.reload() {
                        send(s, job);
                    }
                    true
                }
                CreatedTestNext::Connect(name) => {
                    send(s, Job::CreatedConnect { seq, name });
                    true
                }
            }
        }
        Job::CreatedConnect { seq, .. } => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.finish_created_connect(seq, outcome) {
                CreatedTestNext::Stale => false,
                CreatedTestNext::Refresh => {
                    s.apps.after_load = Some(LoadAfter::CreatedRefresh);
                    if let Some(job) = s.apps.reload() {
                        send(s, job);
                    }
                    true
                }
                _ => true,
            }
        }
        Job::CreatedTools {
            seq,
            dialog_gen,
            name,
            fallback,
        } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| tools_from(status, &body))
                .ok_or_else(|| failure(&result));
            let applied = s.apps.finish_tools(seq, dialog_gen, &name, fallback, outcome);
            if applied {
                // Refresh both the initial preview and the post-test announcement.
                tx.invalidate_memos_by_prefix("");
            }
            applied
        }
        Job::PanelRead {
            seq,
            epoch,
            server,
            kind,
        } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| tools_detail_from(status, &body))
                .ok_or_else(|| failure(&result));
            let done = match kind {
                PanelReadKind::Load => s.apps.finish_panel_load(&server, epoch, seq, outcome),
                PanelReadKind::Sync => {
                    let failure_detail = outcome
                        .as_ref()
                        .err()
                        .cloned()
                        .unwrap_or_else(Failure::network);
                    s.apps
                        .finish_sync(&server, epoch, seq, outcome, &failure_detail)
                }
            };
            panel_done(s, tx, &server, done)
        }
        Job::PanelPatch {
            seq,
            epoch,
            server,
            tool,
            ..
        } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| tool_policy_row_from(status, &body))
                .ok_or_else(|| failure(&result));
            let done = s.apps.finish_patch(&server, epoch, seq, &tool, outcome);
            panel_done(s, tx, &server, done)
        }
        Job::PanelRefresh { seq, epoch, server } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| tools_detail_from(status, &body))
                .ok_or_else(|| failure(&result));
            let done = s.apps.finish_refresh(&server, epoch, seq, outcome);
            panel_done(s, tx, &server, done)
        }
        Job::PanelApprove {
            seq, epoch, server, ..
        } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| tools_detail_from(status, &body))
                .ok_or_else(|| failure(&result));
            let done = s.apps.finish_approve(&server, epoch, seq, outcome);
            panel_done(s, tx, &server, done)
        }
        Job::PanelRun {
            seq,
            epoch,
            server,
            tool,
            ..
        } => {
            let outcome = match ok_body(&result) {
                Some((status, body)) => rune_json::parse_owned(&body)
                    .ok()
                    .and_then(|value| value.get("result").cloned())
                    .ok_or_else(|| Failure {
                        status,
                        code: None,
                        retry_after: match &result {
                            Ok(response) => response.retry_after,
                            Err(_) => None,
                        },
                    }),
                None => Err(failure(&result)),
            };
            let done = s.apps.finish_run(&server, epoch, seq, &tool, outcome);
            panel_done(s, tx, &server, done)
        }
        Job::EmailLoad(seq) => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| email_settings_from(status, &body))
                .ok_or_else(|| failure(&result));
            match s.apps.finish_email_load(seq, outcome) {
                None => false,
                Some(gone) => {
                    if gone {
                        // Focus still inside the disappearing card counts
                        // as displaced; a third element is never stolen.
                        settle(tx, &["apps-email", "email-"], HEADING);
                    }
                    true
                }
            }
        }
        Job::EmailSave { seq, .. } => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.finish_email_save(seq, outcome) {
                EmailDone::Stale => false,
                EmailDone::Applied => true,
                EmailDone::Refresh => {
                    email_refresh(s);
                    true
                }
            }
        }
        Job::EmailDelete { seq, .. } => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.finish_email_delete(seq, outcome) {
                EmailDone::Stale => false,
                EmailDone::Applied => true,
                EmailDone::Refresh => {
                    email_refresh(s);
                    true
                }
            }
        }
        Job::EmailPolicy { seq, .. } => {
            let outcome = if result
                .as_ref()
                .map(|response| (200..300).contains(&response.status))
                .unwrap_or(false)
            {
                Ok(())
            } else {
                Err(failure(&result))
            };
            match s.apps.finish_email_policy(seq, outcome) {
                EmailDone::Stale => false,
                EmailDone::Applied => true,
                EmailDone::Refresh => {
                    email_refresh(s);
                    true
                }
            }
        }
        Job::EmailTest { seq, id } => {
            let outcome = ok_body(&result)
                .and_then(|(status, body)| email_test_from(status, &body))
                .ok_or_else(|| failure(&result));
            s.apps.finish_email_test(seq, &id, outcome)
        }
    }
}

fn settle_gone(s: &mut AppState, tx: &mut Tx) {
    if let Some(target) = s.apps.google.take_settle() {
        settle(
            tx,
            &[
                google::RECHECK,
                "apps-google-connect",
                "apps-google-reconnect",
                google::GOOGLE_RETRY,
                "apps-google-disconnect",
            ],
            &target,
        );
    }
}
