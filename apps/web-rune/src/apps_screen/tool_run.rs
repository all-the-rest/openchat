//! Tool run-form logic (`toolRunFormLogic`): the honest schema slice this
//! page can enter (flat string/number/integer/boolean/enum fields, at most
//! 32), JS-compatible coercion/validation, and bounded result formatting
//! (4000 UTF-16 code units). Anything outside that slice is reported
//! unsupported instead of faking a form.
use super::*;
use rune::rune_json::Value;
use rune_kit::ComboboxState;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RunOutcome {
    pub text: String,
    pub truncated: bool,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct RunView {
    pub outcome: Option<RunOutcome>,
    pub error: Option<Notice>,
    pub fingerprint: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum RunFieldKind {
    Str,
    Number,
    Integer,
    Bool,
    Enum,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct RunField {
    pub name: String,
    pub kind: RunFieldKind,
    pub required: bool,
    pub options: Vec<String>,
    pub default_text: Option<String>,
    pub default_bool: Option<bool>,
}

const MAX_FIELDS: usize = 32;
const RESULT_LIMIT: usize = 4000;

fn parse_run_field(name: &str, spec: &Value, required: bool) -> Option<RunField> {
    let spec = spec.as_object()?;
    let get = |key: &str| spec.iter().find(|(k, _)| k == key).map(|(_, v)| v);
    if let Some(Value::Array(options)) = get("enum") {
        if options.is_empty() {
            return None;
        }
        let options: Option<Vec<String>> = options
            .iter()
            .map(|option| option.as_str().map(str::to_owned))
            .collect();
        let options = options?;
        let default = get("default")
            .and_then(Value::as_str)
            .filter(|text| options.iter().any(|option| option == text))
            .map(str::to_owned);
        return Some(RunField {
            name: name.into(),
            kind: RunFieldKind::Enum,
            required,
            options,
            default_text: default,
            default_bool: None,
        });
    }
    let ty = get("type").and_then(Value::as_str).unwrap_or_default();
    let base = |kind, default_text, default_bool| RunField {
        name: name.into(),
        kind,
        required,
        options: Vec::new(),
        default_text,
        default_bool,
    };
    match ty {
        "string" => Some(base(
            RunFieldKind::Str,
            get("default").and_then(Value::as_str).map(str::to_owned),
            None,
        )),
        "number" | "integer" => {
            let default = get("default").and_then(|value| match value {
                Value::Int(n) => Some(n.to_string()),
                Value::Uint(n) => Some(n.to_string()),
                Value::Float(n) if n.is_finite() => Some(js_number_text(*n)),
                _ => None,
            });
            Some(base(
                if ty == "number" {
                    RunFieldKind::Number
                } else {
                    RunFieldKind::Integer
                },
                default,
                None,
            ))
        }
        "boolean" => Some(base(
            RunFieldKind::Bool,
            None,
            get("default").and_then(Value::as_bool),
        )),
        _ => None,
    }
}

/// JS `String(number)` spelling for schema defaults (integer-valued
/// floats print without a fraction).
fn js_number_text(value: f64) -> String {
    if value == value.trunc() && value.abs() < 1e21 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    }
}

/// `parseToolRunForm`: `None` is the honest unsupported-schema outcome.
pub(super) fn parse_tool_run_form(schema: Option<&Value>) -> Option<Vec<RunField>> {
    let Some(schema) = schema else {
        return Some(Vec::new());
    };
    if matches!(schema, Value::Null) {
        return Some(Vec::new());
    }
    let schema = schema.as_object()?;
    let get = |key: &str| schema.iter().find(|(k, _)| k == key).map(|(_, v)| v);
    if get("_truncated") == Some(&Value::Bool(true)) {
        return None;
    }
    if get("allOf").is_some() || get("patternProperties").is_some() {
        return None;
    }
    let Some(properties) = get("properties") else {
        if let Some(additional) = get("additionalProperties")
            && *additional != Value::Bool(false)
        {
            return None;
        }
        return (get("type").and_then(Value::as_str) == Some("object")).then(Vec::new);
    };
    let properties = properties.as_object()?;
    if properties.len() > MAX_FIELDS {
        return None;
    }
    let required: Vec<String> = match get("required") {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|item| item.as_str().map(str::to_owned))
            .collect(),
        _ => Vec::new(),
    };
    if required
        .iter()
        .any(|name| !properties.iter().any(|(key, _)| key == name))
    {
        return None;
    }
    properties
        .iter()
        .map(|(name, spec)| parse_run_field(name, spec, required.iter().any(|r| r == name)))
        .collect()
}

/// Serialized schema text: the identity a run form binds to (with the
/// tool fingerprint), so a refreshed inventory can tell whether the
/// form the user typed into still describes the current tool.
pub(super) fn schema_text(schema: &Option<Value>) -> String {
    match schema {
        None => String::new(),
        Some(value) => rune_json::to_string(value).unwrap_or_default(),
    }
}

#[derive(Default)]
pub(super) struct RunForm {
    pub fields: Vec<RunField>,
    pub supported: bool,
    pub texts: HashMap<String, TextEdit>,
    pub bools: HashMap<String, Option<bool>>,
    pub combos: HashMap<String, ComboboxState>,
    pub errors: HashMap<String, Notice>,
    /// Tool identity captured at open: fingerprint + schema text.
    pub fingerprint: Option<String>,
    pub schema: String,
}
impl RunForm {
    pub(super) fn new(tool: &ToolPolicy) -> Self {
        let identity = (tool.fingerprint.clone(), schema_text(&tool.input_schema));
        match parse_tool_run_form(tool.input_schema.as_ref()) {
            None => Self {
                supported: false,
                fingerprint: identity.0,
                schema: identity.1,
                ..Default::default()
            },
            Some(fields) => {
                let mut form = RunForm {
                    fields,
                    supported: true,
                    fingerprint: identity.0,
                    schema: identity.1,
                    ..Default::default()
                };
                for field in &form.fields {
                    if field.kind == RunFieldKind::Bool {
                        form.bools.insert(field.name.clone(), field.default_bool);
                    } else {
                        form.texts.insert(
                            field.name.clone(),
                            TextEdit::new(field.default_text.clone().unwrap_or_default()),
                        );
                        if field.kind == RunFieldKind::Enum {
                            form.combos
                                .insert(field.name.clone(), ComboboxState::default());
                        }
                    }
                }
                form
            }
        }
    }
    pub(super) fn clear_error(&mut self, field: &str) {
        self.errors.remove(field);
    }
    /// Whether this form still describes `tool` (same fingerprint and
    /// schema it was opened from).
    pub(super) fn matches_tool(&self, tool: &ToolPolicy) -> bool {
        self.fingerprint == tool.fingerprint && self.schema == schema_text(&tool.input_schema)
    }
}

/// Drops run forms whose tool vanished or changed identity (fingerprint
/// or schema) under an inventory replacement; unchanged forms keep the
/// user's entered values. Called on every inventory replacement.
pub(super) fn reconcile_run_forms(forms: &mut HashMap<String, RunForm>, tools: &[ToolPolicy]) {
    forms.retain(|name, form| {
        tools
            .iter()
            .find(|tool| tool.name == *name)
            .is_some_and(|tool| form.matches_tool(tool))
    });
}

fn numeric_re(text: &str) -> bool {
    // ^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$
    let bytes = text.as_bytes();
    let mut i = 0;
    if matches!(bytes.first(), Some(b'+' | b'-')) {
        i = 1;
    }
    let start_digits = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - start_digits;
    let mut frac_digits = 0;
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let frac_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - frac_start;
    }
    if int_digits == 0 && frac_digits == 0 {
        return false;
    }
    if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        i += 1;
        if matches!(bytes.get(i), Some(b'+' | b'-')) {
            i += 1;
        }
        let exp_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == exp_start {
            return false;
        }
    }
    i == bytes.len()
}

