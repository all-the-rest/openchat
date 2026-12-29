//! Modal dialogs of the Apps screen in the shell layer (history
//! `mutation_view::dialogs` precedent): the add-server dialog with its
//! created phase, the remove-server confirmation, and the Google
//! disconnect confirmation. Kit owns the focus trap and Escape; busy
//! states refuse to close, and destructive confirms bind to the target
//! captured at open. Copy seats reuse the existing island copy modules.
use super::*;
use crate::components::{
    choice::checkbox, dialog::dialog, select::single_select, text_input::text_input,
};
use rune::{El, Tx, col, row};
use rune_kit::Dialog as KitDialog;
use servers::ToolsState;
use view::{banner, button, line};

pub(crate) fn dialogs(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    if s.route != Route::Apps {
        return;
    }
    if s.apps.google.confirm_open {
        google_disconnect(s, tokens, kit, layer);
    }
    if s.apps.remove.target.is_some() {
        remove(s, tokens, kit, layer);
    }
    if s.apps.add.open {
        add(s, tokens, kit, layer);
    }
}

fn close_add_settle(tx: &mut Tx, opener: Option<String>) {
    settle(tx, &["apps-add"], opener.as_deref().unwrap_or(HEADING));
}

fn add(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let add = &s.apps.add;
    let content = if let Some(created) = &add.created {
        created_phase(s, tokens, created)
    } else {
        form(s, tokens, kit)
    };
    dialog(
        tokens,
        kit,
        "apps-add-dialog",
        t("apps.add.title"),
        None,
        t("apps.add.cancel"),
        true,
        content,
        |s: &mut AppState| {
            let _ = s.apps.close_add();
        },
        layer,
    );
}

fn field(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    index: usize,
    key: &str,
    label: &str,
    hint: &str,
    secure: bool,
) -> El {
    let add = &s.apps.add;
    let error_text = add.errors[index].map(|text| t(text).to_owned());
    let stored: TextEdit = match index {
        0 => add.name.clone(),
        1 => add.description.clone(),
        2 => add.url.clone(),
        3 => add.header_name.clone(),
        _ => add.auth_value.clone(),
    };
    let value = if secure {
        TextEdit::new(stored.text.clone()).secure()
    } else {
        stored
    };
    text_input(
        tokens,
        kit,
        &value,
        key.to_owned(),
        label.to_owned(),
        "",
        Some(hint),
        error_text.as_deref(),
        add.creating,
        move |s: &mut AppState| match index {
            0 => &mut s.apps.add.name,
            1 => &mut s.apps.add.description,
            2 => &mut s.apps.add.url,
            3 => &mut s.apps.add.header_name,
            _ => &mut s.apps.add.auth_value,
        },
        move |s: &mut AppState, _: &mut Tx| s.apps.clear_error(index),
        None::<fn(&mut AppState, &mut Tx)>,
    )
    .test_id(key.to_owned())
    .w_full()
}

