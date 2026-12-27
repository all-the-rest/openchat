//! Shared OpenChat form controls built on the pinned Rune Kit controls.

pub mod choice;
pub mod select;
pub mod text_input;

pub use choice::{checkbox, radio_group, switch};
pub use select::single_select;
pub use text_input::text_input;
