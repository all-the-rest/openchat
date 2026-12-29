//! Per-server tool actions (`ServerTools` handlers): enable/mode patches,
//! refresh diffing, approvals, and permission-gated runs. Every action is
//! busy-locked per panel, captures the panel epoch + ticket, and replaces
//! local state only from the host's answer. A raced patch/run (404/409)
//! re-reads through the sync completion before settling.
use super::*;
use rune::rune_json::Value;
use tool_run::{
    RunFieldKind, RunForm, RunView, format_run_result, reconcile_run_forms, run_body,
    run_field_errors,
};
use tools::{AfterSync, PanelDone, PanelStatus, PatchKind};

impl State {
    pub(super) fn begin_patch(
        &mut self,
        server: &str,
        tool: &str,
        patch: PatchKind,
    ) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() || panel.detail.is_none() {
            return None;
        }
        let (control, body) = match &patch {
            PatchKind::Enabled(enabled) => (
                format!("toggle:{tool}"),
                format!(
                    "{{\"enabled\":{}}}",
                    if *enabled { "true" } else { "false" }
                ),
            ),
            PatchKind::Mode(mode) => (
                format!("mode:{tool}"),
                rune_json::to_string(&Value::Object(vec![(
                    "mode".into(),
                    Value::String(mode.clone()),
                )]))
                .unwrap_or_default(),
            ),
        };
        panel.patch_is_mode = matches!(patch, PatchKind::Mode(_));
        panel.begin_busy(&control);
        Some(self.panel_job(server, |epoch, seq| Job::PanelPatch {
            seq,
            epoch,
            server: server.to_owned(),
            tool: tool.to_owned(),
            body: body.clone(),
        }))
    }

    pub(super) fn finish_patch(
        &mut self,
        server: &str,
        epoch: u64,
        seq: u64,
        tool: &str,
        outcome: Result<ToolPolicy, Failure>,
    ) -> PanelDone {
        if self.fresh_panel(server, epoch, seq).is_none() {
            return PanelDone::Stale;
        }
        match outcome {
            Ok(row) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                if let Some(detail) = &mut panel.detail {
                    for existing in &mut detail.tools {
                        if existing.name == row.name {
                            *existing = row.clone();
                        }
                    }
                }
                panel.run_states.remove(tool);
                if let Some(detail) = &panel.detail {
                    let tools = detail.tools.clone();
                    reconcile_run_forms(&mut panel.run_forms, &tools);
                }
                if panel.patch_is_mode {
                    panel.notice = Some(Notice::new("apps.tools.modeSaved"));
                }
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let raced = failure.status == 404 || failure.conflict();
                let is_mode = self
                    .panel_ref(server)
                    .is_some_and(|panel| panel.patch_is_mode);
                let panel = self.panel(server);
                panel.banner = Some(if is_mode {
                    tool_mode_error(&failure)
                } else {
                    tool_toggle_error(&failure)
                });
                if raced {
                    panel.after_sync = Some(AfterSync::Patch);
                    let _ = panel;
                    let job = self.begin_sync_job(server);
                    return PanelDone::SyncJob(job);
                }
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    pub(super) fn begin_refresh(&mut self, server: &str) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() || panel.detail.is_none() {
            return None;
        }
        panel.refresh_before = panel.detail.as_ref().map(|detail| detail.tools.clone());
        panel.begin_busy("refresh:");
        Some(self.panel_job(server, |epoch, seq| Job::PanelRefresh {
            seq,
            epoch,
            server: server.to_owned(),
        }))
    }

    pub(super) fn finish_refresh(
        &mut self,
        server: &str,
        epoch: u64,
        seq: u64,
        outcome: Result<ToolsDetail, Failure>,
    ) -> PanelDone {
        if self.fresh_panel(server, epoch, seq).is_none() {
            return PanelDone::Stale;
        }
        match outcome {
            Ok(fresh) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                let before = panel.refresh_before.take().unwrap_or_default();
                let changes = tools::diff_tools(&before, &fresh.tools);
                let has = changes.has_changes();
                let count = changes.count();
                panel.snapshot = Some(before);
                panel.diff = has.then_some(changes);
                panel.run_states.clear();
                reconcile_run_forms(&mut panel.run_forms, &fresh.tools);
                panel.detail = Some(fresh);
                panel.status = PanelStatus::Ready;
                panel.notice = Some(if has {
                    Notice::with("apps.tools.refreshChanged", "count", count.to_string())
                } else {
                    Notice::new("apps.tools.refreshSame")
                });
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.banner = Some(tool_refresh_error(&failure));
                panel.refresh_before = None;
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    pub(super) fn begin_approve(
        &mut self,
        server: &str,
        tools: Option<Vec<String>>,
        control: String,
    ) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() {
            return None;
        }
        panel.begin_busy(&control);
        let body = match tools {
            Some(names) => {
                let items: Vec<Value> = names.into_iter().map(Value::String).collect();
                rune_json::to_string(&Value::Object(vec![("tools".into(), Value::Array(items))]))
                    .unwrap_or_default()
            }
            None => "{\"all\":true}".to_owned(),
        };
        Some(self.panel_job(server, |epoch, seq| Job::PanelApprove {
            seq,
            epoch,
            server: server.to_owned(),
            body: body.clone(),
        }))
    }

    pub(super) fn finish_approve(
        &mut self,
        server: &str,
        epoch: u64,
        seq: u64,
        outcome: Result<ToolsDetail, Failure>,
    ) -> PanelDone {
        if self.fresh_panel(server, epoch, seq).is_none() {
            return PanelDone::Stale;
        }
        match outcome {
            Ok(fresh) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                let any_pending = fresh.tools.iter().any(|tool| tool.pending);
                let tools = fresh.tools.clone();
                panel.detail = Some(fresh);
                panel.status = PanelStatus::Ready;
                if any_pending {
                    panel.diff = panel.diff_from_snapshot(&tools);
                } else {
                    panel.snapshot = Some(tools.clone());
                    panel.diff = None;
                }
                panel.prune_run_states(&tools);
                reconcile_run_forms(&mut panel.run_forms, &tools);
                panel.notice = Some(Notice::new("apps.tools.approved"));
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.banner = Some(tool_approve_error(&failure));
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    pub(super) fn begin_run(&mut self, server: &str, tool: &str, body: String) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() {
            return None;
        }
        let fingerprint = panel.tool(tool).and_then(|row| row.fingerprint.clone());
        panel.begin_busy(&format!("run:{tool}"));
        panel.run_states.insert(
            tool.to_owned(),
            RunView {
                outcome: None,
                error: None,
                fingerprint,
            },
        );
        Some(self.panel_job(server, |epoch, seq| Job::PanelRun {
            seq,
            epoch,
            server: server.to_owned(),
            tool: tool.to_owned(),
            body: body.clone(),
        }))
    }

    pub(super) fn finish_run(
        &mut self,
        server: &str,
        epoch: u64,
        seq: u64,
        tool: &str,
        outcome: Result<Value, Failure>,
    ) -> PanelDone {
        if self.fresh_panel(server, epoch, seq).is_none() {
            return PanelDone::Stale;
        }
        match outcome {
            Ok(result) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                let view = panel.run_states.entry(tool.to_owned()).or_default();
                view.outcome = Some(format_run_result(&result));
                view.error = None;
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let raced = failure.status == 404 || failure.conflict();
                if raced {
                    let (mode, fingerprint) = self
                        .panel_ref(server)
                        .and_then(|panel| panel.tool(tool))
                        .map(|row| (row.mode.clone(), row.fingerprint.clone()))
                        .unwrap_or_default();
                    let panel = self.panel(server);
                    panel.after_sync = Some(AfterSync::Run {
                        tool: tool.to_owned(),
                        failure: failure.clone(),
                        mode,
                        fingerprint,
                    });
                    let _ = panel;
                    let job = self.begin_sync_job(server);
                    return PanelDone::SyncJob(job);
                }
                let panel = self.panel(server);
                let (mode, fingerprint) = panel
                    .tool(tool)
                    .map(|row| (row.mode.clone(), row.fingerprint.clone()))
                    .unwrap_or_default();
                let view = panel.run_states.entry(tool.to_owned()).or_default();
                view.outcome = None;
                view.error = Some(tool_run_error(&failure, &mode));
                view.fingerprint = fingerprint;
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    /// Run-form open/close. Closing returns focus to the Run opener.
    pub(super) fn toggle_run_form(&mut self, server: &str, tool: &str, tx: &mut Tx) {
        let panel = self.panel(server);
        if panel.run_forms.contains_key(tool) {
            panel.run_forms.remove(tool);
            let form_prefix = tools::run_form_key(server, tool);
            let field_prefix = format!("apps-tool-run-field-{server}-{tool}-");
            let submit = tools::run_submit_key(server, tool);
            let close = tools::run_close_key(server, tool);
            let opener = tools::run_open_key(server, tool);
            settle(
                tx,
                &[&form_prefix, &field_prefix, &submit, &close, &opener],
                &opener,
            );
        } else if let Some(policy) = panel.tool(tool).cloned() {
            panel
                .run_forms
                .insert(tool.to_owned(), RunForm::new(&policy));
        }
    }

    /// Validates the run form and, when clean, starts the run. Field
    /// errors are marked and focus moves to the first offending field.
    pub(super) fn submit_run_form(&mut self, server: &str, tool: &str, tx: &mut Tx) -> Option<Job> {
        let (body, first_focus) = {
            let panel = self.panel(server);
            // Defense in depth: never serialize against a superseded
            // schema. A form whose tool vanished or changed identity
            // (fingerprint/schema) since it opened is dropped whole.
            let still_current = panel.tool(tool).is_some_and(|row| {
                panel
                    .run_forms
                    .get(tool)
                    .is_some_and(|f| f.matches_tool(row))
            });
            if !still_current {
                panel.run_forms.remove(tool);
                return None;
            }
            let form = panel.run_forms.get(tool)?;
            let errors = run_field_errors(form);
            if !errors.is_empty() {
                let first = errors[0].0.clone();
                let first_kind = form
                    .fields
                    .iter()
                    .find(|field| field.name == first)
                    .map(|field| field.kind);
                let form = panel.run_forms.get_mut(tool).expect("run form");
                form.errors = errors.into_iter().collect();
                (None, Some((first, first_kind)))
            } else {
                (run_body(form), None)
            }
        };
        if let Some((field, kind)) = first_focus {
            let key = tools::run_field_key(server, tool, &field);
            if kind == Some(RunFieldKind::Str)
                || kind == Some(RunFieldKind::Number)
                || kind == Some(RunFieldKind::Integer)
            {
                tx.focus_in(key, "input", false);
            } else if kind == Some(RunFieldKind::Enum) {
                tx.focus(format!("{key}-trigger"), false);
            } else {
                tx.focus(key, false);
            }
            return None;
        }
        let body = body?;
        self.begin_run(server, tool, body)
    }

    pub(super) fn clear_run_field_error(&mut self, server: &str, tool: &str, field: &str) {
        if let Some(panel) = self.panels.get_mut(server)
            && let Some(form) = panel.run_forms.get_mut(tool)
        {
            form.clear_error(field);
        }
    }
}
