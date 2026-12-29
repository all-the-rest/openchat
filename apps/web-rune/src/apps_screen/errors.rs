//! Fixed-code error mapping of `apps/errors.ts` for the M3-6a scope
//! (page actions, admin create/delete/probe, Google actions). Only the
//! HTTP status and the stable BFF `code` pick the wording; upstream text
//! is never shown. `retryAfter` mirrors the bridge's parsed header.
//! The per-tool mappings land with M3-6b.
use super::*;
use rune::rune_json::Value;

/// One translatable message, resolved with the catalog at render time.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Notice {
    pub key: &'static str,
    pub var: Option<(&'static str, String)>,
}
impl Notice {
    pub(super) fn new(key: &'static str) -> Self {
        Self { key, var: None }
    }
    pub(super) fn with(key: &'static str, name: &'static str, value: impl Into<String>) -> Self {
        Self {
            key,
            var: Some((name, value.into())),
        }
    }
    pub(super) fn render(&self) -> String {
        match &self.var {
            Some((name, value)) => fmt(self.key, &[(*name, Arg::Text(value))]),
            None => t(self.key).to_owned(),
        }
    }
}

/// A failed fetch answer: status, stable code and Retry-After seconds.
/// A bridge/transport failure is status 0 (React's non-`ApiError` arm).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Failure {
    pub status: u16,
    pub code: Option<String>,
    pub retry_after: Option<u64>,
}
impl Failure {
    pub(super) fn network() -> Self {
        Self {
            status: 0,
            code: None,
            retry_after: None,
        }
    }
    pub(super) fn unsupported(&self) -> bool {
        self.status == 501 || self.code.as_deref() == Some("unsupported")
    }
    pub(super) fn forbidden(&self) -> bool {
        self.status == 403 || self.code.as_deref() == Some("forbidden")
    }
    pub(super) fn conflict(&self) -> bool {
        self.status == 409 || self.code.as_deref() == Some("conflict")
    }
    fn throttled(&self) -> Option<Notice> {
        if self.status == 429 || self.code.as_deref() == Some("too_many_requests") {
            Some(match self.retry_after {
                Some(seconds) => {
                    Notice::with("apps.error.throttledAfter", "seconds", seconds.to_string())
                }
                None => Notice::new("apps.error.throttled"),
            })
        } else {
            None
        }
    }
    fn session(&self) -> bool {
        self.status == 401
    }
}

/// `appActionError` (connect/disconnect transport failures).
pub(super) fn app_action_error(f: &Failure) -> Notice {
    if f.status == 0 {
        return Notice::new("apps.error.failed");
    }
    if f.session() {
        return Notice::new("apps.error.sessionExpired");
    }
    if let Some(notice) = f.throttled() {
        return notice;
    }
    if f.unsupported() {
        return Notice::new("apps.error.unsupported");
    }
    if f.status == 404 || matches!(f.code.as_deref(), Some("apps_unknown_server" | "not_found")) {
        return Notice::new("apps.error.unknownServer");
    }
    if f.status == 409 || f.code.as_deref() == Some("apps_disabled") {
        return Notice::new("apps.disabledNote");
    }
    if f.status == 502 || matches!(f.code.as_deref(), Some("apps_unavailable" | "unavailable")) {
        return Notice::new("apps.error.host");
    }
    Notice::new("apps.error.failed")
}

fn admin_error(f: &Failure, conflict_key: &'static str) -> Notice {
    if f.status == 0 {
        return Notice::new("apps.error.failed");
    }
    if f.session() {
        return Notice::new("apps.error.sessionExpired");
    }
    if let Some(notice) = f.throttled() {
        return notice;
    }
    if f.unsupported() {
        return Notice::new("apps.error.unsupported");
    }
    if f.status == 404 || f.code.as_deref() == Some("not_found") {
        return Notice::new("apps.error.unknownServer");
    }
    if f.conflict() {
        return Notice::new(conflict_key);
    }
    if f.status == 400 || matches!(f.code.as_deref(), Some("invalid" | "invalid_request")) {
        return Notice::new("apps.error.invalidServer");
    }
    if f.status == 502 || f.code.as_deref() == Some("unavailable") {
        return Notice::new("apps.error.host");
    }
    Notice::new("apps.error.failed")
}

/// Create failures: a 409 is a name that is already taken.
pub(super) fn create_server_error(f: &Failure) -> Notice {
    admin_error(f, "apps.error.nameExists")
}

/// Remove failures: a 409 means the host operator owns the configuration.
pub(super) fn remove_server_error(f: &Failure) -> Notice {
    admin_error(f, "apps.error.operatorManaged")
}

/// Probe/reconnect and Google-action transport failures.
pub(super) fn probe_action_error(f: &Failure) -> Notice {
    admin_error(f, "apps.error.failed")
}
pub(super) fn google_action_error(f: &Failure) -> Notice {
    admin_error(f, "apps.error.failed")
}

/// The success-side notice of a test/reconnect probe, keyed by the host's
/// result status (unknown words read as failed, like React).
pub(super) fn probe_notice(action: ServerAction, status: &str, label: &str) -> Notice {
    let key = match action {
        ServerAction::Test => match status {
            "ready" => "apps.action.testReady",
            "needs_auth" => "apps.action.testNeedsAuth",
            _ => "apps.action.testFailed",
        },
        ServerAction::Reconnect => match status {
            "ready" => "apps.action.reconnectDone",
            "needs_auth" => "apps.action.reconnectNeedsAuth",
            _ => "apps.action.reconnectFailed",
        },
        ServerAction::Connect => "apps.action.connectDone",
        ServerAction::Disconnect => "apps.action.disconnectDone",
    };
    Notice::with(key, "server", label.to_owned())
}

