fn main() {
    #[cfg(not(target_arch = "wasm32"))]
    openchat_rune::islands::google_setup_guide::run_google_setup_guide_review();
}
