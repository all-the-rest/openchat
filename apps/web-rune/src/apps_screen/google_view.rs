//! The Google connect card rendering (`GoogleConnectCard.tsx`): the
//! settled card with its per-state bodies and the not-configured setup
//! guide. Hidden until the first status settles and when gone.
use super::*;
use google::{Card, GOOGLE_HEADING, GOOGLE_RETRY, RECHECK, Recheck};
use rune::{El, LiveRegion, Tx, col};
use view::{aria_button, banner, button, heading, line};

pub(super) fn google_card(s: &AppState, tokens: &Tokens) -> El {
    let card = &s.apps.google;
    let mut out = col().key("apps-google-section").w_full().gap(8.);
    let status_text = if card.busy == Some(google::GoogleBusy::Recheck)
        && card.phase != google::GooglePhase::Retrying
    {
        t("apps.google.loading").to_owned()
    } else {
        card.outcome
            .map_or_else(String::new, |outcome| t(outcome.key()).to_owned())
    };
    out = out.child(
        line(tokens, status_text)
            .key("apps-google-recheck-status")
            .test_id("apps-google-recheck-status")
            .role("status")
            .live_region(LiveRegion::Polite),
    );
    if !card.settled || card.phase == google::GooglePhase::Gone {
        return out;
    }
    let mut section = col()
        .key("apps-google-card")
        .test_id("apps-google-card")
        .role("region")
        .labelled_by(GOOGLE_HEADING)
        .busy(
            card.busy == Some(google::GoogleBusy::Connect)
                || card.busy == Some(google::GoogleBusy::Recheck),
        )
        .w_full()
        .gap(8.)
        .px(12.)
        .py(12.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface());
    let title = t("apps.google.title");
    let description = t("apps.google.description");
    let seat = crate::islands::google_connect_header_copy::host_seat(title, description)
        .unwrap_or_default() as f32;
    section = section.child(
        col()
            .key("apps-google-header")
            .gap(8.)
            .min_h(seat)
            .child(heading(tokens, GOOGLE_HEADING, title, 2))
            .child(line(tokens, description)),
    );
    match card.phase {
        google::GooglePhase::Retrying => {
            section = section.child(
                line(tokens, t("apps.google.loading"))
                    .key("apps-google-retrying")
                    .role("status")
                    .live_region(LiveRegion::Polite),
            );
        }
        google::GooglePhase::Error => {
            if card.outcome != Some(Recheck::Error) {
                section = section.child(banner(
                    tokens,
                    "apps-google-load-error",
                    t("apps.google.loadFailed"),
                    None::<fn(&mut AppState, &mut Tx)>,
                ));
            }
            section = section
                .child(line(tokens, t("apps.google.loadFailedHint")))
                .child(button(
                    tokens,
                    GOOGLE_RETRY,
                    GOOGLE_RETRY,
                    t("apps.retry"),
                    false,
                    |s, _| {
                        if let Some(job) = s.apps.google.begin_retry() {
                            #[cfg(target_arch = "wasm32")]
                            browser::send(s, job);
                            #[cfg(not(target_arch = "wasm32"))]
                            let _ = job;
                        }
                    },
                ));
        }
        google::GooglePhase::Ready => {
            if let Some(problem) = &card.problem
                && !card.confirm_open
            {
                let message = problem.render();
                section = section.child(banner(
                    tokens,
                    "apps-google-problem",
                    &message,
                    Some(|s: &mut AppState, _: &mut Tx| s.apps.google.problem = None),
                ));
            }
            if card.just_disconnected {
                section = section.child(
                    line(tokens, t("apps.google.noticeDisconnected"))
                        .key("apps-google-notice")
                        .test_id("apps-google-notice")
                        .role("status")
                        .live_region(LiveRegion::Polite),
                );
            }
            if let Some(status) = &card.status {
                section = section.child(google_body(s, card, status, tokens));
            }
        }
        google::GooglePhase::Loading | google::GooglePhase::Gone => {}
    }
    out.child(section)
}

fn connecting(tokens: &Tokens) -> El {
    line(tokens, t("apps.google.connecting"))
        .key("apps-google-connecting")
        .role("status")
        .live_region(LiveRegion::Polite)
}

fn recheck_button(tokens: &Tokens, busy: bool) -> El {
    aria_button(
        tokens,
        RECHECK,
        RECHECK,
        t("apps.google.recheck"),
        busy,
        |s, tx| {
            let focused = tx.focused() == Some(RECHECK);
            if let Some(job) = s.apps.google.begin_recheck(focused) {
                #[cfg(target_arch = "wasm32")]
                browser::send(s, job);
                #[cfg(not(target_arch = "wasm32"))]
                let _ = job;
            }
        },
    )
}

