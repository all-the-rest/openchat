//! The add-server dialog state machine (`AddServerDialog`): open/close,
//! validated create with the draft-snapshot credential discipline, and
//! the created phase (tools preview plus the test -> connect -> refresh
//! -> tools chain). Completions carry the dialog generation ticket.
use super::*;
use servers::{CreateDone, CreatedTestNext, TestPhase, ToolsState};

impl State {
    // -- add dialog --------------------------------------------------------
    pub(super) fn open_add(&mut self, opener: String) {
        let seq = self.add.seq + 1;
        self.add = AddDialog {
            seq,
            opener: Some(opener),
            auth_value: TextEdit::new("").secure(),
            ..Default::default()
        };
        self.add.open = true;
    }

    /// Closes unless a request runs (React Escape/Cancel discipline).
    /// Returns the opener to restore focus to.
    pub(super) fn close_add(&mut self) -> Option<String> {
        if self.add.busy() {
            return None;
        }
        let opener = self.add.opener.take();
        let seq = self.add.seq + 1;
        self.add = AddDialog {
            seq,
            auth_value: TextEdit::new("").secure(),
            ..Default::default()
        };
        opener
    }

    /// Clear one field's error as it is edited (React `clearError`).
    pub(super) fn clear_error(&mut self, field: usize) {
        self.add.errors[field] = None;
    }

