//! The per-server tool panel (`ServerTools`, `ToolInventory`,
//! `ToolPolicyRow`, `ToolReview`): lazy toggle + panel status, refresh,
//! the inline review prompt with per-tool/bulk approvals, and one policy
//! row per tool (enable toggle, permission mode with its effective rule,
//! conditional notes, and the run disclosure). Copy seats reuse the
//! existing island copy modules.
use super::*;
use crate::components::{choice::checkbox, select::single_select};
use crate::kit_adapter::kit_from_tokens;
use rune::{El, LiveRegion, Tx, col, row};
use tools::{
    PanelStatus, panel_key, refresh_key, retry_key, run_form_key, run_open_key, status_key,
    toggle_key, tool_mode_key, tool_toggle_key,
};
use view::{button, button_plain, line};

fn send_job(_s: &mut AppState, job: Job) {
    #[cfg(target_arch = "wasm32")]
    browser::send(_s, job);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = job;
}

fn start(s: &mut AppState, tx: &mut Tx, server: &str, job: Option<Job>) {
    if let Some(job) = job {
        s.apps.park_panel_focus(server, tx);
        send_job(s, job);
    }
}

pub(super) fn server_tools(s: &AppState, server: &Server, tokens: &Tokens) -> El {
    let panel = s.apps.panel_ref(&server.name);
    let expanded = panel.is_some_and(|panel| panel.expanded);
    let key = toggle_key(&server.name);
    let aria = fmt(
        "apps.tools.toggleFor",
        &[("server", Arg::Text(&server.label))],
    );
    let name = server.name.clone();
    let toggle = button(
        tokens,
        &key,
        "apps-tools-toggle",
        t("apps.tools.toggle"),
        false,
        move |s, _| {
            if let Some(job) = s.apps.toggle_panel(&name) {
                send_job(s, job);
            }
        },
    )
    .label(aria)
    .expanded(expanded)
    .controls(panel_key(&server.name));
    let mut wrap = col()
        .key(format!("apps-tools-wrap-{}", server.name))
        .w_full()
        .child(toggle);
    if expanded {
        wrap = wrap.child(panel_body(s, server, tokens));
    }
    wrap
}

fn panel_body(s: &AppState, server: &Server, tokens: &Tokens) -> El {
    let panel = s.apps.panel_ref(&server.name);
    let (status_text, busy, sync_failed, banner) = match panel {
        Some(panel) => (
            if panel.busy.is_some() {
                t("apps.tools.working").to_owned()
            } else if let Some(notice) = &panel.notice {
                notice.render()
            } else {
                String::new()
            },
            panel.busy.is_some(),
            panel.sync_failed,
            panel.banner.clone(),
        ),
        None => (String::new(), false, false, None),
    };
    let mut body = col()
        .key(panel_key(&server.name))
        .test_id("apps-tools-panel")
        .focusable(true)
        .tab_index(-1)
        .w_full()
        .gap(8.)
        .child(
            line(tokens, status_text)
                .key(status_key(&server.name))
                .test_id("apps-tools-status")
                .role("status")
                .live_region(LiveRegion::Polite)
                .focusable(true)
                .tab_index(-1)
                .min_h(20.),
        );
    let name = server.name.clone();
    if sync_failed {
        let (srv, srv2) = (name.clone(), name.clone());
        body = body.child(
            row()
                .key(format!("apps-tools-sync-row-{name}"))
                .child(button_plain(
                    tokens,
                    &retry_key(&name),
                    t("apps.retry"),
                    busy,
                    move |s, tx| {
                        let job = s.apps.retry_sync(&srv2);
                        start(s, tx, &srv, job);
                    },
                )),
        );
    }
    if let Some(message) = banner {
        body = body.child(
            line(tokens, message.render())
                .key(format!("apps-tools-banner-{name}"))
                .role("alert")
                .color(tokens.danger()),
        );
    }
    let status = panel.map_or(PanelStatus::Idle, |panel| panel.status);
    match status {
        PanelStatus::Idle => {}
        PanelStatus::Loading => {
            body = body.child(
                line(tokens, t("apps.tools.loading"))
                    .key(format!("apps-tools-loading-{name}"))
                    .role("status")
                    .live_region(LiveRegion::Polite),
            );
        }
        PanelStatus::Error => {
            let (srv, srv2) = (name.clone(), name.clone());
            body = body.child(
                row()
                    .key(format!("apps-tools-error-row-{name}"))
                    .w_full()
                    .flex_wrap()
                    .gap(8.)
                    .center_y()
                    .child(line(tokens, t("apps.tools.loadFailed")))
                    .child(button_plain(
                        tokens,
                        &retry_key(&name),
                        t("apps.retry"),
                        busy,
                        move |s, tx| {
                            let job = s.apps.retry_panel_load(&srv2);
                            start(s, tx, &srv, job);
                        },
                    )),
            );
        }
        PanelStatus::Ready => {
            if let Some(panel) = panel
                && let Some(detail) = &panel.detail
            {
                body = body.child(inventory(s, server, panel, detail, tokens));
            }
        }
    }
    body
}

