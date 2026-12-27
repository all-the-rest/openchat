//! OpenChat-sized Rune Kit spinner facade.

use rune::El;
use rune_kit::Spinner as KitSpinner;

use crate::theme::Tokens;

/// Spinner sizes corresponding to the React loading `xs`, `sm` and `md` uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpinnerSize {
    ExtraSmall,
    Small,
    Medium,
    Large,
}

impl SpinnerSize {
    const fn points(self) -> f32 {
        match self {
            Self::ExtraSmall => 16.0,
            Self::Small => 20.0,
            Self::Medium => 24.0,
            Self::Large => 32.0,
        }
    }
}

/// Builds a spinner tinted with OpenChat's secondary ink.
///
/// `essential` opts into continuing the motion while reduced motion is
/// enabled. Pass `false` for ordinary progress so reduced motion is respected;
/// pass `true` only when the continuing animation is essential feedback.
pub fn spinner(
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    size: SpinnerSize,
    key: impl Into<String>,
    essential: bool,
) -> El {
    let key = key.into();
    KitSpinner::new()
        .size(size.points())
        .color(tokens.text_secondary())
        .essential(essential)
        .build(kit)
        .key(key)
}

#[cfg(test)]
#[path = "spinner_tests.rs"]
mod tests;
