//! The per-tool run form (`ToolRunForm`): schema fields as plain inputs,
//! per-field errors with focus to the first invalid field, a bounded
//! plain-text result in an always-mounted live region, and the
//! approvals link on a needs-approval refusal. No `approved` flag is
//! ever sent from here.
use super::*;
use crate::components::{choice::checkbox, select::single_select, text_input::text_input};
use crate::kit_adapter::kit_from_tokens;
use rune::{El, LiveRegion, Tx, col, row};
use tool_run::{RunFieldKind, RunForm};
use tools::{run_field_key, run_form_key, run_submit_key};
use view::{button, button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

fn close_button(s: &AppState, server: &str, tool: &str, tokens: &Tokens, busy: bool) -> El {
    let _ = s;
    let key = tools::run_close_key(server, tool);
    let label = t("apps.toolRun.close");
    let aria = fmt("apps.toolRun.closeFor", &[("tool", Arg::Text(tool))]);
    let (server, tool) = (server.to_owned(), tool.to_owned());
    button_plain(tokens, &key, label, busy, move |s, tx| {
        s.apps.toggle_run_form(&server, &tool, tx);
    })
    .label(aria)
}

fn field_label(field: &tool_run::RunField) -> String {
    if field.required {
        format!("{} {}", field.name, t("apps.add.required"))
    } else {
        field.name.clone()
    }
}

fn run_field(
    _s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    server: &str,
    tool_name: &str,
    form: &RunForm,
    field: &tool_run::RunField,
    busy: bool,
) -> El {
    let key = run_field_key(server, tool_name, &field.name);
    let label = field_label(field);
    let error = form.errors.get(&field.name).map(Notice::render);
    let (server_s, tool_s, field_s) = (server.to_owned(), tool_name.to_owned(), field.name.clone());
    match field.kind {
        RunFieldKind::Bool => {
            let checked = form.bools.get(&field.name).copied().flatten() == Some(true);
            let mut el = checkbox(
                tokens,
                kit,
                key.clone(),
                label.clone(),
                None,
                checked,
                busy,
                move |s: &mut AppState, value, _| {
                    if let Some(panel) = s.apps.panels.get_mut(&server_s)
                        && let Some(form) = panel.run_forms.get_mut(&tool_s)
                    {
                        form.bools.insert(field_s.clone(), Some(value));
                        form.clear_error(&field_s);
                    }
                },
            );
            if let Some(message) = error {
                el = el.child(
                    line(tokens, message)
                        .key(format!("{key}-error"))
                        .color(tokens.danger()),
                );
            }
            el
        }
        RunFieldKind::Enum => {
            let current = form
                .texts
                .get(&field.name)
                .map(|edit| edit.text.clone())
                .unwrap_or_default();
            let mut options = vec![(String::new(), String::new())];
            options.extend(
                field
                    .options
                    .iter()
                    .map(|option| (option.clone(), option.clone())),
            );
            let (srv, tol, fld) = (server_s.clone(), tool_s.clone(), field_s.clone());
            let (srv2, tol2, fld2) = (server_s, tool_s, field_s);
            let empty_combo = rune_kit::ComboboxState::default();
            let combo = form.combos.get(&field.name).unwrap_or(&empty_combo);
            single_select(
                tokens,
                kit,
                combo,
                &options,
                Some(current.as_str()),
                key.clone(),
                label.clone(),
                label.clone(),
                label.clone(),
                label.clone(),
                label.clone(),
                None,
                error.as_deref(),
                busy,
                move |s: &mut AppState| s.apps.panel(&srv).form_combo_mut(&tol, &fld),
                move |s: &mut AppState, value, _| {
                    if let Some(panel) = s.apps.panels.get_mut(&srv2)
                        && let Some(form) = panel.run_forms.get_mut(&tol2)
                    {
                        form.texts
                            .insert(fld2.clone(), TextEdit::new(value.to_owned()));
                        form.clear_error(&fld2);
                    }
                },
            )
            .key(format!("{key}-field"))
        }
        _ => {
            let stored = form.texts.get(&field.name).cloned().unwrap_or_default();
            let (srv, tol, fld) = (server_s.clone(), tool_s.clone(), field_s.clone());
            let (srv2, tol2, fld2) = (server_s, tool_s, field_s);
            text_input(
                tokens,
                kit,
                &stored,
                key.clone(),
                label.clone(),
                "",
                None,
                error.as_deref(),
                busy,
                move |s: &mut AppState| s.apps.panel(&srv).form_text_mut(&tol, &fld),
                move |s: &mut AppState, _: &mut Tx| {
                    s.apps.clear_run_field_error(&srv2, &tol2, &fld2)
                },
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .test_id(key.clone())
            .key(format!("{key}-field"))
            .w_full()
        }
    }
}

pub(super) fn run_form(s: &AppState, server: &str, tool: &ToolPolicy, tokens: &Tokens) -> El {
    let kit = kit_from_tokens(tokens);
    let names = (server.to_owned(), tool.name.clone());
    let (panel, form) = match (
        s.apps.panel_ref(server),
        s.apps
            .panel_ref(server)
            .and_then(|panel| panel.run_forms.get(&tool.name)),
    ) {
        (Some(panel), Some(form)) => (panel, form),
        _ => {
            return col()
                .key(run_form_key(server, &tool.name))
                .test_id("apps-tool-run-form");
        }
    };
    let busy = panel.busy.is_some();
    let view = panel.run_view_for(tool);
    let unsupported = !form.supported;
    let mut body = col()
        .key(run_form_key(server, &tool.name))
        .test_id("apps-tool-run-form")
        .w_full()
        .gap(8.)
        .px(12.)
        .py(8.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .child(
            line(
                tokens,
                if unsupported {
                    t("apps.toolRun.unsupportedSchema")
                } else {
                    ""
                },
            )
            .key(format!("apps-tool-run-status-{}-{}", names.0, names.1))
            .test_id("apps-tool-run-status")
            .role("status")
            .live_region(LiveRegion::Polite),
        );
    if unsupported {
        body = body.child(
            row()
                .key(format!(
                    "apps-tool-run-unsupported-actions-{}-{}",
                    names.0, names.1
                ))
                .child(close_button(s, server, &tool.name, tokens, busy)),
        );
    } else {
        let mut fields = col()
            .key(format!("apps-tool-run-fields-{}-{}", names.0, names.1))
            .w_full()
            .gap(8.);
        for field in &form.fields {
            fields = fields.child(run_field(
                s, tokens, &kit, server, &tool.name, form, field, busy,
            ));
        }
        let submit_key = run_submit_key(server, &tool.name);
        let submit_label = if busy {
            t("apps.toolRun.running").to_owned()
        } else {
            fmt("apps.toolRun.openFor", &[("tool", Arg::Text(&tool.name))])
        };
        let aria = fmt("apps.toolRun.openFor", &[("tool", Arg::Text(&tool.name))]);
        let (srv, tol) = (server.to_owned(), tool.name.clone());
        let (srv_c, tol_c) = (srv.clone(), tol.clone());
        let actions = row()
            .key(format!("apps-tool-run-actions-{}-{}", names.0, names.1))
            .w_full()
            .flex_wrap()
            .gap(8.)
            .child(
                button_plain(tokens, &submit_key, &submit_label, busy, move |s, tx| {
                    if let Some(job) = s.apps.submit_run_form(&srv, &tol, tx) {
                        s.apps.park_panel_focus(&srv, tx);
                        send_job(s, job);
                    }
                })
                .label(aria),
            )
            .child(close_button(s, server, &tool.name, tokens, busy));
        let _ = (srv_c, tol_c);
        body = body.child(fields).child(actions);
    }
    if let Some(error) = &view.error {
        let message = error.render();
        let mut row_el = row()
            .key(format!("apps-tool-run-error-row-{}-{}", names.0, names.1))
            .w_full()
            .flex_wrap()
            .gap(8.)
            .center_y()
            .child(
                line(tokens, message)
                    .key(format!("apps-tool-run-error-{}-{}", names.0, names.1))
                    .test_id("apps-tool-run-error")
                    .role("alert")
                    .color(tokens.danger())
                    .grow(1.),
            );
        if error.key == "apps.toolRun.needsApproval" {
            row_el = row_el.child(button(
                tokens,
                &format!("apps-tool-run-approvals-{}-{}", names.0, names.1),
                "apps-tool-run-approvals-link",
                t("apps.toolRun.openApprovals"),
                false,
                |s, tx| crate::history::navigate(s, tx, Route::Approvals),
            ));
        }
        body = body.child(row_el);
    }
    let mut region = col()
        .key(format!(
            "apps-tool-run-result-region-{}-{}",
            names.0, names.1
        ))
        .test_id("apps-tool-run-result-region")
        .w_full()
        .role("status")
        .live_region(LiveRegion::Polite);
    if let Some(outcome) = &view.outcome {
        region = region
            .child(line(tokens, t("apps.toolRun.resultTitle")).key(format!(
                "apps-tool-run-result-title-{}-{}",
                names.0, names.1
            )))
            .child(
                line(tokens, outcome.text.clone())
                    .key(format!("apps-tool-run-result-{}-{}", names.0, names.1))
                    .test_id("apps-tool-run-result"),
            );
        if outcome.truncated {
            region = region.child(line(tokens, t("apps.toolRun.resultTruncated")).key(format!(
                "apps-tool-run-result-truncated-{}-{}",
                names.0, names.1
            )));
        }
    }
    body.child(region)
}