fn form(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit) -> El {
    let add = &s.apps.add;
    let required = |key: &str| format!("{} {}", t(key), t("apps.add.required"));
    let url_hint = format!(
        "{} {}",
        t("apps.add.urlHint"),
        t("apps.add.privateNetworkHint")
    );
    let mut body = col()
        .key("apps-add-body")
        .test_id("apps-add-dialog")
        .focusable(true)
        .tab_index(-1)
        .w_full()
        .gap(12.)
        .child(field(
            s,
            tokens,
            kit,
            0,
            "apps-add-name",
            &required("apps.add.name"),
            t("apps.add.nameHint"),
            false,
        ))
        .child(field(
            s,
            tokens,
            kit,
            1,
            "apps-add-description",
            t("apps.add.description"),
            "",
            false,
        ))
        .child(field(
            s,
            tokens,
            kit,
            2,
            "apps-add-url",
            &required("apps.add.url"),
            &url_hint,
            false,
        ));
    let options = [
        ("none".to_owned(), t("apps.add.authNone").to_owned()),
        ("bearer".to_owned(), t("apps.add.authBearer").to_owned()),
        ("header".to_owned(), t("apps.add.authHeader").to_owned()),
    ];
    body = body.child(
        single_select(
            tokens,
            kit,
            &add.auth_combo,
            &options,
            Some(add.auth_mode.word()),
            "apps-add-auth",
            t("apps.add.auth"),
            t("apps.add.auth"),
            t("apps.add.auth"),
            t("apps.add.auth"),
            t("apps.add.auth"),
            Some(t("apps.add.oauthNote")),
            None,
            add.creating,
            |s: &mut AppState| &mut s.apps.add.auth_combo,
            |s: &mut AppState, value, _| {
                s.apps.add.auth_mode = AuthMode::parse(value);
            },
        )
        .test_id("apps-add-auth")
        .key("apps-add-auth-field"),
    );
    if add.auth_mode == AuthMode::Header {
        body = body.child(field(
            s,
            tokens,
            kit,
            3,
            "apps-add-headerName",
            &required("apps.add.authHeaderName"),
            t("apps.add.authHeaderNameHint"),
            false,
        ));
    }
    if add.auth_mode != AuthMode::None {
        body = body.child(field(
            s,
            tokens,
            kit,
            4,
            "apps-add-authValue",
            &required("apps.add.authValue"),
            t("apps.add.authValueHint"),
            true,
        ));
    }
    body = body.child(
        checkbox(
            tokens,
            kit,
            "apps-add-ack",
            t("apps.add.riskAck"),
            None,
            add.ack,
            add.creating,
            |s: &mut AppState, value, _| s.apps.add.ack = value,
        )
        .test_id("apps-add-ack"),
    );
    if let Some(error) = &add.server_error {
        let message = error.render();
        body = body.child(banner(
            tokens,
            "apps-add-server-error",
            &message,
            None::<fn(&mut AppState, &mut Tx)>,
        ));
    }
    let submit_off = add.creating || !add.ack || !s.apps.cap(Capability::Create);
    body.child(
        row()
            .key("apps-add-actions")
            .w_full()
            .gap(8.)
            .justify_end()
            .child(button(
                tokens,
                "apps-add-cancel",
                "apps-add-cancel",
                t("apps.add.cancel"),
                add.creating,
                |s, tx| {
                    if let Some(opener) = s.apps.close_add() {
                        close_add_settle(tx, Some(opener));
                    }
                },
            ))
            .child(button(
                tokens,
                "apps-add-submit",
                "apps-add-submit",
                if add.creating {
                    t("apps.add.submitting")
                } else {
                    t("apps.add.submit")
                },
                submit_off,
                |s, tx| match s.apps.submit_add() {
                    Err(field) => {
                        tx.focus_in(format!("apps-add-{field}"), "input", false);
                    }
                    Ok(Some(job)) => {
                        tx.focus("apps-add-body", false);
                        #[cfg(target_arch = "wasm32")]
                        browser::send(s, job);
                        #[cfg(not(target_arch = "wasm32"))]
                        let _ = job;
                    }
                    Ok(None) => {}
                },
            )),
    )
}

