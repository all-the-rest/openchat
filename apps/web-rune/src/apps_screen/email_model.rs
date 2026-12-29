//! Email wire models (`GET /api/email`, test answer) and the policy
//! text ⇄ contract helpers (`emailRules`). Parsing is fail-safe: a
//! malformed identity (empty/duplicate account id) or malformed server
//! endpoint fails the whole settings read; absent optionals fall back
//! the way the React renderers do. Secrets never appear in a summary and
//! are never read back here.
use super::*;
use rune::rune_json::Value;
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum EmailRule {
    Literal(String),
    Domain(String),
    Regex(String),
}
impl EmailRule {
    pub(super) fn to_value(&self) -> Value {
        match self {
            Self::Literal(text) => Value::String(text.clone()),
            Self::Domain(domain) => {
                Value::Object(vec![("domain".into(), Value::String(domain.clone()))])
            }
            Self::Regex(regex) => {
                Value::Object(vec![("regex".into(), Value::String(regex.clone()))])
            }
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct SenderPolicy {
    pub allow: Vec<EmailRule>,
    pub deny: Vec<EmailRule>,
    /// Named recipient lists in host order.
    pub lists: Vec<(String, Vec<String>)>,
    pub apply_to_drafts: bool,
    pub allow_self: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct MailServer {
    pub host: String,
    pub port: i64,
    pub secure: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct MailAccount {
    pub id: String,
    pub label: String,
    pub address: String,
    pub username: String,
    pub imap: MailServer,
    pub smtp: MailServer,
    pub auth_kind: String,
    pub drafts_folder: String,
    pub sent_folder: String,
    pub allow_delete: bool,
    pub has_secret: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct EmailSettings {
    pub accounts: Vec<MailAccount>,
    pub policy: SenderPolicy,
    pub active: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct EmailTest {
    pub ok: bool,
    pub code: String,
}

fn mail_server_from(value: Option<&Value>) -> Option<MailServer> {
    let value = value?;
    let host = value.get("host")?.as_str()?;
    if host.is_empty() {
        return None;
    }
    let port = match value.get("port") {
        Some(Value::Int(n)) => *n,
        Some(Value::Uint(n)) => i64::try_from(*n).ok()?,
        Some(Value::Float(n)) if n.fract() == 0.0 && n.is_finite() => *n as i64,
        _ => return None,
    };
    if !(1..=65535).contains(&port) {
        return None;
    }
    Some(MailServer {
        host: host.to_owned(),
        port,
        secure: value
            .get("secure")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

fn account_from(item: &Value) -> Option<MailAccount> {
    let id = item.get("id")?.as_str()?;
    if id.is_empty() {
        return None;
    }
    let auth_kind = item.get("authKind").and_then(Value::as_str).unwrap_or("");
    if !matches!(auth_kind, "password" | "oauth2") {
        return None;
    }
    Some(MailAccount {
        id: id.to_owned(),
        label: item
            .get("label")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        address: item
            .get("address")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        username: item
            .get("username")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        imap: mail_server_from(item.get("imap"))?,
        smtp: mail_server_from(item.get("smtp"))?,
        auth_kind: auth_kind.to_owned(),
        drafts_folder: item
            .get("draftsFolder")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        sent_folder: item
            .get("sentFolder")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        allow_delete: item
            .get("allowDelete")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        has_secret: item
            .get("hasSecret")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

fn rule_from(value: &Value) -> Option<EmailRule> {
    match value {
        Value::String(text) => Some(EmailRule::Literal(text.clone())),
        Value::Object(_) => {
            if let Some(domain) = value.get("domain").and_then(Value::as_str) {
                Some(EmailRule::Domain(domain.to_owned()))
            } else if let Some(regex) = value.get("regex").and_then(Value::as_str) {
                Some(EmailRule::Regex(regex.to_owned()))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn rules_from(value: Option<&Value>) -> Option<Vec<EmailRule>> {
    match value {
        None | Some(Value::Null) => Some(Vec::new()),
        Some(items) => items
            .as_array()?
            .iter()
            .map(rule_from)
            .collect::<Option<Vec<_>>>(),
    }
}

fn policy_from(value: Option<&Value>) -> Option<SenderPolicy> {
    let (apply_to_drafts, allow_self, lists) = match value {
        None | Some(Value::Null) => (false, false, Vec::new()),
        Some(policy) => {
            policy.as_object()?;
            let lists = match policy.get("recipientLists") {
                None | Some(Value::Null) => Vec::new(),
                Some(raw) => raw
                    .as_object()?
                    .iter()
                    .map(|(name, members)| {
                        let members = members
                            .as_array()?
                            .iter()
                            .map(|item| item.as_str().map(str::to_owned))
                            .collect::<Option<Vec<_>>>()?;
                        Some((name.clone(), members))
                    })
                    .collect::<Option<Vec<_>>>()?,
            };
            (
                policy
                    .get("applyToDrafts")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                policy
                    .get("allowSelf")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                lists,
            )
        }
    };
    Some(SenderPolicy {
        allow: rules_from(value.and_then(|policy| policy.get("allow")))?,
        deny: rules_from(value.and_then(|policy| policy.get("deny")))?,
        lists,
        apply_to_drafts,
        allow_self,
    })
}

/// Parses `GET /api/email` on a 2xx answer.
pub(super) fn email_settings_from(status: u16, body: &str) -> Option<EmailSettings> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    value.as_object()?;
    let mut seen = HashSet::new();
    let accounts = match value.get("accounts") {
        None => Vec::new(),
        Some(items) => items
            .as_array()?
            .iter()
            .map(|item| {
                let account = account_from(item)?;
                if !seen.insert(account.id.clone()) {
                    return None;
                }
                Some(account)
            })
            .collect::<Option<Vec<_>>>()?,
    };
    Some(EmailSettings {
        accounts,
        policy: policy_from(value.get("policy"))?,
        active: value
            .get("active")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

/// Parses one `POST /api/email/accounts/{id}/test` answer.
pub(super) fn email_test_from(status: u16, body: &str) -> Option<EmailTest> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    value.as_object()?;
    let ok = value.get("ok").and_then(Value::as_bool)?;
    let code = value
        .get("code")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_default();
    Some(EmailTest {
        ok,
        code: if code.is_empty() {
            "unsupported".into()
        } else {
            code
        },
    })
}

/// `parseRules`: one rule per line — literal, `@domain`, `domain: x`,
/// or `/regex/`.
pub(super) fn parse_rules(text: &str) -> Vec<EmailRule> {
    let mut rules = Vec::new();
    for raw in text.split('\n') {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if line.len() > 2 && line.starts_with('/') && line.ends_with('/') {
            rules.push(EmailRule::Regex(line[1..line.len() - 1].to_owned()));
        } else if let Some(domain) = line.strip_prefix('@') {
            rules.push(EmailRule::Domain(domain.to_owned()));
        } else if let Some(domain) = line.strip_prefix("domain:") {
            rules.push(EmailRule::Domain(domain.trim().to_owned()));
        } else {
            rules.push(EmailRule::Literal(line.to_owned()));
        }
    }
    rules
}

/// `formatRules`.
pub(super) fn format_rules(rules: &[EmailRule]) -> String {
    rules
        .iter()
        .map(|rule| match rule {
            EmailRule::Literal(text) => text.clone(),
            EmailRule::Domain(domain) => format!("@{domain}"),
            EmailRule::Regex(regex) => format!("/{regex}/"),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `parseLists`: one `name: address, address` per line; later lines win.
pub(super) fn parse_lists(text: &str) -> Vec<(String, Vec<String>)> {
    let mut lists: Vec<(String, Vec<String>)> = Vec::new();
    for raw in text.split('\n') {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        let Some(index) = line.find(':') else {
            continue;
        };
        if index == 0 {
            continue;
        }
        let name = line[..index].trim();
        if name.is_empty() {
            continue;
        }
        let members: Vec<String> = line[index + 1..]
            .split(',')
            .map(str::trim)
            .filter(|member| !member.is_empty())
            .map(str::to_owned)
            .collect();
        match lists.iter_mut().find(|(existing, _)| existing == name) {
            Some((_, slot)) => *slot = members,
            None => lists.push((name.to_owned(), members)),
        }
    }
    lists
}

/// `formatLists`.
pub(super) fn format_lists(lists: &[(String, Vec<String>)]) -> String {
    lists
        .iter()
        .map(|(name, members)| format!("{name}: {}", members.join(", ")))
        .collect::<Vec<_>>()
        .join("\n")
}

pub(super) fn email_account_path(id: &str) -> String {
    format!("/api/email/accounts/{}", encode(id))
}
