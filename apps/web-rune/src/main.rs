fn main() {
    if std::env::args().any(|arg| arg == "--settings") {
        openchat_rune::settings::run_settings();
    } else if std::env::args().any(|arg| arg == "--appearance") {
        openchat_rune::appearance::run_appearance();
    } else if std::env::args().any(|arg| arg == "--connectors") {
        openchat_rune::connectors::run_connectors();
    } else {
        openchat_rune::run_app();
    }
}
