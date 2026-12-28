fn main() {
    #[cfg(not(target_arch = "wasm32"))]
    openchat_rune::chat_screen::review::run();
}
