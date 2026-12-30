//! Per-server tool panel state (`ServerTools`, `useToolSync`,
//! `useToolPanelFocus`, `toolDiff`). The panel loads lazily on first
//! expand, caches its read, and replaces local state only from host
//! answers. Every action carries the panel epoch + sequence ticket;
//! leaving `connected` resets the epoch so in-flight completions drop
//! whole. One busy control at a time per panel; focus parks on the
//! panel status while busy and settles back only from displaced focus.
use super::*;
use rune::rune_json::Value;
use rune_kit::ComboboxState;
use std::collections::HashMap;
use tool_run::{RunForm, RunView, reconcile_run_forms};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum PanelStatus {
    #[default]
    Idle,
    Loading,
    Ready,
    Error,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct ToolDiff {
    pub added: Vec<ToolPolicy>,
    pub changed: Vec<ToolPolicy>,
    pub removed: Vec<ToolPolicy>,
}
impl ToolDiff {
    pub(super) fn has_changes(&self) -> bool {
        !self.added.is_empty() || !self.changed.is_empty() || !self.removed.is_empty()
    }
    pub(super) fn count(&self) -> usize {
        self.added.len() + self.changed.len() + self.removed.len()
    }
}

fn schema_text(schema: &Option<Value>) -> String {
    match schema {
        None => String::new(),
        Some(value) => rune_json::to_string(value).unwrap_or_default(),
    }
}

fn tool_changed(before: &ToolPolicy, after: &ToolPolicy) -> bool {
    if after.pending && !before.pending {
        return true;
    }
    if after.pending {
        if after
            .approved_description
            .as_deref()
            .is_some_and(|text| !text.is_empty() && text != after.description)
        {
            return true;
        }
        if after
            .approved_classification
            .as_deref()
            .is_some_and(|text| !text.is_empty() && text != after.classification)
        {
            return true;
        }
    }
    if before.description != after.description || before.classification != after.classification {
        return true;
    }
    if let (Some(a), Some(b)) = (&before.fingerprint, &after.fingerprint)
        && a != b
    {
        return true;
    }
    schema_text(&before.input_schema) != schema_text(&after.input_schema)
}

/// `diffMcpTools`: added/changed from the after side, removed from before.
pub(super) fn diff_tools(before: &[ToolPolicy], after: &[ToolPolicy]) -> ToolDiff {
    let mut diff = ToolDiff::default();
    for tool in after {
        match before.iter().find(|prev| prev.name == tool.name) {
            None => diff.added.push(tool.clone()),
            Some(prev) if tool_changed(prev, tool) => diff.changed.push(tool.clone()),
            _ => {}
        }
    }
    for tool in before {
        if !after.iter().any(|next| next.name == tool.name) {
            diff.removed.push(tool.clone());
        }
    }
    diff
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PanelReadKind {
    Load,
    Sync,
}

#[derive(Clone, Debug)]
pub(super) enum AfterSync {
    Patch,
    Run {
        tool: String,
        failure: Failure,
        mode: String,
        fingerprint: Option<String>,
    },
}

#[derive(Default)]
pub(super) struct Panel {
    pub epoch: u64,
    pub seq: u64,
    pub expanded: bool,
    pub status: PanelStatus,
    pub detail: Option<ToolsDetail>,
    pub diff: Option<ToolDiff>,
    pub snapshot: Option<Vec<ToolPolicy>>,
    pub sync_failed: bool,
    pub busy: Option<String>,
    pub park: Option<String>,
    pub banner: Option<Notice>,
    pub notice: Option<Notice>,
    pub run_states: HashMap<String, RunView>,
    pub run_forms: HashMap<String, RunForm>,
    pub mode_combos: HashMap<String, ComboboxState>,
    pub after_sync: Option<AfterSync>,
    /// The `before` tools captured at refresh start.
    pub refresh_before: Option<Vec<ToolPolicy>>,
    /// Whether the in-flight patch is a mode patch (notice + error kind).
    pub patch_is_mode: bool,
}

pub(super) fn toggle_key(server: &str) -> String {
    format!("apps-tools-toggle-{server}")
}
pub(super) fn panel_key(server: &str) -> String {
    format!("apps-tools-panel-{server}")
}
pub(super) fn status_key(server: &str) -> String {
    format!("apps-tools-status-{server}")
}
pub(super) fn refresh_key(server: &str) -> String {
    format!("apps-tools-refresh-{server}")
}
pub(super) fn retry_key(server: &str) -> String {
    format!("apps-tools-retry-{server}")
}
pub(super) fn tool_toggle_key(server: &str, tool: &str) -> String { format!("apps-tool-toggle-{server}-{tool}") }
pub(super) fn tool_mode_key(server: &str, tool: &str) -> String { format!("apps-tool-mode-{server}-{tool}") }
pub(super) fn run_open_key(server: &str, tool: &str) -> String { format!("apps-tool-run-open-{server}-{tool}") }
pub(super) fn run_form_key(server: &str, tool: &str) -> String { format!("apps-tool-run-form-{server}-{tool}") }
pub(super) fn run_field_key(server: &str, tool: &str, field: &str) -> String {
    format!("apps-tool-run-field-{server}-{tool}-{field}")
}
pub(super) fn run_submit_key(server: &str, tool: &str) -> String { format!("apps-tool-run-submit-{server}-{tool}") }
pub(super) fn run_close_key(server: &str, tool: &str) -> String {
    format!("apps-tool-run-close-{server}-{tool}")
}
pub(super) fn approve_key(server: &str, tool: &str) -> String {
    format!("apps-tools-approve-{server}-{tool}")
}
pub(super) fn approve_all_key(server: &str) -> String { format!("apps-tools-approve-all-{server}") }

impl Panel {
    pub(super) fn tool(&self, name: &str) -> Option<&ToolPolicy> {
        self.detail
            .as_ref()
            .and_then(|detail| detail.tools.iter().find(|tool| tool.name == name))
    }
    pub(super) fn pending_count(&self) -> usize {
        self.detail.as_ref().map_or(0, |detail| {
            detail.tools.iter().filter(|tool| tool.pending).count()
        })
    }
    pub(super) fn diff_from_snapshot(&self, tools: &[ToolPolicy]) -> Option<ToolDiff> {
        let snapshot = self.snapshot.as_ref()?;
        let diff = diff_tools(snapshot, tools);
        diff.has_changes().then_some(diff)
    }
    pub(super) fn prune_run_states(&mut self, tools: &[ToolPolicy]) {
        self.run_states.retain(|name, view| {
            let Some(tool) = tools.iter().find(|tool| tool.name == *name) else {
                return false;
            };
            !(matches!((&view.fingerprint, &tool.fingerprint), (Some(a), Some(b)) if a != b))
        });
    }
    /// The outcome a row may show: only the one its own fingerprint earned.
    pub(super) fn run_view_for(&self, tool: &ToolPolicy) -> RunView {
        let Some(view) = self.run_states.get(&tool.name) else {
            return RunView::default();
        };
        if let (Some(saved), Some(current)) = (&view.fingerprint, &tool.fingerprint)
            && saved != current
        {
            return RunView::default();
        }
        view.clone()
    }
    /// The control the settle restores to, when it still exists enabled.
    fn settle_key(&self, server: &str, control: &str) -> String {
        let ready = self.status == PanelStatus::Ready && self.detail.is_some();
        if let Some(tool) = control.strip_prefix("toggle:") {
            if ready && self.tool(tool).is_some_and(|row| !row.pending) {
                return tool_toggle_key(server, tool);
            }
        } else if let Some(tool) = control.strip_prefix("mode:") {
            if ready && self.tool(tool).is_some_and(|row| !row.pending) {
                return format!("{}-trigger", tool_mode_key(server, tool));
            }
        } else if let Some(tool) = control.strip_prefix("run:") {
            if self.run_forms.contains_key(tool) {
                return run_submit_key(server, tool);
            }
        } else if let Some(tool) = control.strip_prefix("approve:") {
            if self.tool(tool).is_some_and(|row| row.pending) {
                return approve_key(server, tool);
            }
        } else if control == "approve-all:" {
            if self.pending_count() > 1 {
                return approve_all_key(server);
            }
        } else if control == "refresh:" {
            if ready {
                return refresh_key(server);
            }
        } else if control == "retry:" {
            if self.sync_failed || self.status == PanelStatus::Error {
                return retry_key(server);
            }
        }
        panel_key(server)
    }
    /// Settle-displaced focus restore (`useToolPanelFocus`): only from
    /// nowhere or the parked status element, never stealing.
    pub(super) fn settle(&mut self, server: &str, tx: &mut Tx) {
        let Some(control) = self.park.take() else {
            return;
        };
        let displaced = match tx.focused() {
            None => true,
            Some(key) => key == status_key(server),
        };
        if !displaced {
            return;
        }
        let target = self.settle_key(server, &control);
        tx.focus(target, false);
    }
    pub(super) fn begin_busy(&mut self, control: &str) {
        self.park = Some(control.to_owned());
        self.busy = Some(control.to_owned());
        self.banner = None;
        self.notice = None;
    }
    pub(super) fn end_busy(&mut self) {
        self.busy = None;
    }
    pub(super) fn reset(&mut self) {
        let epoch = self.epoch + 1;
        *self = Panel {
            epoch,
            ..Default::default()
        };
    }
    pub(super) fn form_text_mut(&mut self, tool: &str, field: &str) -> &mut TextEdit {
        self.run_forms
            .entry(tool.to_owned())
            .or_default()
            .texts
            .entry(field.to_owned())
            .or_default()
    }
    pub(super) fn form_combo_mut(&mut self, tool: &str, field: &str) -> &mut ComboboxState {
        self.run_forms
            .entry(tool.to_owned())
            .or_default()
            .combos
            .entry(field.to_owned())
            .or_default()
    }
    pub(super) fn mode_combo_mut(&mut self, tool: &str) -> &mut ComboboxState {
        self.mode_combos.entry(tool.to_owned()).or_default()
    }
}

pub(super) enum PanelDone {
    Stale,
    Applied,
    SyncJob(Job),
    LearnedUnsupported,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum PatchKind {
    Enabled(bool),
    Mode(String),
}

impl State {
    pub(super) fn panel(&mut self, server: &str) -> &mut Panel {
        self.panels.entry(server.to_owned()).or_default()
    }
    pub(super) fn panel_ref(&self, server: &str) -> Option<&Panel> {
        self.panels.get(server)
    }
    pub(super) fn panel_job(&mut self, server: &str, make: impl Fn(u64, u64) -> Job) -> Job {
        let panel = self.panel(server);
        panel.seq += 1;
        make(panel.epoch, panel.seq)
    }
    pub(super) fn fresh_panel(&self, server: &str, epoch: u64, seq: u64) -> Option<&Panel> {
        let panel = self.panels.get(server)?;
        (panel.epoch == epoch && panel.seq == seq).then_some(panel)
    }

    /// Expand/collapse press. Expanding an idle panel fires the lazy load.
    pub(super) fn toggle_panel(&mut self, server: &str) -> Option<Job> {
        let panel = self.panel(server);
        panel.expanded = !panel.expanded;
        if panel.expanded && panel.status == PanelStatus::Idle {
            let epoch = panel.epoch;
            panel.seq += 1;
            let seq = panel.seq;
            panel.status = PanelStatus::Loading;
            panel.banner = None;
            panel.notice = None;
            return Some(Job::PanelRead {
                seq,
                epoch,
                server: server.to_owned(),
                kind: PanelReadKind::Load,
            });
        }
        None
    }

    /// Error-state retry (`load(true)`): parks focus on the panel status.
    pub(super) fn retry_panel_load(&mut self, server: &str) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() || panel.status != PanelStatus::Error {
            return None;
        }
        panel.begin_busy("retry:");
        panel.status = PanelStatus::Loading;
        let epoch = panel.epoch;
        panel.seq += 1;
        let seq = panel.seq;
        Some(Job::PanelRead {
            seq,
            epoch,
            server: server.to_owned(),
            kind: PanelReadKind::Load,
        })
    }

    /// Inline sync retry (`retrySync`): re-reads without hiding the error.
    pub(super) fn retry_sync(&mut self, server: &str) -> Option<Job> {
        let panel = self.panel(server);
        if panel.busy.is_some() {
            return None;
        }
        panel.begin_busy("retry:");
        Some(self.panel_job(server, |epoch, seq| Job::PanelRead {
            seq,
            epoch,
            server: server.to_owned(),
            kind: PanelReadKind::Sync,
        }))
    }

    pub(super) fn begin_sync_job(&mut self, server: &str) -> Job {
        self.panel_job(server, |epoch, seq| Job::PanelRead {
            seq,
            epoch,
            server: server.to_owned(),
            kind: PanelReadKind::Sync,
        })
    }

    pub(super) fn finish_panel_load(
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
            Ok(detail) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.snapshot = Some(detail.tools.clone());
                reconcile_run_forms(&mut panel.run_forms, &detail.tools);
                panel.detail = Some(detail);
                panel.status = PanelStatus::Ready;
                panel.sync_failed = false;
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.status = PanelStatus::Error;
                panel.banner = Some(tool_load_error(&failure));
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    pub(super) fn finish_sync(
        &mut self,
        server: &str,
        epoch: u64,
        seq: u64,
        outcome: Result<ToolsDetail, Failure>,
        _failure_detail: &Failure,
    ) -> PanelDone {
        if self.fresh_panel(server, epoch, seq).is_none() {
            return PanelDone::Stale;
        }
        match outcome {
            Ok(detail) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.status = PanelStatus::Ready;
                panel.sync_failed = false;
                panel.notice = None;
                panel.diff = panel.diff_from_snapshot(&detail.tools);
                let tools = detail.tools.clone();
                panel.detail = Some(detail);
                panel.prune_run_states(&tools);
                reconcile_run_forms(&mut panel.run_forms, &tools);
                if let Some(AfterSync::Run { tool, failure, .. }) = panel.after_sync.take() {
                    match tools.iter().find(|row| row.name == tool) {
                        None => {
                            panel.run_states.remove(&tool);
                            panel.notice = Some(Notice::with("apps.tools.toolGone", "tool", tool));
                        }
                        Some(row) => {
                            let view = panel.run_states.entry(tool).or_default();
                            view.error = Some(tool_run_error(&failure, &row.mode));
                            view.fingerprint = row.fingerprint.clone();
                        }
                    }
                }
                panel.end_busy();
                PanelDone::Applied
            }
            Err(failure) if failure.unsupported() => PanelDone::LearnedUnsupported,
            Err(_failure) => {
                if !self.cap(Capability::ListTools) {
                    return PanelDone::Stale;
                }
                let panel = self.panel(server);
                panel.sync_failed = true;
                panel.notice = Some(Notice::new("apps.tools.syncFailed"));
                if let Some(AfterSync::Run {
                    tool,
                    failure,
                    mode,
                    fingerprint,
                }) = panel.after_sync.take()
                {
                    // Failed re-read: keep the ORIGINAL refusal wording;
                    // the panel reports the sync failure separately.
                    let view = panel.run_states.entry(tool).or_default();
                    view.error = Some(tool_run_error(&failure, &mode));
                    view.fingerprint = fingerprint;
                }
                panel.end_busy();
                PanelDone::Applied
            }
        }
    }

    fn panel_focus_inside(panel: &Panel, name: &str, key: &str) -> bool {
        key == panel_key(name)
            || key == status_key(name)
            || key == refresh_key(name)
            || key == retry_key(name)
            || key.starts_with(&format!("apps-tools-approve-{name}"))
            || key.starts_with(&format!("apps-tool-run-form-{name}-"))
            || key.starts_with(&format!("apps-tool-run-field-{name}-"))
            || panel.detail.as_ref().is_some_and(|detail| {
                detail.tools.iter().any(|tool| {
                    key == tool_toggle_key(name, &tool.name)
                        || key == tool_mode_key(name, &tool.name)
                        || key == format!("{}-trigger", tool_mode_key(name, &tool.name))
                        || key == run_open_key(name, &tool.name)
                        || key == run_submit_key(name, &tool.name)
                        || key == run_close_key(name, &tool.name)
                })
            })
    }

    /// The epoch reset when a server leaves `connected` (or vanishes).
    /// Focus inside the panel settles on the toggle (or the heading when
    /// the row is gone) — displaced only, never stealing.
    pub(super) fn reset_stale_panels(&mut self, tx: &mut Tx) {
        let names: Vec<String> = self.panels.keys().cloned().collect();
        for name in names {
            let still = self.data.as_ref().is_some_and(|data| {
                data.servers
                    .iter()
                    .any(|server| server.name == name && server.status == "connected")
            });
            if still {
                continue;
            }
            let focused = tx.focused().map(str::to_owned);
            let inside = self.panels.get(&name).is_some_and(|panel| {
                focused
                    .as_deref()
                    .is_some_and(|key| Self::panel_focus_inside(panel, &name, key))
            });
            if let Some(panel) = self.panels.get_mut(&name) {
                panel.reset();
            }
            if inside {
                let row_gone = !self
                    .data
                    .as_ref()
                    .is_some_and(|data| data.servers.iter().any(|s| s.name == name));
                tx.focus(
                    if row_gone {
                        HEADING.to_owned()
                    } else {
                        toggle_key(&name)
                    },
                    false,
                );
            }
        }
    }

    /// Resets every panel (the rows unmounted: load error / unavailable).
    pub(super) fn reset_all_panels(&mut self, tx: &mut Tx) {
        let names: Vec<String> = self.panels.keys().cloned().collect();
        for name in names {
            let focused = tx.focused().map(str::to_owned);
            let inside = self.panels.get(&name).is_some_and(|panel| {
                focused
                    .as_deref()
                    .is_some_and(|key| Self::panel_focus_inside(panel, &name, key))
            });
            if let Some(panel) = self.panels.get_mut(&name) {
                panel.reset();
            }
            if inside {
                tx.focus(HEADING, false);
            }
        }
    }

    pub(super) fn learn_tools_unsupported(&mut self, server: &str, tx: &mut Tx) {
        self.learn(Capability::ListTools);
        if let Some(panel) = self.panels.get_mut(server) {
            panel.reset();
        }
        settle(
            tx,
            &["apps-tools-panel-", "apps-tool-"],
            &format!("apps-server-status-{server}"),
        );
    }

    /// Parks focus on the panel status when a busy control was armed.
    pub(super) fn park_panel_focus(&self, server: &str, tx: &mut Tx) {
        if self
            .panel_ref(server)
            .is_some_and(|panel| panel.park.is_some())
        {
            tx.focus(status_key(server), false);
        }
    }

    /// End-of-action settle for a panel completion (browser driver).
    pub(super) fn settle_panel(&mut self, server: &str, tx: &mut Tx) {
        if let Some(panel) = self.panels.get_mut(server) {
            panel.settle(server, tx);
        }
    }
}
