//! Shared OpenChat primitives built on the pinned Rune Kit controls.
//!
//! Components keep no state: callers own labels, keys, state and handlers.

pub mod badge;
pub mod button;
pub mod data_list;
pub mod dialog;
pub mod menu;
pub mod popover;
pub mod spinner;

pub use badge::{BadgeTone, badge};
pub use button::{ButtonVariant, button, link};
pub use data_list::data_list;
pub use dialog::{confirm_dialog, dialog};
pub use menu::{MenuItemSpec, menu};
pub use popover::popover;
pub use spinner::{SpinnerSize, spinner};