fn created_phase(s: &AppState, tokens: &Tokens, created: &Created) -> El {
    let add = &s.apps.add;
    let body_text = t(if created.status == "disabled" {
        "apps.add.created"
    } else {
        "apps.add.createdActive"
    });
    let seat =
        crate::islands::add_server_created_copy::host_seat(body_text).unwrap_or_default() as f32;
    let mut body = col()
        .key("apps-add-body")
        .test_id("apps-add-dialog")
        .focusable(true)
        .tab_index(-1)
        .w_full()
        .gap(12.)
        .child(
            line(tokens, created.name.clone())
                .key("apps-add-created-heading")
                .role("heading")
                .level(3)
                .focusable(true)
                .tab_index(-1)
                .font(crate::islands::add_server_created_copy::BODY_FONT)
                .color(tokens.text_primary()),
        )
        .child(
            line(tokens, body_text)
                .font(crate::islands::add_server_created_copy::BODY_FONT)
                .min_h(seat.max(20.)),
        )
        .child(
            line(tokens, add.status_text.clone().unwrap_or_default())
                .key("apps-add-test-ready")
                .test_id("apps-add-test-ready")
                .role("status")
                .min_h(20.),
        );
    let mut tools = col()
        .key("apps-add-tools")
        .gap(4.)
        .child(line(tokens, t("apps.add.toolsTitle")));
    if add.tools_state == ToolsState::Ready && !add.tools.is_empty() {
        let mut rows = col().key("apps-add-tool-list").gap(2.);
        for tool in &add.tools {
            let label = match tool.classification.as_str() {
                "read" => t("apps.toolClass.read"),
                "write" => t("apps.toolClass.write"),
                _ => t("apps.toolClass.unknown"),
            };
            rows = rows.child(
                row()
                    .key(format!("apps-add-tool-{}", tool.name))
                    .test_id("apps-add-tool")
                    .gap(8.)
                    .child(line(tokens, tool.name.clone()).color(tokens.text_primary()))
                    .child(line(tokens, label)),
            );
        }
        tools = tools.child(rows);
    } else if !add.tools_offered(&s.apps) || add.tools_state == ToolsState::Unavailable {
        tools = tools.child(line(tokens, t("apps.add.toolsUnavailable")));
    } else if add.tools_state == ToolsState::Loading {
        tools = tools.child(line(tokens, t("apps.add.toolsLoading")).role("status"));
    } else if add.tools_state == ToolsState::Failed {
        tools = tools.child(line(tokens, t("apps.add.toolsLoadFailed")));
    } else {
        tools = tools.child(line(tokens, t("apps.add.toolsNone")));
    }
    body = body.child(tools);
    let mut test = col()
        .key("apps-add-test-section")
        .gap(4.)
        .child(line(tokens, t("apps.add.testTitle")))
        .child(line(tokens, t("apps.add.testBody")));
    if add.test_offered(&s.apps) {
        test = test.child(button(
            tokens,
            "apps-add-test",
            "apps-add-test",
            if add.testing {
                t("apps.add.testing")
            } else {
                t("apps.add.testSubmit")
            },
            add.testing,
            |s, tx| {
                if let Some(job) = s.apps.begin_created_test() {
                    tx.focus("apps-add-body", false);
                    #[cfg(target_arch = "wasm32")]
                    browser::send(s, job);
                    #[cfg(not(target_arch = "wasm32"))]
                    let _ = job;
                }
            },
        ));
        if let Some(failure) = &add.test_failure {
            test = test.child(banner(
                tokens,
                "apps-add-test-failure",
                failure,
                None::<fn(&mut AppState, &mut Tx)>,
            ));
        }
        if let Some(error) = &add.test_error {
            let message = error.render();
            test = test.child(banner(
                tokens,
                "apps-add-test-error",
                &message,
                None::<fn(&mut AppState, &mut Tx)>,
            ));
        }
    } else {
        test = test.child(line(tokens, t("apps.add.testUnsupported")));
    }
    body.child(test).child(
        row()
            .key("apps-add-done-row")
            .w_full()
            .gap(8.)
            .justify_end()
            .child(button(
                tokens,
                "apps-add-done",
                "apps-add-done",
                t("apps.add.done"),
                add.testing,
                |s, tx| {
                    if let Some(opener) = s.apps.close_add() {
                        close_add_settle(tx, Some(opener));
                    }
                },
            )),
    )
}

fn confirm_footer(
    tokens: &Tokens,
    cancel_label: &str,
    cancel_key: &str,
    confirm_label: String,
    confirm_key: &str,
    removing: bool,
    on_cancel: impl Fn(&mut AppState, &mut Tx) + 'static,
    on_confirm: impl Fn(&mut AppState, &mut Tx) + 'static,
) -> El {
    row()
        .key("actions")
        .w_full()
        .gap(8.)
        .justify_end()
        .child(button(
            tokens,
            cancel_key,
            cancel_key,
            cancel_label,
            removing,
            on_cancel,
        ))
        .child(button(
            tokens,
            confirm_key,
            confirm_key,
            &confirm_label,
            removing,
            on_confirm,
        ))
}