enum Coerced {
    Present(Value),
    Absent,
    Error(Notice),
}

fn coerce_field(field: &RunField, form: &RunForm) -> Coerced {
    if field.kind == RunFieldKind::Bool {
        let raw = form.bools.get(&field.name).copied().flatten();
        if field.required || raw.is_some() {
            return Coerced::Present(Value::Bool(raw == Some(true)));
        }
        return Coerced::Absent;
    }
    let text = form
        .texts
        .get(&field.name)
        .map(|edit| edit.text.as_str())
        .unwrap_or("");
    if text.trim().is_empty() {
        return if field.required {
            Coerced::Error(Notice::with(
                "apps.toolRun.missingRequired",
                "field",
                field.name.clone(),
            ))
        } else {
            Coerced::Absent
        };
    }
    match field.kind {
        RunFieldKind::Number | RunFieldKind::Integer => {
            let trimmed = text.trim();
            let value: f64 = if numeric_re(trimmed) {
                trimmed.parse().unwrap_or(f64::NAN)
            } else {
                f64::NAN
            };
            if !value.is_finite() || (field.kind == RunFieldKind::Integer && value.fract() != 0.0) {
                return Coerced::Error(Notice::with(
                    "apps.toolRun.invalidNumber",
                    "field",
                    field.name.clone(),
                ));
            }
            Coerced::Present(number_value(value))
        }
        RunFieldKind::Enum => {
            if !field.options.iter().any(|option| option == text) {
                return Coerced::Error(Notice::with(
                    "apps.toolRun.invalidEnum",
                    "field",
                    field.name.clone(),
                ));
            }
            Coerced::Present(Value::String(text.to_owned()))
        }
        _ => Coerced::Present(Value::String(text.to_owned())),
    }
}

