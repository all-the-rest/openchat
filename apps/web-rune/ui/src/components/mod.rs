//! Shared OpenChat primitives built on the pinned Rune Kit controls.
//!
//! Components keep no state: callers own labels, keys, state and handlers.

pub mod badge;
pub mod button;
pub mod card;
pub mod choice;
pub mod data_list;
pub mod dialog;
pub mod form_field;
pub mod menu;
pub mod notice;
pub mod page_header;
pub mod popover;
pub mod select;
pub mod spinner;
pub mod tabs;
pub mod text_input;
pub mod textarea;

pub use badge::{BadgeTone, badge};
pub use button::{ButtonVariant, button, link};
pub use card::card;
pub use choice::{checkbox, radio_group, switch};
pub use data_list::data_list;
pub use dialog::{confirm_dialog, dialog};
pub use form_field::form_field;
pub use menu::{MenuItemSpec, menu};
pub use notice::{NoticeTone, notice, notice_stack};
pub use page_header::page_header;
pub use popover::popover;
pub use select::single_select;
pub use spinner::{SpinnerSize, spinner};
pub use tabs::tabs;
pub use text_input::text_input;
pub use textarea::textarea;