fn inventory(
    s: &AppState,
    server: &Server,
    panel: &tools::Panel,
    detail: &ToolsDetail,
    tokens: &Tokens,
) -> El {
    let busy = panel.busy.is_some();
    let name = server.name.clone();
    let (srv, srv2) = (name.clone(), name.clone());
    let mut body = col()
        .key(format!("apps-tools-inventory-{name}"))
        .w_full()
        .gap(8.)
        .child(
            row()
                .key(format!("apps-tools-inventory-head-{name}"))
                .w_full()
                .gap(8.)
                .justify_end()
                .child(button_plain(
                    tokens,
                    &refresh_key(&name),
                    t("apps.tools.refresh"),
                    busy,
                    move |s, tx| {
                        let job = s.apps.begin_refresh(&srv2);
                        start(s, tx, &srv, job);
                    },
                )),
        );
    let pending: Vec<ToolPolicy> = detail
        .tools
        .iter()
        .filter(|tool| tool.pending)
        .cloned()
        .collect();
    if !pending.is_empty() || panel.diff.is_some() {
        body = body.child(tool_review_view::review(
            server,
            panel.diff.as_ref(),
            &pending,
            busy,
            tokens,
        ));
    }
    if detail.tools.is_empty() {
        let empty = t("apps.tools.empty");
        let seat =
            crate::islands::tool_inventory_empty_copy::host_seat(empty).unwrap_or_default() as f32;
        body = body.child(
            line(tokens, empty)
                .key(format!("apps-tools-empty-{name}"))
                .font(crate::islands::tool_inventory_empty_copy::EMPTY_FONT)
                .min_h(seat.max(20.)),
        );
    } else {
        let mut list = col()
            .key(format!("apps-tools-list-{name}"))
            .test_id("apps-tools-list")
            .w_full()
            .gap(8.);
        for tool in &detail.tools {
            list = list.child(policy_row(s, server, tool, busy, tokens));
        }
        body = body.child(list);
    }
    body
}

fn classification_label(classification: &str) -> &'static str {
    match classification {
        "read" => "apps.toolClass.read",
        "write" => "apps.toolClass.write",
        _ => "apps.toolClass.unknown",
    }
}

fn rule_text(tool: &ToolPolicy, classification: &str) -> String {
    if tool.pending {
        return fmt(
            "apps.toolRule.pending",
            &[
                ("tool", Arg::Text(&tool.name)),
                ("classification", Arg::Text(classification)),
            ],
        );
    }
    match tool.mode.as_str() {
        "allow" => fmt(
            "approvals.standingRuleExactTool",
            &[("tool", Arg::Text(&tool.name))],
        ),
        "ask" => fmt(
            "apps.toolRule.ask",
            &[
                ("tool", Arg::Text(&tool.name)),
                ("classification", Arg::Text(classification)),
            ],
        ),
        "block" => fmt(
            "apps.toolRule.block",
            &[
                ("tool", Arg::Text(&tool.name)),
                ("classification", Arg::Text(classification)),
            ],
        ),
        _ => tool.mode.clone(),
    }
}

fn note(
    tokens: &Tokens,
    server: &str,
    tool: &str,
    text: &str,
    seat: Option<i32>,
    font: rune::TextStyle,
) -> El {
    line(tokens, text.to_owned())
        .key(format!("apps-tool-note-{server}-{tool}-{text}"))
        .font(font)
        .color(tokens.text_muted())
        .min_h(seat.unwrap_or_default() as f32)
}