    /// Validates and fires the create. On validation failure returns the
    /// first field's input key for the caller to focus.
    pub(super) fn submit_add(&mut self) -> Result<Option<Job>, &'static str> {
        if !self.cap(Capability::Create) {
            return Ok(None);
        }
        let (name, description, url, mode, header_name, auth_value) = {
            let add = &self.add;
            if add.creating || !add.ack {
                return Ok(None);
            }
            (
                add.name.text.clone(),
                add.description.text.clone(),
                add.url.text.clone(),
                add.auth_mode,
                add.header_name.text.clone(),
                add.auth_value.text.clone(),
            )
        };
        let errors =
            validation::validate(&name, &description, &url, mode, &header_name, &auth_value);
        self.add.errors = errors;
        if let Some(index) = errors.iter().position(Option::is_some) {
            return Err(validation::FIELDS[index]);
        }
        let Some(body) =
            validation::create_body(&name, &description, &url, mode, &header_name, &auth_value)
        else {
            return Ok(None);
        };
        self.bump_recheck();
        let add = &mut self.add;
        add.submitted = Some(add.snapshot());
        add.creating = true;
        add.server_error = None;
        Ok(Some(Job::CreateServer { seq: add.seq, body }))
    }

    /// Create answer. The credential is dropped on success and failure
    /// alike (React's finally), but only when it still holds the
    /// submitted value: newer typing is never erased by a stale answer.
    pub(super) fn finish_create(
        &mut self,
        seq: u64,
        outcome: Result<Created, Failure>,
    ) -> CreateDone {
        if seq != self.add.seq || !self.add.open || self.add.created.is_some() || !self.add.creating
        {
            return CreateDone::Stale;
        }
        self.add.creating = false;
        let submitted = self.add.submitted.take();
        if submitted
            .as_ref()
            .is_none_or(|snap| snap.fields[4] == self.add.auth_value.text)
        {
            self.add.auth_value = TextEdit::new("").secure();
        }
        match outcome {
            Ok(created) => {
                self.add.created = Some(created.clone());
                self.add.server_error = None;
                CreateDone::Created(created.name)
            }
            Err(failure) => {
                if failure.unsupported() {
                    self.learn(Capability::Create);
                }
                self.add.server_error = Some(create_server_error(&failure));
                CreateDone::Failed
            }
        }
    }

    /// (Re)loads the created-phase tools preview. With no listTools
    /// capability the fallback probe names (or unavailable) apply
    /// synchronously and no job fires.
    pub(super) fn begin_tools(&mut self, fallback: Vec<String>) -> Option<Job> {
        let name = self.add.created.as_ref()?.name.clone();
        self.add.tools_seq += 1;
        let seq = self.add.tools_seq;
        if !self.cap(Capability::ListTools) {
            self.apply_tools_fallback(fallback);
            self.finish_test_step(false);
            return None;
        }
        self.add.tools_state = ToolsState::Loading;
        Some(Job::CreatedTools {
            seq,
            dialog_gen: self.add.seq,
            name,
            fallback,
        })
    }

    fn apply_tools_fallback(&mut self, fallback: Vec<String>) {
        if fallback.is_empty() {
            self.add.tools_state = ToolsState::Unavailable;
            self.add.tools = Vec::new();
        } else {
            self.add.tools = fallback
                .into_iter()
                .map(|name| ToolPreview {
                    name,
                    classification: "unknown".into(),
                })
                .collect();
            self.add.tools_state = ToolsState::Ready;
        }
    }

    pub(super) fn finish_tools(
        &mut self,
        seq: u64,
        dialog_gen: u64,
        name: &str,
        fallback: Vec<String>,
        outcome: Result<Vec<ToolPreview>, Failure>,
    ) -> bool {
        // The ticket binds the dialog opening (dialog_gen) and the created
        // server: a late preview for server A must never render under
        // server B's dialog — nor withdraw the tools capability for a
        // dialog that never asked it.
        let current = self
            .add
            .created
            .as_ref()
            .map_or(false, |created| created.name == name);
        if seq != self.add.tools_seq
            || dialog_gen != self.add.seq
            || !current
            || !self.add.open
            || self.add.created.is_none()
        {
            return false;
        }
        let add = &mut self.add;
        match outcome {
            Ok(items) => {
                let rows = if items.is_empty() {
                    fallback
                        .iter()
                        .map(|name| ToolPreview {
                            name: name.clone(),
                            classification: "unknown".into(),
                        })
                        .collect::<Vec<_>>()
                } else {
                    items
                };
                let count = rows.len();
                add.tools = rows;
                add.tools_state = ToolsState::Ready;
                add.status_text = Some(fmt(
                    "apps.add.toolsLoaded",
                    &[("count", Arg::Int(count as i64))],
                ));
            }
            Err(failure) => {
                if !fallback.is_empty() {
                    self.apply_tools_fallback(fallback.clone());
                    let count = self.add.tools.len();
                    self.add.status_text = Some(fmt(
                        "apps.add.toolsLoaded",
                        &[("count", Arg::Int(count as i64))],
                    ));
                    if failure.unsupported() {
                        self.add.tools_unsupported = true;
                        self.learn(Capability::ListTools);
                    }
                } else if failure.unsupported() {
                    self.add.tools_unsupported = true;
                    self.add.tools_state = ToolsState::Unavailable;
                    self.learn(Capability::ListTools);
                } else {
                    self.add.tools_state = ToolsState::Failed;
                }
            }
        }
        self.finish_test_step(true);
        true
    }

    /// The final created-test announcement lands last in the shared live
    /// region (React: `testReady` after the tools reload).
    fn finish_test_step(&mut self, _via_tools: bool) {
        if self.add.phase != TestPhase::AwaitingTools || !self.add.testing {
            return;
        }
        self.add.testing = false;
        self.add.phase = TestPhase::Idle;
        if self.add.refreshed_ok {
            self.add.status_text = Some(t("apps.add.testReady").into());
        } else {
            self.add.test_error = Some(Notice::new("apps.error.host"));
        }
    }

    pub(super) fn begin_created_test(&mut self) -> Option<Job> {
        let name = self.add.created.as_ref()?.name.clone();
        if self.add.testing {
            return None;
        }
        self.bump_recheck();
        self.add.test_seq += 1;
        self.add.testing = true;
        self.add.test_failure = None;
        self.add.test_error = None;
        self.add.phase = TestPhase::AwaitingTest;
        Some(Job::CreatedTest {
            seq: self.add.test_seq,
            name,
        })
    }

    /// Test answer: a non-ready probe refreshes and finishes; a ready
    /// probe connects next.
    pub(super) fn finish_created_test(
        &mut self,
        seq: u64,
        outcome: Result<Probe, Failure>,
    ) -> CreatedTestNext {
        if seq != self.add.test_seq || !self.add.open || self.add.phase != TestPhase::AwaitingTest {
            return CreatedTestNext::Stale;
        }
        match outcome {
            Ok(probe) if probe.status == "ready" => {
                self.add.probe_tools = probe.tools;
                self.add.phase = TestPhase::AwaitingConnect;
                let name = self.add.created.as_ref().map(|c| c.name.clone());
                match name {
                    Some(name) => CreatedTestNext::Connect(name),
                    None => {
                        self.add.testing = false;
                        self.add.phase = TestPhase::Idle;
                        CreatedTestNext::Done
                    }
                }
            }
            Ok(probe) => {
                self.add.test_failure = Some(t(probe_result_key(probe.error.as_deref())).into());
                self.add.phase = TestPhase::RefreshAfterFailure;
                CreatedTestNext::Refresh
            }
            Err(failure) => {
                self.add.testing = false;
                self.add.phase = TestPhase::Idle;
                if failure.unsupported() {
                    self.add.test_unsupported = true;
                    self.learn(Capability::Test);
                } else {
                    self.add.test_error = Some(probe_action_error(&failure));
                }
                CreatedTestNext::Done
            }
        }
    }

    /// Connect-after-probe answer: both branches refresh the parent list;
    /// success then reloads the tools preview.
    pub(super) fn finish_created_connect(
        &mut self,
        seq: u64,
        outcome: Result<(), Failure>,
    ) -> CreatedTestNext {
        if seq != self.add.test_seq
            || !self.add.open
            || self.add.phase != TestPhase::AwaitingConnect
        {
            return CreatedTestNext::Stale;
        }
        match outcome {
            Ok(()) => {
                self.add.phase = TestPhase::RefreshAfterConnect;
                CreatedTestNext::Refresh
            }
            Err(failure) => {
                if failure.unsupported() {
                    self.add.test_unsupported = true;
                    self.learn(Capability::Test);
                } else {
                    self.add.test_error = Some(probe_action_error(&failure));
                }
                self.add.phase = TestPhase::RefreshAfterFailure;
                CreatedTestNext::Refresh
            }
        }
    }

    /// The created-phase refresh landed: finish, or reload tools and
    /// announce last. Returns the tools job when one fires.
    pub(super) fn after_created_refresh(&mut self, ok: bool) -> Option<Job> {
        if !self.add.testing {
            return None;
        }
        self.add.refreshed_ok = ok;
        match self.add.phase {
            TestPhase::RefreshAfterFailure => {
                self.add.testing = false;
                self.add.phase = TestPhase::Idle;
                None
            }
            TestPhase::RefreshAfterConnect => {
                self.add.phase = TestPhase::AwaitingTools;
                let fallback = self.add.probe_tools.clone();
                self.begin_tools(fallback)
            }
            _ => None,
        }
    }
}
