//! Custom-rule wire format and editor semantics, independent of the UI.
use rune::rune_json::{self, Value};
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Mode {
    #[default]
    Ask,
    Auto,
    ExplicitOnly,
    Handoff,
}

impl Mode {
    pub(super) const ALL: [Self; 4] = [Self::Ask, Self::Auto, Self::ExplicitOnly, Self::Handoff];

    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Auto => "auto",
            Self::ExplicitOnly => "explicit-only",
            Self::Handoff => "handoff",
        }
    }

    pub(super) fn label_key(self) -> &'static str {
        match self {
            Self::Ask => "settings.ruleModeAsk",
            Self::Auto => "settings.ruleModeAuto",
            Self::ExplicitOnly => "settings.ruleModeExplicitOnly",
            Self::Handoff => "settings.ruleModeHandoff",
        }
    }

    pub(super) fn hint_key(self) -> &'static str {
        match self {
            Self::Ask => "settings.ruleModeAskHint",
            Self::Auto => "settings.ruleModeAutoHint",
            Self::ExplicitOnly => "settings.ruleModeExplicitOnlyHint",
            Self::Handoff => "settings.ruleModeHandoffHint",
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Draft {
    pub(super) tool: String,
    pub(super) server: String,
    pub(super) resource: String,
    pub(super) mode: Mode,
    pub(super) note: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Field {
    Tool,
    Server,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct FieldError {
    pub(super) field: Field,
    pub(super) key: &'static str,
}

// ECMAScript trim and \s include BOM but exclude NEXT LINE.
fn whitespace(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}

pub(super) fn trim(text: &str) -> &str {
    text.trim_matches(whitespace)
}

fn summary(parts: [&str; 3]) -> String {
    parts
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}

impl Draft {
    pub(super) fn validate(&self) -> Option<FieldError> {
        let tool = trim(&self.tool);
        let server = trim(&self.server);
        let (field, key) = if tool.is_empty() {
            (
                Field::Tool,
                if server.is_empty() {
                    "settings.ruleToolRequired"
                } else {
                    "settings.ruleServerNeedsTool"
                },
            )
        } else if tool.contains(whitespace) {
            (Field::Tool, "settings.ruleToolInvalid")
        } else if server.contains(whitespace) {
            (Field::Server, "settings.ruleServerInvalid")
        } else {
            return None;
        };
        Some(FieldError { field, key })
    }

    pub(super) fn preview(&self) -> String {
        summary([trim(&self.server), trim(&self.tool), trim(&self.resource)])
    }

    /// Validate first to get a focus target. Never serialize an invalid draft.
    pub(super) fn write_body(&self, editing: bool) -> Option<String> {
        if self.validate().is_some() {
            return None;
        }
        let mut pattern = vec![("tool".into(), Value::String(trim(&self.tool).into()))];
        for (key, value) in [
            ("server", trim(&self.server)),
            ("resource", trim(&self.resource)),
        ] {
            if !value.is_empty() {
                pattern.push((key.into(), Value::String(value.into())));
            }
        }
        let mut fields = vec![
            ("actionPattern".into(), Value::Object(pattern)),
            ("mode".into(), Value::String(self.mode.as_str().into())),
        ];
        match trim(&self.note) {
            "" if editing => fields.push(("note".into(), Value::Null)),
            "" => {}
            note => fields.push(("note".into(), Value::String(note.into()))),
        }
        rune_json::to_string(&Value::Object(fields)).ok()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Rule {
    pub(super) id: String,
    pub(super) draft: Draft,
}

impl Rule {
    pub(super) fn summary(&self) -> String {
        let d = &self.draft;
        summary([&d.server, &d.tool, &d.resource])
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum RulesOutcome {
    Loaded(Vec<Rule>),
    Unsupported,
    Error,
}

fn optional(value: &Value, key: &str) -> Option<String> {
    match value.get(key) {
        Some(v) => Some(v.as_str()?.to_owned()),
        None => Some(String::new()),
    }
}

fn parse_rule(row: &Value) -> Option<Rule> {
    let id = row.get("id")?.as_str()?;
    if trim(id).is_empty() || matches!(id, "." | "..") {
        return None;
    }
    let pattern = row.get("actionPattern")?;
    if pattern.as_object().is_none() {
        return None;
    }
    let mode = row.get("mode")?.as_str()?;
    // Stored rows may be any shape Hans can normalize (empty or partial
    // patterns, whitespace tools, over-cap fields): they stay listed and
    // deletable, while `validate` and the write caps gate edits only.
    // Field types and the mode vocabulary remain strict.
    let draft = Draft {
        tool: optional(pattern, "tool")?,
        server: optional(pattern, "server")?,
        resource: optional(pattern, "resource")?,
        mode: Mode::ALL.into_iter().find(|m| m.as_str() == mode)?,
        note: optional(row, "note")?,
    };
    Some(Rule {
        id: id.into(),
        draft,
    })
}

pub(super) fn rules_from(status: u16, body: &str) -> RulesOutcome {
    use RulesOutcome::*;
    if status == 501 {
        return Unsupported;
    }
    let Ok(value) = rune_json::parse_owned(body) else {
        return Error;
    };
    if !(200..300).contains(&status) {
        return match value
            .get("error")
            .and_then(|e| e.get("code"))
            .and_then(Value::as_str)
        {
            Some("unsupported") => Unsupported,
            _ => Error,
        };
    }
    // Never present a partial policy list or ambiguous edit/delete targets.
    let Some(rows) = value.as_array() else {
        return Error;
    };
    let mut ids = HashSet::new();
    let mut rules = Vec::with_capacity(rows.len());
    for row in rows {
        let Some(rule) = parse_rule(row) else {
            return Error;
        };
        if !ids.insert(rule.id.clone()) {
            return Error;
        }
        rules.push(rule);
    }
    Loaded(rules)
}

#[cfg(test)]
#[path = "draft_tests.rs"]
mod tests;
