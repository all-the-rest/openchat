//! Protected-shell command palette and keyboard reference.
use crate::{
    app::AppState,
    app_router::{Route, SettingsSection},
    chat_screen, history, i18n,
    islands::palette_icon::PaletteIconKind as Icon,
    search_screen::{GroupState, Source, Status, model},
};
use rune::{Key, KeyEvent, TextEdit, Tx};

#[cfg(target_arch = "wasm32")]
mod browser;
mod view;
pub(crate) use view::{shell, status};
#[cfg(test)]
mod tests;

fn t(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
pub(crate) fn protected(route: &Route) -> bool {
    match route {
        Route::Login | Route::AcceptInvite | Route::SharedChat(_) => false,
        #[cfg(debug_assertions)]
        Route::DevPreview(_) => false,
        _ => true,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Overlay {
    Commands,
    Help,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Shortcut {
    Toggle(Overlay),
    New,
}
fn shortcut(e: &KeyEvent, typing: bool) -> Option<Shortcut> {
    let m = e.mods;
    let key = match &e.key {
        Key::Command(c) => *c,
        Key::Text(s) if s.len() == 1 => s.chars().next()?,
        _ => return None,
    }
    .to_ascii_lowercase();
    if m.cmd || m.ctrl || m.logo || matches!(e.key, Key::Command(_)) {
        match key {
            'k' => Some(Shortcut::Toggle(Overlay::Commands)),
            '/' => Some(Shortcut::Toggle(Overlay::Help)),
            _ => None,
        }
    } else {
        (key == 'n' && m.shift && !m.alt && !typing).then_some(Shortcut::New)
    }
}

#[derive(Default)]
pub(crate) struct State {
    open: Option<Overlay>,
    opener: Option<(String, String)>,
    visit: u64,
    seq: u64,
    query: TextEdit,
    status: Status,
    hits: Vec<Item>,
    selection: std::cell::RefCell<Option<(Vec<(String, bool)>, String)>>,
    dark: std::cell::Cell<bool>,
    attempted: bool,
    pub(crate) notice: Option<&'static str>,
}

impl State {
    pub(crate) fn reset(&mut self) {
        *self = Self {
            visit: self.visit + 1,
            ..Default::default()
        };
    }
    fn active<'a>(&self, items: &'a [Item]) -> Option<&'a Item> {
        // The rendered order also depends on external history, role and
        // transcript updates. Forget a mismatched selection permanently,
        // even if an earlier order reappears before another key is pressed.
        let mut selection = self.selection.borrow_mut();
        if let Some((order, id)) = selection.as_ref() {
            if *order == signature(items) {
                return items.iter().find(|i| i.id == *id && !i.disabled);
            }
            *selection = None;
        }
        items.iter().find(|i| !i.disabled)
    }
    fn select(&mut self, items: &[Item], id: &str, tx: &mut Tx) {
        if items.iter().any(|i| i.id == id && !i.disabled) {
            *self.selection.get_mut() = Some((signature(items), id.into()));
            tx.scroll_into_view(option_key(id));
        }
    }
    fn edit(&mut self) {
        self.seq += 1;
        self.hits.clear();
        self.status = if self.query.text.trim().is_empty() {
            Status::Idle
        } else {
            Status::Loading
        };
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn pending(&self, ticket: (u64, u64)) -> bool {
        self.open == Some(Overlay::Commands)
            && self.status == Status::Loading
            && ticket == (self.visit, self.seq)
    }
    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish(&mut self, ticket: (u64, u64), body: Option<&str>) -> bool {
        if !self.pending(ticket) {
            return false;
        }
        let Some(response) = body.and_then(model::normalize) else {
            self.status = Status::Error;
            return true;
        };
        self.status = Status::Ready;
        self.hits = response
            .groups
            .into_iter()
            .find(|g| g.source == Source::Chats && g.state == GroupState::Ok)
            .into_iter()
            .flat_map(|g| g.hits)
            .filter_map(|h| Some((h.session_id?, h.title, h.snippet)))
            .filter(|(id, _, _)| !matches!(id.as_str(), "." | ".."))
            .enumerate()
            .map(|(index, (id, title, snippet))| {
                chat(format!("chat-{id}-{index}"), id, title, snippet)
            })
            .collect();
        true
    }
}

#[derive(Clone, PartialEq, Eq)]
enum Action {
    New,
    Go(Route),
    Theme,
    Language,
    Copy,
}
#[derive(Clone)]
struct Item {
    id: String,
    icon: Icon,
    label: String,
    hint: Option<String>,
    disabled: bool,
    action: Action,
}
impl Item {
    fn chat(&self) -> bool {
        matches!(self.action, Action::Go(Route::Chat { .. }))
    }
}
fn signature(items: &[Item]) -> Vec<(String, bool)> {
    items.iter().map(|i| (i.id.clone(), i.disabled)).collect()
}
fn option_key(id: &str) -> String {
    format!("palette-option-{id}")
}
fn chat(id: String, session_id: String, title: String, hint: Option<String>) -> Item {
    Item {
        id,
        label: if title.is_empty() {
            t("session.untitled").into()
        } else {
            title
        },
        icon: Icon::Search,
        hint,
        disabled: false,
        action: Action::Go(Route::Chat {
            session_id,
            message_id: None,
        }),
    }
}
fn answer(s: &AppState) -> Option<String> {
    if !chat_screen::route_matches_session(s, &s.chat.session_id) {
        return None;
    }
    let last = s
        .chat
        .messages
        .iter()
        .rev()
        .find(|m| m.role == chat_screen::Role::Assistant)?;
    let value = chat_screen::message_text(last).trim().to_owned();
    (!value.is_empty()).then_some(value)
}
fn items(s: &AppState, dark: bool) -> Vec<Item> {
    let mut list = Vec::new();
    let mut add = |id: &str, icon, label: &str, action| {
        list.push(Item {
            id: id.into(),
            icon,
            label: label.into(),
            action,
            disabled: false,
            hint: None,
        })
    };
    add(
        "new-chat",
        Icon::Plus,
        t("palette.action.newChat"),
        Action::New,
    );
    add(
        "go-chat",
        Icon::Search,
        t("palette.action.chat"),
        Action::Go(Route::Home),
    );
    add(
        "go-settings",
        Icon::Settings,
        t("palette.action.settings"),
        Action::Go(Route::Settings(SettingsSection::Index)),
    );
    for section in crate::settings_screen::visible_sections(s.settings.role.as_deref()) {
        if section.section != SettingsSection::Index {
            add(
                &format!("settings-{}", section.segment),
                Icon::Settings,
                t(section.label_key),
                Action::Go(Route::Settings(section.section)),
            );
        }
    }
    add(
        "go-apps",
        Icon::Apps,
        t("palette.action.apps"),
        Action::Go(Route::Apps),
    );
    add(
        "go-library",
        Icon::Artifacts,
        t("palette.action.library"),
        Action::Go(Route::Library),
    );
    add(
        "toggle-theme",
        Icon::Sun,
        t(if dark {
            "theme.toggleToLight"
        } else {
            "theme.toggleToDark"
        }),
        Action::Theme,
    );
    let language = t(if s.locale() == "en" {
        "language.de"
    } else {
        "language.en"
    });
    add(
        "switch-language",
        Icon::ChevronDown,
        &i18n::format(
            i18n::key("palette.action.language"),
            &[("language", i18n::Arg::Text(language))],
        ),
        Action::Language,
    );
    let disabled = answer(s).is_none();
    list.push(Item {
        id: "copy-answer".into(),
        icon: Icon::Copy,
        label: t("palette.action.copyAnswer").into(),
        disabled,
        hint: disabled.then(|| t("palette.copyUnavailable").into()),
        action: Action::Copy,
    });
    let query = s.palette.query.text.trim().to_lowercase();
    if query.is_empty() {
        let mut recent: Vec<_> = s
            .history
            .rows
            .iter()
            .chain(&s.history.companion_recents)
            .collect();
        recent.sort_by(|a, b| b.updated.total_cmp(&a.updated));
        list.extend(recent.into_iter().take(6).map(|r| {
            chat(
                format!("recent-{}", r.id),
                r.id.clone(),
                r.title.clone(),
                None,
            )
        }));
    } else {
        list.retain(|i| i.label.to_lowercase().contains(&query));
        list.extend(s.palette.hits.iter().cloned());
    }
    list
}

fn toggle(s: &mut AppState, tx: &mut Tx, target: Overlay) {
    if s.palette.open == Some(target) {
        close(s, tx);
        return;
    }
    let opener = if s.palette.open.is_some() {
        s.palette.opener.take()
    } else {
        tx.focused().map(|key| {
            (
                tx.focused_path()
                    .and_then(|p| p.rsplit_once('/'))
                    .map_or("", |p| p.0)
                    .into(),
                key.into(),
            )
        })
    };
    s.history.narrow_open = false;
    s.settings.drawer_open = false;
    s.palette.reset();
    s.palette.open = Some(target);
    s.palette.opener = opener;
    tx.focus(
        if target == Overlay::Commands {
            "palette-input"
        } else {
            "shortcuts-help-close"
        },
        false,
    );
    #[cfg(target_arch = "wasm32")]
    if target == Overlay::Commands {
        browser::role(s);
    }
}
fn close(s: &mut AppState, tx: &mut Tx) {
    if tx.focus_within("command-palette") || tx.focus_within("shortcuts-help") {
        match s.palette.opener.take() {
            Some((scope, key)) if !scope.is_empty() => tx.focus_in_path(scope, key, false),
            Some((_, key)) => tx.focus(key, false),
            None => tx.focus("palette-open", false),
        }
    }
    s.palette.reset();
}
fn create(s: &mut AppState) {
    history::mutation::spawn(s, history::mutation::MutationAction::Create);
}
#[cfg(test)]
pub(crate) fn finish_test_copy(s: &mut AppState, tx: &mut Tx, ok: bool) {
    let session = s.chat.session_id.clone();
    assert!(settle_copy(s, tx, s.palette.visit, &session, ok));
}
#[cfg(any(test, target_arch = "wasm32"))]
fn settle_copy(s: &mut AppState, tx: &mut Tx, visit: u64, session: &str, ok: bool) -> bool {
    if s.palette.visit != visit
        || s.palette.open != Some(Overlay::Commands)
        || s.chat.session_id != session
        || !chat_screen::route_matches_session(s, session)
    {
        return false;
    }
    close(s, tx);
    s.palette.notice = Some(if ok {
        "palette.copied"
    } else {
        "palette.copyFailed"
    });
    true
}
fn run(s: &mut AppState, tx: &mut Tx, id: &str, dark: bool) {
    if s.palette.open != Some(Overlay::Commands) {
        return;
    }
    let Some(item) = items(s, dark)
        .into_iter()
        .find(|i| i.id == id && !i.disabled)
    else {
        return;
    };
    match item.action {
        Action::New => {
            s.palette.attempted = true;
            create(s);
            return;
        }
        Action::Go(route) => {
            close(s, tx);
            let path = crate::app_router::path_for_route(&route);
            if tx.push_url(&path).is_ok() {
                #[cfg(target_arch = "wasm32")]
                crate::app::apply_url_change(s, &path, tx);
                #[cfg(not(target_arch = "wasm32"))]
                {
                    let previous = s.route.clone();
                    s.apply_url(&path);
                    crate::app::arrival_focus(s, tx, &previous);
                }
            }
            return;
        }
        Action::Theme => {
            crate::appearance_screen::apply_theme_value(s, if dark { "light" } else { "dark" })
        }
        Action::Language => crate::appearance_screen::apply_locale_value(
            s,
            if s.locale() == "en" { "de" } else { "en" },
        ),
        Action::Copy => {
            #[cfg(target_arch = "wasm32")]
            if let Some(value) = answer(s) {
                browser::copy(s, value);
            }
            return;
        }
    }
    close(s, tx)
}

pub(crate) fn capture(s: &mut AppState, e: &KeyEvent, tx: &mut Tx) -> bool {
    if !protected(&s.route) {
        return false;
    }
    match shortcut(e, tx.text_focused()) {
        Some(Shortcut::Toggle(target)) => toggle(s, tx, target),
        Some(Shortcut::New) => {
            if s.palette.open.is_some() {
                close(s, tx)
            }
            s.history.narrow_open = false;
            create(s);
        }
        None if e.key == Key::Escape && s.palette.open.is_some() => close(s, tx),
        None => return false,
    }
    true
}
fn input_key(s: &mut AppState, e: &KeyEvent, tx: &mut Tx, dark: bool) -> bool {
    if !tx.focus_within("palette-input") {
        return false;
    }
    let list = items(s, dark);
    let current = s.palette.active(&list);
    let enabled: Vec<_> = list.iter().filter(|i| !i.disabled).collect();
    let n = enabled.len();
    let index = current
        .and_then(|item| enabled.iter().position(|i| i.id == item.id))
        .unwrap_or_default();
    let next = match e.key {
        Key::Enter => {
            let Some(item) = current else { return false };
            run(s, tx, &item.id, dark);
            return true;
        }
        Key::Home => 0,
        Key::End => n.saturating_sub(1),
        Key::Down => (index + 1) % n.max(1),
        Key::Up => (index + n).saturating_sub(1) % n.max(1),
        _ => return false,
    };
    if let Some(item) = enabled.get(next) {
        s.palette.select(&list, &item.id, tx)
    }
    true
}

fn edit(s: &mut AppState, tx: &mut Tx) {
    s.palette.edit();
    reveal(s, tx);
    #[cfg(target_arch = "wasm32")]
    if s.palette.status == Status::Loading {
        browser::debounce(s)
    }
}
fn reveal(s: &AppState, tx: &mut Tx) {
    if let Some(item) = s.palette.active(&items(s, s.palette.dark.get())) {
        tx.scroll_into_view(option_key(&item.id))
    }
}
