//! Shared OpenChat primitives built on the pinned Rune Kit controls.
//!
//! Components keep no state: callers own labels, keys, state and handlers.

pub mod badge;
pub mod button;
pub mod spinner;

pub use badge::{BadgeTone, badge};
pub use button::{ButtonVariant, button, link};
pub use spinner::{SpinnerSize, spinner};
