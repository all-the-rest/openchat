fn main() {
    #[cfg(not(target_arch = "wasm32"))]
    openchat_rune::islands::connectors::run_connectors();
}
