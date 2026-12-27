//! Shared OpenChat primitives built on the pinned Rune Kit controls.
//!
//! Components keep no state: callers own labels, keys, state and handlers.

pub mod badge;
pub mod button;
pub mod card;
pub mod form_field;
pub mod notice;
pub mod page_header;
pub mod spinner;
pub mod tabs;
pub mod textarea;

pub use badge::{BadgeTone, badge};
pub use button::{ButtonVariant, button, link};
pub use card::card;
pub use form_field::form_field;
pub use notice::{NoticeTone, notice, notice_stack};
pub use page_header::page_header;
pub use spinner::{SpinnerSize, spinner};
pub use tabs::tabs;
pub use textarea::textarea;
