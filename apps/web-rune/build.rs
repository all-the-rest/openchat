//! Compiles `catalogs/` (converted from the Lingui PO sources by
//! `apps/web/scripts/rune-catalogs.ts`) into the Rust catalog module.
//!
//! The codegen also validates ICU MessageFormat at build time, so a broken
//! message fails here instead of rendering wrong at run time. Every locale is
//! embedded (the app ships two small catalogs): a wasm island cannot fetch a
//! lazy catalog, so `set_locale` would otherwise always fall back to English.

use std::{fs, path::Path};

fn main() {
    println!("cargo:rerun-if-changed=catalogs");
    // Directory mtimes are checked non-recursively; watch every staged
    // source file so a native-layer edit cannot be missed.
    for file in [
        "catalogs/locales.json",
        "catalogs/app/en.json",
        "catalogs/app/de.json",
        "catalogs/native/en.json",
        "catalogs/native/de.json",
    ] {
        println!("cargo:rerun-if-changed={file}");
    }
    let out_dir = std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR");
    // `with_icu(true)`: a malformed ICU message fails the build.
    // `with_later(false)`: embed every locale instead of the browser-only
    // lazy blobs, so the islands can switch locale at run time.
    let options = rune_i18n::codegen::Options::new()
        .with_icu(true)
        .with_later(false);
    // Keep the Lingui-generated manifest and app layer byte-identical.
    // Native-only copy lives in a second layer until the React cutover.
    let staged = Path::new(&out_dir).join("catalogs");
    let manifest = fs::read_to_string("catalogs/locales.json").unwrap();
    assert_eq!(manifest.matches("\"app\"").count(), 1);
    for layer in ["app", "native"] {
        fs::create_dir_all(staged.join(layer)).unwrap();
        for locale in ["en", "de"] {
            let file = format!("{layer}/{locale}.json");
            fs::copy(Path::new("catalogs").join(&file), staged.join(file)).unwrap();
        }
    }
    fs::write(
        staged.join("locales.json"),
        manifest.replace("\"app\"", "\"app\", \"native\""),
    )
    .unwrap();
    rune_i18n::codegen::generate_with(&staged, Path::new(&out_dir), options)
        .expect("rune-i18n codegen over apps/web-rune/catalogs");
}
