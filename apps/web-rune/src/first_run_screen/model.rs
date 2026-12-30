use super::*;

pub(super) fn string<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
pub(super) fn rows<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v[k].as_array().unwrap_or_default()
}
pub(super) fn flag(v: &Value, k: &str) -> bool {
    v[k].as_bool() == Some(true)
}
fn pair(k: &str, v: &str) -> (String, Value) {
    (k.into(), Value::String(v.into()))
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Action {
    Load,
    Badges,
    Key,
    Start,
    Poll,
    Complete,
    Cancel,
    Verify,
    Info,
}
#[derive(Default, PartialEq, Eq)]
pub(super) enum Phase {
    #[default]
    Idle,
    Pending,
    Complete,
    Failed,
}
pub(super) struct Field {
    pub spec: Value,
    pub edit: TextEdit,
    pub value: Value,
}
impl Field {
    fn new(v: &Value) -> Self {
        let value = v["defaultValue"].clone();
        let edit = TextEdit::new(
            value
                .as_str()
                .map(str::to_owned)
                .or_else(|| value.as_f64().map(|n| n.to_string()))
                .unwrap_or_default(),
        );
        Self {
            spec: v.clone(),
            edit,
            value,
        }
    }
    pub fn key(&self) -> &str {
        string(&self.spec, "key")
    }
    pub fn change(&mut self) {
        let raw = &self.edit.text;
        self.value = match string(&self.spec, "type") {
            "number" | "integer" => raw
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite())
                .map(Value::Float)
                .unwrap_or_default(),
            _ if raw.is_empty() && !flag(&self.spec, "required") => Value::Null,
            _ => Value::String(raw.clone()),
        };
    }
    pub fn toggle(&mut self, choice: &str) {
        self.value = match string(&self.spec, "type") {
            "boolean" => Value::Bool(self.value.as_bool() != Some(true)),
            "multiselect" => Value::Array(
                rows(&self.spec, "options")
                    .iter()
                    .map(|o| o["value"].clone())
                    .filter(|v| {
                        self.value.as_array().unwrap_or_default().contains(v)
                            != (v.as_str() == Some(choice))
                    })
                    .collect(),
            ),
            _ if choice.is_empty() && !flag(&self.spec, "required") => Value::Null,
            _ => Value::String(choice.into()),
        };
    }
}
pub(super) struct Card {
    pub providers: Vec<Value>,
    pub loaded: bool,
    pub failed: bool,
    pub selection: Option<(usize, usize)>,
    pub key: TextEdit,
    pub code: TextEdit,
    pub fields: Vec<Field>,
    pub revision: u64,
    pub submitted: u64,
    pub busy: Option<Action>,
    pub notice: Option<String>,
    pub error: Option<String>,
    pub invalid: Option<String>,
    pub attempt: Value,
    pub phase: Phase,
}
impl Default for Card {
    fn default() -> Self {
        Self {
            providers: vec![],
            loaded: false,
            failed: false,
            selection: None,
            key: TextEdit::new("").secure(),
            code: TextEdit::new(""),
            fields: vec![],
            revision: 0,
            submitted: 0,
            busy: None,
            notice: None,
            error: None,
            invalid: None,
            attempt: Value::Null,
            phase: Phase::Idle,
        }
    }
}
impl Card {
    pub fn method(&self) -> Option<&Value> {
        let (p, m) = self.selection?;
        rows(self.providers.get(p)?, "methods").get(m)
    }
    pub fn reset_attempt(&mut self) {
        self.attempt = Value::Null;
        self.phase = Phase::Idle;
        self.code = TextEdit::new("");
    }
    pub fn seed(&mut self) {
        self.fields = self
            .method()
            .map(|m| {
                rows(m, "form")
                    .iter()
                    .filter(|f| !flag(f, "secret"))
                    .map(Field::new)
                    .collect()
            })
            .unwrap_or_default();
    }
    pub fn choose(&mut self, selection: Option<(usize, usize)>) {
        self.selection = selection;
        self.key = TextEdit::new("").secure();
        self.invalid = None;
        self.error = None;
        self.busy = None;
        self.reset_attempt();
        self.seed();
    }
    // Badge refresh may reorder providers. Never carry a draft (especially a
    // password) across a change in provider or method identity.
    pub fn replace_providers(&mut self, providers: Vec<Value>) {
        let same = self.selection.and_then(|(p, _)| {
            let method = self.method()?;
            let index = providers
                .iter()
                .position(|v| v["id"] == self.providers[p]["id"])?;
            let m = rows(&providers[index], "methods")
                .iter()
                .position(|v| v == method)?;
            Some((index, m))
        });
        self.providers = providers;
        self.selection = same;
        if self.method().is_none() {
            self.choose(
                self.providers
                    .iter()
                    .position(|v| !rows(v, "methods").is_empty())
                    .map(|p| (p, 0)),
            );
        }
    }
    pub fn error_target(&self) -> String {
        match self.invalid.as_deref() {
            Some("key") => "provider-key-input".into(),
            Some(k) => format!("provider-field-{k}"),
            None => "first-run-error".into(),
        }
    }
    pub fn request(&mut self, a: Action) -> Option<FetchRequest> {
        let get = |url: &str| {
            Some(FetchRequest {
                method: "GET".into(),
                url: url.into(),
                body: None,
            })
        };
        match a {
            Action::Load | Action::Badges => return get("/api/providers"),
            Action::Verify => return get("/api/providers/status"),
            Action::Info => return get("/api/info"),
            _ => {}
        }
        self.submitted = self.revision;
        let method = self.method()?;
        let provider = encode(string(&self.providers[self.selection?.0], "id"));
        let base = format!("/api/providers/{provider}/connect");
        let mut body = vec![];
        let mut verb = "POST";
        let url = if matches!(a, Action::Key | Action::Start) {
            if self.phase != Phase::Idle {
                return None;
            }
            let kind = string(method, "type");
            if a == Action::Key {
                if kind != "key" || self.key.text.is_empty() {
                    return None;
                }
                body.push(pair("key", &self.key.text));
            } else if kind != "oauth" {
                return None;
            }
            body.push(pair("methodID", string(method, "id")));
            body.push((
                "answer".into(),
                Value::Object(
                    self.fields
                        .iter()
                        .filter(|f| f.value != Value::Null)
                        .map(|f| (f.key().into(), f.value.clone()))
                        .collect(),
                ),
            ));
            format!("{base}/{kind}")
        } else {
            if self.phase != Phase::Pending {
                return None;
            }
            let path = format!("{base}/oauth/{}", encode(string(&self.attempt, "id")));
            match a {
                Action::Poll => return get(&path),
                Action::Cancel => {
                    verb = "DELETE";
                    path
                }
                Action::Complete => {
                    if flag(&self.attempt, "needsCode") {
                        let code = self.code.text.trim();
                        if code.is_empty() {
                            return None;
                        }
                        body.push(pair("code", code));
                    }
                    format!("{path}/complete")
                }
                _ => return None,
            }
        };
        Some(FetchRequest {
            method: verb.into(),
            url,
            body: Some(rune_json::to_string(&Value::Object(body)).ok()?),
        })
    }
}
pub(super) fn error(r: Option<&FetchResponse>) -> (String, Option<String>) {
    let v = r
        .and_then(|r| rune_json::parse_owned(&r.body).ok())
        .unwrap_or_default();
    let e = &v["error"];
    let mut invalid = None;
    let k = match string(e, "code") {
        "providers_unavailable" => "firstRun.error.catalogue",
        "provider_models_unavailable" => "firstRun.error.models",
        "provider_form_invalid" => {
            invalid = string(e, "message")
                .split_once('"')
                .and_then(|(_, s)| s.split_once('"'))
                .map(|(s, _)| s.to_owned());
            "firstRun.error.form"
        }
        "invalid_request" => "firstRun.error.form",
        "provider_method_unsupported" => "firstRun.error.unsupported",
        "provider_unknown" | "provider_method_unknown" => "firstRun.error.catalogEntry",
        "provider_attempt_unknown" => "firstRun.oauth.expired",
        "too_many_requests" => {
            if let Some(n) = r.and_then(|r| r.retry_after) {
                return (
                    i18n::format(
                        i18n::key("firstRun.error.throttledAfter"),
                        &[("seconds", i18n::Arg::Text(&n.to_string()))],
                    ),
                    None,
                );
            } else {
                "firstRun.error.throttled"
            }
        }
        "provider_connect_failed" | "provider_oauth_failed" => "firstRun.error.connect",
        _ => "firstRun.error.unknown",
    };
    (t(k).into(), invalid)
}
