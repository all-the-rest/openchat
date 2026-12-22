//! Compiles `catalogs/` (converted from the Lingui PO sources by
//! `apps/web/scripts/rune-catalogs.ts`) into the Rust catalog module.
//!
//! The codegen also validates ICU MessageFormat at build time, so a broken
//! message fails here instead of rendering wrong at run time. On the wasm
//! target only the source locale is embedded; the others load at run time.

use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=catalogs");
    let out_dir = std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR");
    // `with_icu(true)`: a malformed ICU message fails the build.
    let options = rune_i18n::codegen::Options::new().with_icu(true);
    rune_i18n::codegen::generate_with(Path::new("catalogs"), Path::new(&out_dir), options)
        .expect("rune-i18n codegen over apps/web-rune/catalogs");
}
