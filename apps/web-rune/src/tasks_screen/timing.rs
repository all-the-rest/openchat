use super::*;
use create::{Form, Mode};
const MODES: [(Mode, &str, &str); 5] = [
    (Mode::After, "tasks-create-mode-after", "tasks.create.after"),
    (Mode::At, "tasks-create-mode-at", "tasks.create.at"),
    (Mode::Every, "tasks-create-mode-every", "tasks.create.every"),
    (Mode::Cron, "tasks-create-mode-cron", "tasks.create.cron"),
    (Mode::Event, "tasks-create-mode-event", "tasks.create.event"),
];
fn choose(s: &mut AppState, mode: Mode) {
    let f = &mut s.tasks.schedules.form;
    if f.mode == mode {
        return;
    }
    f.mode = mode;
    if mode == Mode::Event {
        events::servers(s);
    } else if matches!(f.discovery.servers_phase, Phase::Loading(_)) {
        f.discovery.servers_phase = Phase::Idle;
    }
}
pub(super) fn step(key: &rune::Key, index: usize, n: usize) -> Option<usize> {
    if n == 0 {
        return None;
    }
    match key {
        rune::Key::Down | rune::Key::Right => Some((index + 1) % n),
        rune::Key::Up | rune::Key::Left => Some((index + n - 1) % n),
        _ => None,
    }
}
pub(super) fn view(f: &Form, tokens: &Tokens) -> El {
    let mut el = col()
        .role("radiogroup")
        .label(t("tasks.create.timing"))
        .gap(4.)
        .child(line(tokens, t("tasks.create.timing")));
    for (i, (mode, id, k)) in MODES.into_iter().enumerate() {
        let selected = f.mode == mode;
        let item = rune_kit::RadioItem::new(t(k), selected)
            .key(id)
            .on_select_tx(move |s: &mut AppState, _| choose(s, mode))
            .build(&crate::kit_adapter::kit_from_tokens(tokens))
            .min_h(44.)
            .test_id(id)
            .tab_index(if selected { 0 } else { -1 })
            .on_key_preview(move |s: &mut AppState, ev: &rune::KeyEvent, tx: &mut Tx| {
                if let Some(next) = step(&ev.key, i, 5) {
                    let (mode, id, _) = MODES[next];
                    choose(s, mode);
                    tx.focus(id, true);
                    return true;
                }
                false
            });
        el = el.child(item);
        if selected {
            el = el.child(if mode == Mode::Event {
                events::view(f, tokens)
            } else {
                create::input(f, tokens, i + 1)
            });
        }
    }
    el
}
