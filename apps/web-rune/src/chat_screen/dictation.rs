//! Native composer dictation. Audio, streams, Cache Storage and the worker
//! never cross this boundary. Only a final text result may edit the draft.
use super::{AppState, ChatLoadStatus, ChatState, route_matches_session};
use crate::i18n;
use rune::rune_json::Value;
use std::cell::Cell;

#[cfg(target_arch = "wasm32")]
pub(super) mod browser;
mod model;
#[cfg(test)]
mod tests;
mod view;
use model::*;
pub(crate) use view::{dialog, escape};
pub(super) use view::{feedback, mic, pill};

#[derive(Default)]
pub(super) struct Dictation {
    visit: Cell<u32>,
    seq: u32,
    config: Option<Config>,
    phase: Phase,
    choice: Choice,
    cached: bool,
    unsupported: bool,
    consent_hidden: bool,
    pending_insert: String,
    elapsed: u64,
    level: u8,
    progress: Option<(u64, u64, bool)>,
    limit: Option<&'static str>,
    retry_blob: bool,
    sending_local: bool,
    #[cfg(test)]
    commands: std::cell::RefCell<Vec<&'static str>>,
}

impl Drop for Dictation {
    fn drop(&mut self) {
        self.leave()
    }
}

impl Dictation {
    pub(super) fn leave(&self) {
        let visit = self.visit.replace(0);
        #[cfg(target_arch = "wasm32")]
        if visit != 0 {
            browser::dispose(visit)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = visit;
    }

    fn command(&self, op: &'static str) {
        if self.visit.get() == 0 {
            return;
        }
        #[cfg(target_arch = "wasm32")]
        if let Some(c) = &self.config {
            browser::command(
                self.visit.get(),
                self.seq,
                op,
                c.seconds as f64,
                c.bytes as f64,
                if op == "local" {
                    i18n::active_locale()
                } else {
                    ""
                },
            );
        }
        #[cfg(test)]
        self.commands.borrow_mut().push(op);
        #[cfg(not(any(test, target_arch = "wasm32")))]
        let _ = op;
    }
    fn enabled(&self) -> bool {
        self.visit.get() != 0 && self.config.is_some()
    }
    fn local(&self) -> bool {
        self.config.as_ref().is_some_and(|c| {
            c.local
                && self.choice != Choice::Declined
                && !(self.choice == Choice::Server && c.server)
        })
    }
    fn needs_consent(&self) -> bool {
        self.local()
            && !self.unsupported
            && !self.cached
            && self.choice != Choice::Accepted
            && self.phase != Phase::Deleting
    }
    fn ask(&self) -> bool {
        self.needs_consent() && !self.consent_hidden
    }
    fn choose(&mut self, choice: Choice) {
        self.choice = choice;
        self.progress = None;
        self.command(choice.op());
        if choice == Choice::Accepted {
            self.command("load")
        }
    }
    pub(super) fn reset(&mut self) {
        self.pending_insert.clear();
        self.cancel_capture();
    }
    fn cancel_capture(&mut self) {
        if !self.enabled() || self.phase == Phase::Deleting {
            return;
        }
        self.seq += 1;
        self.phase = Phase::Idle;
        self.progress = None;
        self.limit = None;
        self.retry_blob = false;
        self.command("cancel");
    }
    fn action(&mut self, action: Action) {
        use Action::*;
        use Phase::*;
        // Fail closed when the JS engine probe found no recorder: React
        // surfaces this only on attempt, Rune hides the mic instead.
        if !self.enabled() || self.unsupported || self.phase == Deleting {
            return;
        }
        if self.needs_consent() && self.consent_hidden && matches!(action, Toggle | Retry) {
            self.consent_hidden = false;
            return;
        }
        if self.ask() {
            match action {
                Accept => self.choose(Choice::Accepted),
                Server if self.config.as_ref().unwrap().server => self.choose(Choice::Server),
                Decline => self.choose(Choice::Declined),
                _ => {}
            }
            return;
        }
        match action {
            Cancel if matches!(self.phase, Requesting | Recording) => self.cancel_capture(),
            Toggle | Stop if self.phase == Recording => {
                self.phase = Stopping;
                self.command("stop");
            }
            Toggle | Stop if self.phase == Requesting => self.cancel_capture(),
            Retry if matches!(self.phase, Error(_)) && self.retry_blob => {
                self.seq += 1;
                self.send();
            }
            Toggle | Retry if matches!(self.phase, Idle | Error(_)) => {
                self.seq += 1;
                self.phase = Requesting;
                self.elapsed = 0;
                self.level = 0;
                self.limit = None;
                self.retry_blob = false;
                self.command("start")
            }
            Dismiss if matches!(self.phase, Error(_)) => {
                self.phase = Idle;
                self.discard();
            }
            Forget if self.local() => {
                self.cancel_capture();
                self.consent_hidden = false;
                self.phase = Deleting;
                self.command("forget");
            }
            Accept if !self.local() && self.config.as_ref().unwrap().local => {
                self.choose(Choice::Accepted)
            }
            _ => {}
        }
    }
    fn discard(&mut self) {
        self.retry_blob = false;
        self.command("discard");
    }
    fn send(&mut self) {
        self.phase = Phase::Transcribing;
        self.sending_local = self.local();
        if self.sending_local && !self.needs_consent() {
            self.command("local");
        } else if !self.sending_local && self.config.as_ref().is_some_and(|c| c.server) {
            self.command("upload");
        } else {
            self.discard();
            self.fail("dictation.error.unavailable");
        }
    }
    fn fail(&mut self, key: &'static str) {
        if key == EMPTY {
            self.discard()
        }
        self.phase = Phase::Error(key);
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn event(&mut self, event: &Value) -> Option<String> {
        use Phase::*;
        let code = string(event, "code");
        match string(event, "type") {
            "config" if self.config.is_none() => {
                let c = Config::parse(event)?;
                let (choice, migrate) = c.consent(event);
                self.config = Some(c);
                self.unsupported = flag(event, "unsupported") == Some(true);
                self.choice = choice;
                self.cached = flag(event, "cached").unwrap_or(false);
                if migrate {
                    self.command(choice.op())
                }
            }
            "forgot" if self.phase == Deleting => {
                self.phase = Idle;
                self.choice = Choice::None;
                self.cached = false;
            }
            "ready" => {
                self.progress = None;
                self.cached = true;
            }
            "loadFailed" => self.progress = None,
            "progress" if self.local() => {
                let total = number(event, "total");
                self.progress = Some((
                    number(event, "loaded"),
                    if total > 0 {
                        total
                    } else {
                        self.config.as_ref()?.total
                    },
                    flag(event, "resumed") == Some(true),
                ));
            }
            "recording" if self.phase == Requesting => self.phase = Recording,
            "tick" if self.phase == Recording => {
                self.elapsed = number(event, "ms");
                self.level = (event.get("level")?.as_f64()?.clamp(0., 1.) * 100.).round() as u8;
            }
            "cancel" => self.action(Action::Cancel),
            "release" if number(event, "ms") >= 350 => self.action(Action::Stop),
            "stopping" if matches!(self.phase, Recording | Stopping) => {
                self.phase = Stopping;
                self.limit = match string(event, "limit") {
                    "time" => Some("time"),
                    "size" => Some("size"),
                    _ => None,
                };
            }
            "captureError" if matches!(self.phase, Requesting | Recording | Stopping) => {
                self.fail(capture_error(code))
            }
            "captured" if matches!(self.phase, Recording | Stopping) => {
                if number(event, "bytes") == 0 {
                    self.fail(EMPTY)
                } else {
                    self.retry_blob = true;
                    self.send()
                }
            }
            "localError" if self.phase == Transcribing && self.sending_local => {
                self.progress = None;
                if self.config.as_ref()?.server {
                    self.choose(Choice::Server);
                    self.send()
                } else {
                    self.fail(local_error(code))
                }
            }
            "serverError" if self.phase == Transcribing && !self.sending_local => {
                self.fail(server_error(code, number(event, "status")))
            }
            "result" if self.phase == Transcribing => {
                let text = string(event, "text").trim();
                if text.is_empty() {
                    self.fail(EMPTY)
                } else {
                    self.discard();
                    self.phase = Idle;
                    return Some(text.to_owned());
                }
            }
            _ => {}
        }
        None
    }
}

impl ChatState {
    pub(crate) fn leave_dictation(&mut self) {
        self.composer.dictation = Dictation::default();
    }
    #[cfg(test)]
    pub(crate) fn recording_fixture(&mut self) {
        let d = &mut self.composer.dictation;
        d.visit.set(1);
        d.event(
            &rune::rune_json::parse_owned(r#"{"type":"config","config":{"enabled":true}}"#)
                .unwrap(),
        );
        d.action(Action::Toggle);
        d.event(&rune::rune_json::parse_owned(r#"{"type":"recording"}"#).unwrap());
    }
    fn mic(&self) -> &Dictation {
        &self.composer.dictation
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn receive(&mut self, visit: u32, event: &Value) -> bool {
        if visit == 0
            || self.mic().visit.get() != visit
            || event.get("seq").and_then(Value::as_f64) != Some(self.mic().seq as f64)
        {
            return false;
        }
        if let Some(text) = self.composer.dictation.event(event) {
            // The visit and seq were validated above. The queue lives only
            // until this composer resets or its owning visit is discarded.
            self.composer.dictation.pending_insert.push_str(&text);
            self.flush_dictation();
        }
        true
    }
    pub(super) fn insertion_ready(&self) -> bool {
        self.mic().enabled()
            && !self.mic().pending_insert.is_empty()
            && !self.composer.edit.is_composing()
    }
    pub(super) fn flush_dictation(&mut self) {
        if self.insertion_ready() {
            let text = std::mem::take(&mut self.composer.dictation.pending_insert);
            self.composer.edit.insert(&text);
            self.composer.blocked = false;
            self.composer.intent = None;
            self.park_draft();
        }
    }
}
fn visible(s: &AppState) -> bool {
    s.chat.status == ChatLoadStatus::Ready
        && s.chat.mic().enabled()
        && route_matches_session(s, &s.chat.session_id)
}
fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
pub(crate) fn announcement(s: &AppState) -> Option<String> {
    if !visible(s) || s.editor.visible(&s.route) {
        return None;
    }
    let d = s.chat.mic();
    let status = match d.phase {
        Phase::Recording => t("dictation.recording"),
        Phase::Requesting => t("dictation.requesting"),
        Phase::Transcribing | Phase::Stopping => t("dictation.transcribing"),
        Phase::Error(key) => t(key),
        _ => return None,
    };
    Some(match d.notice() {
        Some(n) => format!("{status} {n}"),
        None => status.into(),
    })
}
