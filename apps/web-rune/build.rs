//! Compiles `catalogs/` (converted from the Lingui PO sources by
//! `apps/web/scripts/rune-catalogs.ts`) into the Rust catalog module.
//!
//! The codegen also validates ICU MessageFormat at build time, so a broken
//! message fails here instead of rendering wrong at run time. Every locale is
//! embedded (the app ships two small catalogs): a wasm island cannot fetch a
//! lazy catalog, so `set_locale` would otherwise always fall back to English.

use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=catalogs");
    let out_dir = std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR");
    // `with_icu(true)`: a malformed ICU message fails the build.
    // `with_later(false)`: embed every locale instead of the browser-only
    // lazy blobs, so the islands can switch locale at run time.
    let options = rune_i18n::codegen::Options::new().with_icu(true).with_later(false);
    rune_i18n::codegen::generate_with(Path::new("catalogs"), Path::new(&out_dir), options)
        .expect("rune-i18n codegen over apps/web-rune/catalogs");
}
