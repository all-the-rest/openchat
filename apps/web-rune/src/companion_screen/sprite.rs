//! Static pet sprite rendering. React's `PetSprite` animates a CSS
//! background atlas (120 ms/frame, paused off-screen); the Rune surface
//! has no CSS-animation or background-position API (the appearance
//! screen records the same limitation for its pulse dot), so this port
//! pins the state-correct first frame (column 0, or the finished-frame
//! rule in `model::frame_for`) inside a clipped atlas image. The exact
//! frame walk is kept in `model::frame_at` for a future ticking surface.
use super::model::*;
use super::*;
use rune::{El, el};

/// Renders one pet's atlas cell for `state` at `size` points wide
/// (height follows the 192:208 cell aspect, like React).
pub(super) fn sprite(state: &AppState, pet_id: Option<&str>, pet_state: PetState, size: f32) -> El {
    let pets: &[crate::pets_screen::PetEntry] = match &state.companion.pets {
        PetsList::Ready(rows) => rows,
        _ => &[],
    };
    let (sheet, version) = sheet_for_pet(pet_id, pets);
    let frame = frame_for(pet_state, None, false, version, false);
    sprite_frame(&sheet, version, frame, size, "companion-sprite")
}

pub(super) fn sprite_frame(sheet: &str, version: u8, frame: Frame, size: f32, key: &str) -> El {
    let cell_h = size * 208.0 / 192.0;
    let atlas_w = size * 8.0;
    let atlas_h = cell_h * atlas_rows(version) as f32;
    el().key(key.to_owned())
        .size(size, cell_h)
        .min_w(size)
        .min_h(cell_h)
        .clip_rounded(0.)
        .a11y_hidden()
        .child(
            el().key(format!("{key}-sheet"))
                .size(atlas_w, atlas_h)
                .absolute(-(frame.col as f32) * size, -(frame.row as f32) * cell_h)
                .web_image(sheet.to_owned())
                .a11y_hidden(),
        )
}