fn remove(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let target = s.apps.remove.target.as_ref().expect("remove target");
    let title = fmt("apps.remove.title", &[("server", Arg::Text(&target.label))]);
    let body_text = t("apps.remove.body");
    let removing = s.apps.remove.removing;
    let seat = crate::islands::remove_server_dialog_copy::host_seat(&title, body_text)
        .unwrap_or_default() as f32;
    let mut content = col()
        .key("apps-remove-dialog-body")
        .test_id("apps-remove-dialog")
        .w_full()
        .gap(12.)
        .child(
            line(tokens, body_text)
                .font(crate::islands::remove_server_dialog_copy::BODY_FONT)
                .min_h(seat.max(58.)),
        );
    if let Some(problem) = &s.apps.remove.problem {
        let message = problem.render();
        content = content.child(banner(
            tokens,
            "apps-remove-problem",
            &message,
            None::<fn(&mut AppState, &mut Tx)>,
        ));
    }
    let label = target.label.clone();
    KitDialog::alert("apps-remove-dialog", title)
        .open(true)
        .fit()
        .close_button(false)
        .on_close(|s: &mut AppState| {
            if !s.apps.remove.removing {
                s.apps.remove.target = None;
                s.apps.remove.problem = None;
                s.apps.remove.opener = None;
            }
        })
        .child(content)
        .footer(confirm_footer(
            tokens,
            t("apps.remove.cancel"),
            "apps-remove-cancel",
            if removing {
                t("apps.remove.removing").to_owned()
            } else {
                fmt("apps.removeServer", &[("server", Arg::Text(&label))])
            },
            "apps-remove-confirm",
            removing,
            |s, tx| {
                let opener = s.apps.cancel_remove();
                let target = opener.as_deref().unwrap_or(HEADING);
                settle(tx, &["apps-remove"], target);
            },
            |s, tx| {
                if let Some(job) = s.apps.begin_remove() {
                    tx.focus("apps-remove-dialog", false);
                    #[cfg(target_arch = "wasm32")]
                    browser::send(s, job);
                    #[cfg(not(target_arch = "wasm32"))]
                    let _ = job;
                }
            },
        ))
        .build(kit, layer);
}

fn google_disconnect(s: &AppState, tokens: &Tokens, kit: &rune_kit::Kit, layer: &mut Vec<El>) {
    let title = t("apps.google.disconnectTitle");
    let body_text = t("apps.google.disconnectBody");
    let removing = s.apps.google.busy == Some(google::GoogleBusy::Disconnect);
    let seat = crate::islands::google_disconnect_dialog_copy::host_seat(title, body_text)
        .unwrap_or_default() as f32;
    let mut content = col()
        .key("apps-google-disconnect-dialog-body")
        .test_id("apps-google-disconnect-dialog")
        .w_full()
        .gap(12.)
        .child(
            line(tokens, body_text)
                .font(crate::islands::google_disconnect_dialog_copy::BODY_FONT)
                .min_h(seat.max(58.)),
        );
    if let Some(problem) = &s.apps.google.problem {
        let message = problem.render();
        content = content.child(banner(
            tokens,
            "apps-google-disconnect-problem",
            &message,
            None::<fn(&mut AppState, &mut Tx)>,
        ));
    }
    KitDialog::alert("apps-google-disconnect-dialog", title.to_owned())
        .open(true)
        .fit()
        .close_button(false)
        .on_close(|s: &mut AppState| {
            let card = &mut s.apps.google;
            if card.busy != Some(google::GoogleBusy::Disconnect) {
                card.confirm_open = false;
                card.problem = None;
                card.disconnect_opener = None;
            }
        })
        .child(content)
        .footer(confirm_footer(
            tokens,
            t("apps.google.cancel"),
            "apps-google-disconnect-cancel",
            if removing {
                t("apps.google.disconnecting").to_owned()
            } else {
                t("apps.google.disconnectConfirm").to_owned()
            },
            "apps-google-disconnect-confirm",
            removing,
            |s, tx| {
                let opener = s.apps.google.cancel_disconnect();
                let target = opener.as_deref().unwrap_or(google::GOOGLE_HEADING);
                settle(tx, &["apps-google-disconnect"], target);
            },
            |s, tx| {
                if let Some(job) = s.apps.google.begin_disconnect() {
                    tx.focus("apps-google-disconnect-dialog", false);
                    #[cfg(target_arch = "wasm32")]
                    browser::send(s, job);
                    #[cfg(not(target_arch = "wasm32"))]
                    let _ = job;
                }
            },
        ))
        .build(kit, layer);
}
