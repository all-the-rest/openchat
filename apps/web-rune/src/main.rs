fn main() {
    if std::env::args().any(|arg| arg == "--settings") {
        openchat_rune::settings::run_settings();
    } else {
        openchat_rune::run_app();
    }
}