fn number_value(value: f64) -> Value {
    if value == value.trunc() && value.abs() <= i64::MAX as f64 {
        Value::Int(value as i64)
    } else {
        Value::Float(value)
    }
}

/// All per-field errors of one submit attempt, in field order.
pub(super) fn run_field_errors(form: &RunForm) -> Vec<(String, Notice)> {
    form.fields
        .iter()
        .filter_map(|field| match coerce_field(field, form) {
            Coerced::Error(notice) => Some((field.name.clone(), notice)),
            _ => None,
        })
        .collect()
}

/// Builds the `{"arguments":{...}}` run body; `None` when a field fails
/// (the submit handler surfaces the per-field errors first).
pub(super) fn run_body(form: &RunForm) -> Option<String> {
    let mut args: Vec<(String, Value)> = Vec::new();
    for field in &form.fields {
        match coerce_field(field, form) {
            Coerced::Present(value) => args.push((field.name.clone(), value)),
            Coerced::Absent => {}
            Coerced::Error(_) => return None,
        }
    }
    rune_json::to_string(&Value::Object(vec![(
        "arguments".into(),
        Value::Object(args),
    )]))
    .ok()
}

/// `formatToolRunResult`: strings pass through, anything else is pretty
/// JSON, cut at 4000 UTF-16 code units with a truncation flag.
pub(super) fn format_run_result(result: &Value) -> RunOutcome {
    let text = match result {
        Value::String(text) => text.clone(),
        other => other
            .to_string_pretty()
            .unwrap_or_else(|_| rune_json::to_string(other).unwrap_or_default()),
    };
    let units: Vec<u16> = text.encode_utf16().collect();
    if units.len() <= RESULT_LIMIT {
        RunOutcome {
            text,
            truncated: false,
        }
    } else {
        RunOutcome {
            text: String::from_utf16_lossy(&units[..RESULT_LIMIT]),
            truncated: true,
        }
    }
}
