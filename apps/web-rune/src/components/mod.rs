//! Shared OpenChat primitives built on the pinned Rune Kit controls.
//!
//! Components keep no state: callers own labels, keys, state and handlers.

pub mod badge;
pub mod button;
pub mod choice;
pub mod select;
pub mod spinner;
pub mod text_input;

pub use badge::{BadgeTone, badge};
pub use button::{ButtonVariant, button, link};
pub use choice::{checkbox, radio_group, switch};
pub use select::single_select;
pub use spinner::{SpinnerSize, spinner};
pub use text_input::text_input;
