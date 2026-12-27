//! Labelled form-field wrapper for caller-built non-text controls.

use rune::El;
use rune_kit::Field as KitField;

use crate::theme::Tokens;

/// Wraps an arbitrary control in Rune Kit's labelled field semantics.
///
/// `prefix` and `suffix` are visible help text. A non-blank `error` replaces
/// the suffix, attaches to the control's accessible description, and uses the
/// kit's assertive validation live region.
pub fn form_field(
    _tokens: &Tokens,
    kit: &rune_kit::Kit,
    label: impl Into<String>,
    control: El,
    prefix: Option<String>,
    suffix: Option<String>,
    error: Option<String>,
    key: impl Into<String>,
) -> El {
    let key = key.into();
    let mut field = KitField::new().label(label).control(control);
    if let Some(prefix) = prefix {
        field = field.prefix(prefix);
    }
    if let Some(suffix) = suffix {
        field = field.suffix(suffix);
    }
    if let Some(error) = error {
        field = field.error(error);
    }
    field.build(kit).key(key)
}

#[cfg(test)]
#[path = "form_field_tests.rs"]
mod tests;