fn policy_row(
    s: &AppState,
    server: &Server,
    tool: &ToolPolicy,
    busy_any: bool,
    tokens: &Tokens,
) -> El {
    let kit = kit_from_tokens(tokens);
    let name = &server.name;
    let classification = t(classification_label(&tool.classification));
    let runnable = tool.enabled && !tool.pending;
    let off = busy_any || tool.pending;
    let mut head = row()
        .key(format!("apps-tool-head-{name}-{}", tool.name))
        .w_full()
        .flex_wrap()
        .gap(8.)
        .center_y()
        .child(
            line(tokens, tool.name.clone())
                .min_w(0.)
                .grow(1.)
                .color(tokens.text_primary()),
        )
        .child(
            line(tokens, classification.to_owned())
                .key(format!("apps-tool-class-{name}-{}", tool.name)),
        );
    if tool.pending {
        head = head.child(
            line(tokens, t("apps.tools.pending"))
                .key(format!("apps-tool-pending-{name}-{}", tool.name))
                .test_id("apps-tool-pending"),
        );
    }
    let enabled_label = format!(
        "{} {}",
        tool.name,
        t(if tool.enabled {
            "apps.toolEnabled"
        } else {
            "apps.toolDisabled"
        })
    );
    let (srv, tol) = (name.clone(), tool.name.clone());
    let (srv2, tol2) = (srv.clone(), tol.clone());
    head = head.child(checkbox(
        tokens,
        &kit,
        tool_toggle_key(name, &tool.name),
        enabled_label,
        None,
        tool.enabled,
        off,
        move |s: &mut AppState, value, tx| {
            let job = s
                .apps
                .begin_patch(&srv2, &tol2, tools::PatchKind::Enabled(value));
            start(s, tx, &srv, job);
        },
    ));
    let mode_options: Vec<(String, String)> = ["allow", "ask", "block"]
        .iter()
        .map(|mode| {
            let key = match *mode {
                "allow" => "apps.toolMode.allow",
                "ask" => "apps.toolMode.ask",
                _ => "apps.toolMode.block",
            };
            ((*mode).to_owned(), t(key).to_owned())
        })
        .collect();
    let mode_selected = ["allow", "ask", "block"]
        .contains(&tool.mode.as_str())
        .then(|| tool.mode.as_str());
    let mode_label = fmt("apps.toolPermission", &[("tool", Arg::Text(&tool.name))]);
    let (srv, tol) = (name.clone(), tool.name.clone());
    let (srv2, tol2) = (srv.clone(), tol.clone());
    let panel = s.apps.panel_ref(name);
    let combo = panel
        .and_then(|panel| panel.mode_combos.get(&tool.name))
        .cloned()
        .unwrap_or_default();
    head = head
        .child(line(tokens, t("apps.toolPermissionLabel")))
        .child(
            single_select(
                tokens,
                &kit,
                &combo,
                &mode_options,
                mode_selected,
                tool_mode_key(name, &tool.name),
                mode_label.clone(),
                mode_label.clone(),
                mode_label.clone(),
                mode_label.clone(),
                mode_label.clone(),
                None,
                None,
                off,
                move |s: &mut AppState| s.apps.panel(&srv).mode_combo_mut(&tol),
                move |s: &mut AppState, value, tx| {
                    let job =
                        s.apps
                            .begin_patch(&srv2, &tol2, tools::PatchKind::Mode(value.to_owned()));
                    start(s, tx, &srv2, job);
                },
            )
            .key(format!("{}-field", tool_mode_key(name, &tool.name))),
        );
    let mut body = col()
        .key(format!("apps-tool-row-{name}-{}", tool.name))
        .test_id("apps-tool")
        .w_full()
        .gap(4.)
        .px(12.)
        .py(8.)
        .radius(tokens.radius_sm())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .child(head);
    if !tool.description.is_empty() {
        body = body.child(line(tokens, tool.description.clone()));
    }
    body = body.child(
        line(tokens, rule_text(tool, classification))
            .key(format!("apps-tool-rule-{name}-{}", tool.name))
            .test_id("apps-tool-rule"),
    );
    if !tool.pending && tool.classification == "write" && tool.mode == "ask" {
        let text = t("apps.toolWriteDefault");
        let seat = crate::islands::tool_policy_write_default_note_copy::host_seat(text);
        body = body.child(note(
            tokens,
            name,
            &tool.name,
            text,
            seat,
            crate::islands::tool_policy_write_default_note_copy::NOTE_FONT,
        ));
    }
    if !tool.pending && tool.classification == "read" && tool.mode == "ask" {
        let text = t("apps.toolReadAskNote");
        let seat = crate::islands::tool_policy_read_ask_note_copy::host_seat(text);
        body = body.child(note(
            tokens,
            name,
            &tool.name,
            text,
            seat,
            crate::islands::tool_policy_read_ask_note_copy::NOTE_FONT,
        ));
    }
    if runnable {
        let run_open = s
            .apps
            .panel_ref(name)
            .is_some_and(|panel| panel.run_forms.contains_key(&tool.name));
        let aria = fmt("apps.toolRun.openFor", &[("tool", Arg::Text(&tool.name))]);
        let (srv, tol) = (name.clone(), tool.name.clone());
        let mut section = col()
            .key(format!("apps-tool-run-section-{name}-{}", tool.name))
            .w_full()
            .gap(8.)
            .child(
                row()
                    .key(format!("apps-tool-run-open-row-{name}-{}", tool.name))
                    .child(
                        button(
                            tokens,
                            &run_open_key(name, &tool.name),
                            "apps-tool-run-open",
                            t("apps.toolRun.open"),
                            busy_any,
                            move |s, tx| s.apps.toggle_run_form(&srv, &tol, tx),
                        )
                        .label(aria)
                        .expanded(run_open)
                        .controls(run_form_key(name, &tool.name)),
                    ),
            );
        if run_open {
            section = section.child(tool_run_view::run_form(s, name, tool, tokens));
        }
        body = body.child(section);
    }
    body
}