/// Maps a test-reply error word to a fixed local message; anything else
/// stays generic, so no upstream text reaches the dialog.
pub(super) fn probe_result_key(code: Option<&str>) -> &'static str {
    match code {
        Some("authentication_failed") => "apps.add.testFailedAuth",
        Some("timeout") => "apps.add.testFailedTimeout",
        Some("unavailable") => "apps.add.testFailedUnavailable",
        _ => "apps.add.testFailed",
    }
}

const CALLBACK_KEYS: [(&str, &str); 5] = [
    ("denied", "apps.google.errorDenied"),
    ("invalid", "apps.google.errorInvalid"),
    ("state_mismatch", "apps.google.errorStateMismatch"),
    ("unsupported", "apps.error.unsupported"),
    ("unavailable", "apps.google.errorUnavailable"),
];

/// The BFF callback redirect lands on `/apps?google=…&code=<fixed>`; an
/// unknown or forged code reads as the generic unavailable outcome.
pub(super) fn callback_key(code: Option<&str>) -> &'static str {
    code.and_then(|code| CALLBACK_KEYS.iter().find(|(word, _)| *word == code))
        .map_or("apps.google.errorUnavailable", |(_, key)| key)
}

fn tool_action_error(f: &Failure, conflict_key: &'static str) -> Notice {
    if f.status == 0 {
        return Notice::new("apps.error.failed");
    }
    if f.session() {
        return Notice::new("apps.error.sessionExpired");
    }
    if let Some(notice) = f.throttled() {
        return notice;
    }
    if f.unsupported() {
        return Notice::new("apps.error.unsupported");
    }
    if f.status == 404 || f.code.as_deref() == Some("not_found") {
        return Notice::new("apps.toolError.toolGone");
    }
    if f.status == 400 || matches!(f.code.as_deref(), Some("invalid" | "invalid_request")) {
        return Notice::new("apps.toolError.toolRejected");
    }
    if f.conflict() {
        return Notice::new(conflict_key);
    }
    if f.status == 502 || f.code.as_deref() == Some("unavailable") {
        return Notice::new("apps.error.host");
    }
    Notice::new("apps.error.failed")
}

/// Enable/disable failures: a 409 means the tool still awaits approval.
pub(super) fn tool_toggle_error(f: &Failure) -> Notice {
    tool_action_error(f, "apps.toolError.pendingEnable")
}
/// Permission-mode patch failures.
pub(super) fn tool_mode_error(f: &Failure) -> Notice {
    tool_action_error(f, "apps.toolError.policyConflict")
}
/// Approve failures.
pub(super) fn tool_approve_error(f: &Failure) -> Notice {
    tool_action_error(f, "apps.toolError.approveConflict")
}
/// Refresh failures share the per-tool mapping with the generic conflict key.
pub(super) fn tool_refresh_error(f: &Failure) -> Notice {
    tool_action_error(f, "apps.error.failed")
}
/// Tool-list load failures inside the panel (501 is learned separately).
pub(super) fn tool_load_error(f: &Failure) -> Notice {
    admin_error(f, "apps.error.failed")
}

/// Run failures, keyed by fixed code only; the blocked / needs-approval
/// wording comes from the tool's mode in the last host read.
pub(super) fn tool_run_error(f: &Failure, mode: &str) -> Notice {
    if f.status == 0 {
        return Notice::new("apps.error.failed");
    }
    if f.session() {
        return Notice::new("apps.error.sessionExpired");
    }
    if let Some(notice) = f.throttled() {
        return notice;
    }
    if f.unsupported() {
        return Notice::new("apps.error.unsupported");
    }
    if f.status == 404 || f.code.as_deref() == Some("not_found") {
        return Notice::new("apps.toolRun.unknown");
    }
    if f.conflict() {
        return Notice::new(match mode {
            "ask" => "apps.toolRun.needsApproval",
            "block" => "apps.toolRun.blocked",
            _ => "apps.toolRun.unavailable",
        });
    }
    if f.status == 400 || matches!(f.code.as_deref(), Some("invalid" | "invalid_request")) {
        return Notice::new("apps.toolRun.invalidArgs");
    }
    if f.status == 502 || f.code.as_deref() == Some("unavailable") {
        return Notice::new("apps.error.host");
    }
    Notice::new("apps.error.failed")
}

/// Email failures map by HTTP status only (`EmailCard.fail`): a transport
/// failure reads as unavailable; upstream text never crosses.
pub(super) fn email_error(f: &Failure) -> Notice {
    Notice::new(match f.status {
        401 => "apps.error.sessionExpired",
        429 => "apps.error.throttled",
        400 => "apps.email.errorInvalid",
        409 => "apps.email.errorLimit",
        _ => "apps.email.errorUnavailable",
    })
}

pub(super) fn failure_from(status: u16, body: &str, retry_after: Option<u64>) -> Failure {
    let code = rune_json::parse_owned(body)
        .ok()
        .as_ref()
        .and_then(|value| value.get("error"))
        .and_then(|error| error.get("code"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    Failure {
        status,
        code,
        retry_after,
    }
}
