//! Email card state (`EmailCard`, `EmailAccountForm`,
//! `EmailPolicyForm`). The card loads `GET /api/email` on mount: a 404
//! hides it for the deployment, other failures keep an honest error
//! with Retry. Saves/deletes/policy writes carry their own sequence
//! ticket; a successful mutation re-reads settings and then the apps
//! list (React's `refresh`). Secrets are write-only: on edit the secret
//! fields start empty and empty values are omitted from the PATCH body.
use super::*;
use rune::rune_json::Value;
use rune_kit::ComboboxState;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum EmailLoad {
    #[default]
    Loading,
    Ready,
    Error,
    Gone,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum EmailPanel {
    #[default]
    None,
    Account,
    Policy,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct AccountSnap {
    pub label: String,
    pub address: String,
    pub username: String,
    pub imap_host: String,
    pub imap_port: String,
    pub imap_secure: bool,
    pub smtp_host: String,
    pub smtp_port: String,
    pub smtp_secure: bool,
    pub auth_kind: String,
    pub password: String,
    pub access_token: String,
    pub refresh_token: String,
    pub client_id: String,
    pub client_secret: String,
    pub token_url: String,
    pub scope: String,
    pub drafts_folder: String,
    pub sent_folder: String,
    pub allow_delete: bool,
}

#[derive(Default)]
pub(super) struct AccountDraft {
    pub edit_id: Option<String>,
    pub initial_auth: String,
    pub label: TextEdit,
    pub address: TextEdit,
    pub username: TextEdit,
    pub imap_host: TextEdit,
    pub imap_port: TextEdit,
    pub imap_secure: bool,
    pub smtp_host: TextEdit,
    pub smtp_port: TextEdit,
    pub smtp_secure: bool,
    pub auth_kind: String,
    pub auth_combo: ComboboxState,
    pub password: TextEdit,
    pub access_token: TextEdit,
    pub refresh_token: TextEdit,
    pub token_url: TextEdit,
    pub client_id: TextEdit,
    pub client_secret: TextEdit,
    pub scope: TextEdit,
    pub drafts_folder: TextEdit,
    pub sent_folder: TextEdit,
    pub allow_delete: bool,
}
impl AccountDraft {
    pub(super) fn create() -> Self {
        Self {
            initial_auth: "password".into(),
            auth_kind: "password".into(),
            imap_port: TextEdit::new("993"),
            imap_secure: true,
            smtp_port: TextEdit::new("465"),
            smtp_secure: true,
            password: TextEdit::new("").secure(),
            access_token: TextEdit::new("").secure(),
            refresh_token: TextEdit::new("").secure(),
            client_secret: TextEdit::new("").secure(),
            ..Default::default()
        }
    }
    pub(super) fn edit(account: &MailAccount) -> Self {
        Self {
            edit_id: Some(account.id.clone()),
            initial_auth: account.auth_kind.clone(),
            label: TextEdit::new(account.label.clone()),
            address: TextEdit::new(account.address.clone()),
            username: TextEdit::new(account.username.clone()),
            imap_host: TextEdit::new(account.imap.host.clone()),
            imap_port: TextEdit::new(account.imap.port.to_string()),
            imap_secure: account.imap.secure,
            smtp_host: TextEdit::new(account.smtp.host.clone()),
            smtp_port: TextEdit::new(account.smtp.port.to_string()),
            smtp_secure: account.smtp.secure,
            auth_kind: account.auth_kind.clone(),
            password: TextEdit::new("").secure(),
            access_token: TextEdit::new("").secure(),
            refresh_token: TextEdit::new("").secure(),
            client_secret: TextEdit::new("").secure(),
            drafts_folder: TextEdit::new(account.drafts_folder.clone()),
            sent_folder: TextEdit::new(account.sent_folder.clone()),
            allow_delete: account.allow_delete,
            ..Default::default()
        }
    }
    pub(super) fn snapshot(&self) -> AccountSnap {
        AccountSnap {
            label: self.label.text.clone(),
            address: self.address.text.clone(),
            username: self.username.text.clone(),
            imap_host: self.imap_host.text.clone(),
            imap_port: self.imap_port.text.clone(),
            imap_secure: self.imap_secure,
            smtp_host: self.smtp_host.text.clone(),
            smtp_port: self.smtp_port.text.clone(),
            smtp_secure: self.smtp_secure,
            auth_kind: self.auth_kind.clone(),
            password: self.password.text.clone(),
            access_token: self.access_token.text.clone(),
            refresh_token: self.refresh_token.text.clone(),
            client_id: self.client_id.text.clone(),
            client_secret: self.client_secret.text.clone(),
            token_url: self.token_url.text.clone(),
            scope: self.scope.text.clone(),
            drafts_folder: self.drafts_folder.text.clone(),
            sent_folder: self.sent_folder.text.clone(),
            allow_delete: self.allow_delete,
        }
    }
    fn port_value(text: &str) -> Value {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Value::Int(0);
        }
        if let Ok(port) = trimmed.parse::<i64>() {
            return Value::Int(port);
        }
        if let Ok(port) = trimmed.parse::<f64>()
            && port.is_finite()
        {
            return if port.fract() == 0.0 && port.abs() <= i64::MAX as f64 {
                Value::Int(port as i64)
            } else {
                Value::Float(port)
            };
        }
        Value::Null
    }
    fn server_value(host: &TextEdit, port: &TextEdit, secure: bool) -> Value {
        Value::Object(vec![
            ("host".into(), Value::String(host.text.clone())),
            ("port".into(), Self::port_value(&port.text)),
            ("secure".into(), Value::Bool(secure)),
        ])
    }
    /// The create/update body exactly as `EmailAccountForm.submit`
    /// builds it: trimmed-empty optionals and empty secrets omitted,
    /// `authKind` only on create or when it changed.
    pub(super) fn body(&self) -> String {
        let mut fields: Vec<(String, Value)> = Vec::new();
        let mut push = |key: &str, value: Value| fields.push((key.into(), value));
        push("label", Value::String(self.label.text.clone()));
        push("address", Value::String(self.address.text.clone()));
        if !self.username.text.trim().is_empty() {
            push("username", Value::String(self.username.text.clone()));
        }
        push(
            "imap",
            Self::server_value(&self.imap_host, &self.imap_port, self.imap_secure),
        );
        push(
            "smtp",
            Self::server_value(&self.smtp_host, &self.smtp_port, self.smtp_secure),
        );
        if self.edit_id.is_none() || self.auth_kind != self.initial_auth {
            push("authKind", Value::String(self.auth_kind.clone()));
        }
        if !self.drafts_folder.text.trim().is_empty() {
            push(
                "draftsFolder",
                Value::String(self.drafts_folder.text.clone()),
            );
        }
        if !self.sent_folder.text.trim().is_empty() {
            push("sentFolder", Value::String(self.sent_folder.text.clone()));
        }
        push("allowDelete", Value::Bool(self.allow_delete));
        if self.auth_kind == "oauth2" {
            for (key, edit) in [
                ("accessToken", &self.access_token),
                ("refreshToken", &self.refresh_token),
                ("clientId", &self.client_id),
                ("clientSecret", &self.client_secret),
                ("tokenUrl", &self.token_url),
                ("scope", &self.scope),
            ] {
                if !edit.text.is_empty() {
                    push(key, Value::String(edit.text.clone()));
                }
            }
        } else if !self.password.text.is_empty() {
            push("password", Value::String(self.password.text.clone()));
        }
        rune_json::to_string(&Value::Object(fields)).unwrap_or_default()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct PolicySnap {
    pub allow: String,
    pub deny: String,
    pub lists: String,
    pub apply_to_drafts: bool,
    pub allow_self: bool,
}

#[derive(Default)]
pub(super) struct PolicyDraft {
    pub allow: TextEdit,
    pub deny: TextEdit,
    pub lists: TextEdit,
    pub apply_to_drafts: bool,
    pub allow_self: bool,
}
impl PolicyDraft {
    pub(super) fn from_policy(policy: &SenderPolicy) -> Self {
        Self {
            allow: TextEdit::new(format_rules(&policy.allow)),
            deny: TextEdit::new(format_rules(&policy.deny)),
            lists: TextEdit::new(format_lists(&policy.lists)),
            apply_to_drafts: policy.apply_to_drafts,
            allow_self: policy.allow_self,
        }
    }
    pub(super) fn snapshot(&self) -> PolicySnap {
        PolicySnap {
            allow: self.allow.text.clone(),
            deny: self.deny.text.clone(),
            lists: self.lists.text.clone(),
            apply_to_drafts: self.apply_to_drafts,
            allow_self: self.allow_self,
        }
    }
    pub(super) fn body(&self) -> String {
        let rules =
            |rules: Vec<EmailRule>| Value::Array(rules.iter().map(EmailRule::to_value).collect());
        rune_json::to_string(&Value::Object(vec![
            ("allow".into(), rules(parse_rules(&self.allow.text))),
            ("deny".into(), rules(parse_rules(&self.deny.text))),
            (
                "recipientLists".into(),
                Value::Object(
                    parse_lists(&self.lists.text)
                        .into_iter()
                        .map(|(name, members)| {
                            (
                                name,
                                Value::Array(members.into_iter().map(Value::String).collect()),
                            )
                        })
                        .collect(),
                ),
            ),
            ("applyToDrafts".into(), Value::Bool(self.apply_to_drafts)),
            ("allowSelf".into(), Value::Bool(self.allow_self)),
        ]))
        .unwrap_or_default()
    }
}

#[derive(Clone, Debug)]
pub(super) enum EmailActive {
    SaveAccount {
        edit_id: Option<String>,
        snap: AccountSnap,
    },
    Delete {
        id: String,
    },
    Policy {
        snap: PolicySnap,
    },
}

#[derive(Default)]
pub(super) struct EmailCard {
    pub load: EmailLoad,
    pub load_seq: u64,
    pub settings: Option<EmailSettings>,
    pub panel: EmailPanel,
    pub draft: AccountDraft,
    pub policy_draft: PolicyDraft,
    pub busy: bool,
    pub testing: HashSet<String>,
    pub tested: HashMap<String, EmailTest>,
    pub problem: Option<Notice>,
    pub notice: Option<Notice>,
    pub confirming: Option<String>,
    pub seq: u64,
    pub active: Option<EmailActive>,
    pub test_counter: u64,
    pub test_seqs: HashMap<String, u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum EmailDone {
    Stale,
    Applied,
    Refresh,
}

impl State {
    pub(super) fn begin_email_load(&mut self, show_loading: bool) -> Job {
        self.email.load_seq += 1;
        if show_loading {
            self.email.load = EmailLoad::Loading;
        }
        Job::EmailLoad(self.email.load_seq)
    }

    /// Applies a settings read; returns true when the card went `gone`
    /// (the caller settles focus on the heading from displaced focus).
    pub(super) fn finish_email_load(
        &mut self,
        seq: u64,
        outcome: Result<EmailSettings, Failure>,
    ) -> Option<bool> {
        if seq != self.email.load_seq {
            return None;
        }
        let gone = match outcome {
            Ok(settings) => {
                self.email.settings = Some(settings);
                self.email.load = EmailLoad::Ready;
                false
            }
            Err(failure) if failure.status == 404 => {
                self.email.load = EmailLoad::Gone;
                true
            }
            Err(_) => {
                self.email.load = EmailLoad::Error;
                false
            }
        };
        Some(gone)
    }

    pub(super) fn open_email_create(&mut self) {
        self.email.draft = AccountDraft::create();
        self.email.panel = EmailPanel::Account;
        self.email.problem = None;
    }
    pub(super) fn open_email_edit(&mut self, account: &MailAccount) {
        self.email.draft = AccountDraft::edit(account);
        self.email.panel = EmailPanel::Account;
        self.email.problem = None;
    }
    pub(super) fn open_email_policy(&mut self) {
        if let Some(settings) = &self.email.settings {
            self.email.policy_draft = PolicyDraft::from_policy(&settings.policy);
        }
        self.email.panel = EmailPanel::Policy;
        self.email.problem = None;
    }
    pub(super) fn cancel_email_panel(&mut self) {
        if self.email.busy {
            return;
        }
        self.email.panel = EmailPanel::None;
        self.email.problem = None;
        self.email.draft = AccountDraft::default();
    }
    pub(super) fn ask_email_delete(&mut self, id: &str) {
        self.email.confirming = Some(id.to_owned());
    }
    pub(super) fn cancel_email_delete(&mut self) {
        self.email.confirming = None;
    }

    fn begin_email_active(&mut self, active: EmailActive) -> u64 {
        self.email.seq += 1;
        self.email.busy = true;
        self.email.problem = None;
        self.email.active = Some(active);
        self.email.seq
    }

    pub(super) fn begin_email_account_save(&mut self) -> Option<Job> {
        if self.email.busy {
            return None;
        }
        let draft = &self.email.draft;
        let (edit_id, snap, body) = (draft.edit_id.clone(), draft.snapshot(), draft.body());
        let seq = self.begin_email_active(EmailActive::SaveAccount {
            edit_id: edit_id.clone(),
            snap,
        });
        Some(Job::EmailSave { seq, edit_id, body })
    }

    pub(super) fn finish_email_save(
        &mut self,
        seq: u64,
        outcome: Result<(), Failure>,
    ) -> EmailDone {
        let Some(EmailActive::SaveAccount { edit_id, snap }) = self.email.active.clone() else {
            return EmailDone::Stale;
        };
        if seq != self.email.seq {
            return EmailDone::Stale;
        }
        self.email.active = None;
        self.email.busy = false;
        match outcome {
            Ok(()) => {
                self.email.notice = Some(Notice::new("apps.email.saved"));
                // A stale success never erases newer typing: only the
                // draft this request was built from closes.
                if self.email.draft.snapshot() == snap && self.email.draft.edit_id == edit_id {
                    self.email.panel = EmailPanel::None;
                    self.email.draft = AccountDraft::default();
                }
                EmailDone::Refresh
            }
            Err(failure) => {
                self.email.problem = Some(email_error(&failure));
                EmailDone::Applied
            }
        }
    }

    pub(super) fn begin_email_delete(&mut self, id: &str) -> Option<Job> {
        if self.email.busy || self.email.confirming.as_deref() != Some(id) {
            return None;
        }
        let seq = self.begin_email_active(EmailActive::Delete { id: id.to_owned() });
        Some(Job::EmailDelete {
            seq,
            id: id.to_owned(),
        })
    }

    pub(super) fn finish_email_delete(
        &mut self,
        seq: u64,
        outcome: Result<(), Failure>,
    ) -> EmailDone {
        let Some(EmailActive::Delete { id }) = self.email.active.clone() else {
            return EmailDone::Stale;
        };
        if seq != self.email.seq {
            return EmailDone::Stale;
        }
        self.email.active = None;
        self.email.busy = false;
        match outcome {
            Ok(()) => {
                if self.email.confirming.as_deref() == Some(id.as_str()) {
                    self.email.confirming = None;
                }
                self.email.notice = Some(Notice::new("apps.email.deleted"));
                EmailDone::Refresh
            }
            Err(failure) => {
                self.email.problem = Some(email_error(&failure));
                EmailDone::Applied
            }
        }
    }

    pub(super) fn begin_email_policy_save(&mut self) -> Option<Job> {
        if self.email.busy {
            return None;
        }
        let (snap, body) = (
            self.email.policy_draft.snapshot(),
            self.email.policy_draft.body(),
        );
        let seq = self.begin_email_active(EmailActive::Policy { snap });
        Some(Job::EmailPolicy { seq, body })
    }

    pub(super) fn finish_email_policy(
        &mut self,
        seq: u64,
        outcome: Result<(), Failure>,
    ) -> EmailDone {
        let Some(EmailActive::Policy { snap }) = self.email.active.clone() else {
            return EmailDone::Stale;
        };
        if seq != self.email.seq {
            return EmailDone::Stale;
        }
        self.email.active = None;
        self.email.busy = false;
        match outcome {
            Ok(()) => {
                self.email.notice = Some(Notice::new("apps.email.policySaved"));
                if self.email.policy_draft.snapshot() == snap {
                    self.email.panel = EmailPanel::None;
                }
                EmailDone::Refresh
            }
            Err(failure) => {
                self.email.problem = Some(email_error(&failure));
                EmailDone::Applied
            }
        }
    }

    pub(super) fn begin_email_test(&mut self, id: &str) -> Option<Job> {
        if self.email.testing.contains(id) {
            return None;
        }
        self.email.test_counter += 1;
        let seq = self.email.test_counter;
        self.email.test_seqs.insert(id.to_owned(), seq);
        self.email.testing.insert(id.to_owned());
        self.email.problem = None;
        Some(Job::EmailTest {
            seq,
            id: id.to_owned(),
        })
    }

    pub(super) fn finish_email_test(
        &mut self,
        seq: u64,
        id: &str,
        outcome: Result<EmailTest, Failure>,
    ) -> bool {
        if self.email.test_seqs.get(id).copied() != Some(seq) {
            return false;
        }
        self.email.test_seqs.remove(id);
        self.email.testing.remove(id);
        match outcome {
            Ok(result) => {
                self.email.tested.insert(id.to_owned(), result);
            }
            Err(failure) => {
                self.email.problem = Some(email_error(&failure));
            }
        }
        true
    }
}