fn connect_button(tokens: &Tokens, card: &Card, test_id: &str, label_key: &str) -> El {
    let busy = card.busy.is_some();
    aria_button(
        tokens,
        test_id,
        test_id,
        if busy {
            t("apps.google.connecting")
        } else {
            t(label_key)
        },
        busy,
        |s, _| {
            if let Some(job) = s.apps.google.begin_connect() {
                #[cfg(target_arch = "wasm32")]
                browser::send(s, job);
                #[cfg(not(target_arch = "wasm32"))]
                let _ = job;
            }
        },
    )
}

fn google_body(s: &AppState, card: &Card, status: &GoogleStatus, tokens: &Tokens) -> El {
    let mut body = col().key("apps-google-body").w_full().gap(8.);
    let busy = card.busy.is_some();
    match status.state {
        GoogleState::NotConfigured => {
            if status.desktop_missing {
                body = body
                    .child(line(tokens, t("apps.google.desktopClientMissing")))
                    .child(line(tokens, t("apps.google.desktopClientMissingAction")))
                    .child(recheck_button(tokens, busy));
            } else {
                body = body
                    .child(setup_guide(tokens))
                    .child(recheck_button(tokens, busy));
            }
        }
        GoogleState::Disconnected => {
            body = body
                .child(line(tokens, t("apps.google.disconnectedBody")))
                .child(line(tokens, t("apps.google.leavePageNote")));
            if card.busy == Some(google::GoogleBusy::Connect) {
                body = body.child(connecting(tokens));
            }
            body = body.child(connect_button(
                tokens,
                card,
                "apps-google-connect",
                "apps.google.connect",
            ));
        }
        GoogleState::NeedsAuth => {
            body = body.child(line(tokens, t("apps.google.needsAuthBody")));
            if let Some(account) = &status.account {
                body = body.child(line(
                    tokens,
                    fmt("apps.google.account", &[("account", Arg::Text(account))]),
                ));
            }
            if status.desktop_import {
                body = body.child(line(tokens, t("apps.google.desktopImportRecovery")));
            } else {
                body = body.child(line(tokens, t("apps.google.leavePageNote")));
                if card.busy == Some(google::GoogleBusy::Connect) {
                    body = body.child(connecting(tokens));
                }
                body = body.child(connect_button(
                    tokens,
                    card,
                    "apps-google-reconnect",
                    "apps.google.reconnect",
                ));
            }
        }
        GoogleState::Connected => {
            body = body.child(line(tokens, t("apps.google.connectedBody")));
            if let Some(account) = &status.account {
                body = body.child(line(
                    tokens,
                    fmt("apps.google.account", &[("account", Arg::Text(account))]),
                ));
            }
            if !status.scopes.is_empty() {
                let mut scopes = col().key("apps-google-scopes").gap(2.).child(
                    line(tokens, t("apps.google.scopes"))
                        .role("heading")
                        .level(3)
                        .font(rune::TextStyle::new(12., 600.)),
                );
                for scope in &status.scopes {
                    let label =
                        scope_key(scope).map_or_else(|| scope.clone(), |key| t(key).to_owned());
                    scopes = scopes.child(line(tokens, label));
                }
                body = body.child(scopes);
            }
            body = body.child(button(
                tokens,
                "apps-google-disconnect",
                "apps-google-disconnect",
                t("apps.google.disconnect"),
                busy,
                |s, tx| {
                    s.apps
                        .google
                        .open_disconnect("apps-google-disconnect".into());
                    tx.focus("apps-google-disconnect-cancel", false);
                },
            ));
        }
    }
    let _ = s;
    body
}

fn setup_guide(tokens: &Tokens) -> El {
    let origin = browser::origin();
    let steps = [
        t("apps.google.setupStepProject").to_owned(),
        t("apps.google.setupStepConsent").to_owned(),
        fmt(
            "apps.google.setupStepClient",
            &[("origin", Arg::Text(&origin))],
        ),
        fmt(
            "apps.google.setupStepEnv",
            &[("origin", Arg::Text(&origin))],
        ),
    ];
    // Native text at the setup-guide island's fonts; no canvas seat is
    // needed when the copy is host-rendered (tasks precedent).
    let heading = line(tokens, t("apps.google.setupHeading"))
            .key("apps-google-setup-heading")
            .role("heading")
            .level(3)
            .font(crate::islands::google_setup_guide::HEADING_FONT)
            .color(tokens.text_primary());
    let mut list = col().key("apps-google-setup-steps").role("list").gap(2.);
    for (index, step) in steps.iter().enumerate() {
        // Rune mirrors list items as containers; keep the text in a child.
        let copy = line(tokens, format!("{}. {step}", index + 1))
            .font(crate::islands::google_setup_guide::STEP_FONT);
        list = list.child(col().role("listitem").child(copy));
    }
    col()
        .key("apps-google-setup-copy")
        .test_id("apps-google-setup-copy")
        .gap(8.)
        .child(
            line(tokens, t("apps.google.notConfiguredBody"))
                .font(crate::islands::google_setup_guide::BODY_FONT),
        )
        .child(col().gap(2.).child(heading).child(list))
}
