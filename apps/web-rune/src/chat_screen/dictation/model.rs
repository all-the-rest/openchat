use rune::rune_json::Value;
#[derive(Default, PartialEq, Eq, Clone, Copy, Debug)]
pub(super) enum Phase {
    #[default]
    Idle,
    Requesting,
    Recording,
    Stopping,
    Transcribing,
    Deleting,
    Error(&'static str),
}
#[derive(Clone, Copy)]
pub(super) enum Action {
    Toggle,
    Stop,
    Cancel,
    Retry,
    Dismiss,
    Forget,
    Accept,
    Server,
    Decline,
}
#[derive(Default, PartialEq, Eq, Clone, Copy, Debug)]
pub(super) enum Choice {
    #[default]
    None,
    Accepted,
    Declined,
    Server,
}
impl Choice {
    pub fn op(self) -> &'static str {
        match self {
            Self::None => "clear",
            Self::Accepted => "accepted",
            Self::Declined => "declined",
            Self::Server => "server",
        }
    }
}
pub(super) struct Config {
    pub local: bool,
    pub server: bool,
    pub seconds: u64,
    pub bytes: u64,
    pub total: u64,
}
pub(super) fn string<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or_default()
}
pub(super) fn flag(v: &Value, k: &str) -> Option<bool> {
    v.get(k)?.as_bool()
}
pub(super) fn number(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(Value::as_f64).unwrap_or_default() as u64
}
impl Config {
    pub fn parse(event: &Value) -> Option<Self> {
        let config = event.get("config")?;
        if !flag(config, "enabled")? {
            return None;
        }
        let available = |name| config.get(name).and_then(|v| flag(v, "available"));
        let local = available("local").unwrap_or(false);
        let positive = |key, default| match number(config, key) {
            0 => default,
            n => n,
        };
        Some(Self {
            local,
            server: available("server").unwrap_or(!local),
            seconds: positive("maxSeconds", 120),
            bytes: positive("maxBytes", 25 * 1024 * 1024),
            total: number(event, "total"),
        })
    }
    pub fn consent(&self, event: &Value) -> (Choice, bool) {
        let Some(record) = event.get("consent") else {
            return (Choice::None, false);
        };
        let choice = match string(record, "decision") {
            "accepted" => Choice::Accepted,
            "declined" => Choice::Declined,
            "server" => Choice::Server,
            _ => return (Choice::None, false),
        };
        let migrate = string(record, "version") != string(event, "version");
        let old = number(record, "totalBytes");
        if migrate && old > 0 && self.total.abs_diff(old) as f64 / old as f64 >= 0.1 {
            return (Choice::None, true);
        }
        (choice, migrate)
    }
}
pub(super) const EMPTY: &str = "dictation.error.empty";
const FAILED: &str = "dictation.error.failed";
const UNSUPPORTED: &str = "dictation.error.unsupported";
pub(super) fn capture_error(name: &str) -> &'static str {
    match name {
        "NotAllowedError" | "PermissionDeniedError" | "SecurityError" => {
            "dictation.error.permission"
        }
        "NotFoundError" | "DevicesNotFoundError" | "OverconstrainedError" => {
            "dictation.error.noDevice"
        }
        "NotSupportedError" => UNSUPPORTED,
        _ => FAILED,
    }
}
pub(super) fn server_error(code: &str, status: u64) -> &'static str {
    match code {
        "network" => "dictation.error.network",
        "unsupported_media_type" => UNSUPPORTED,
        "payload_too_large" => "dictation.error.tooLarge",
        "stt_unavailable" => "dictation.error.unavailable",
        "stt_timeout" => "dictation.error.timeout",
        "empty_transcript" => EMPTY,
        "stt_failed" => FAILED,
        _ => match status {
            413 => "dictation.error.tooLarge",
            415 => UNSUPPORTED,
            422 => EMPTY,
            503 => "dictation.error.unavailable",
            504 => "dictation.error.timeout",
            _ => FAILED,
        },
    }
}
pub(super) fn local_error(code: &str) -> &'static str {
    match code {
        "model_unavailable" => "dictation.error.modelUnavailable",
        "model_download_failed" => "dictation.error.modelDownloadFailed",
        "out_of_memory" => "dictation.error.outOfMemory",
        "unsupported" => UNSUPPORTED,
        "empty_transcript" => EMPTY,
        _ => FAILED,
    }
}
