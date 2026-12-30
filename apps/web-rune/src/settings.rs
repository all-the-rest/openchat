//! The Settings index as a Rune island (#165): the read-only server status
//! and the section navigation. Navigation is reported to the React shell as a
//! `navigate` event; the route stays React-owned until parity is proven.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, text};
use rune_i18n::Key;

use crate::i18n;
use crate::theme::Tokens;

/// One settings destination: the route segment and its catalog label.
pub struct Section {
    pub id: &'static str,
    pub label: Key,
}

/// The sections of the index, in display order. `Key`s are const, so a
/// missing catalog entry is a compile error.
pub const SECTIONS: &[Section] = &[
    Section { id: "overview", label: i18n::key("settings.navOverview") },
    Section { id: "models", label: i18n::key("settings.navModels") },
    Section { id: "agents", label: i18n::key("settings.navAgents") },
    Section { id: "appearance", label: i18n::key("settings.navAppearance") },
    Section { id: "data", label: i18n::key("settings.navData") },
    Section { id: "connectors", label: i18n::key("settings.navConnectors") },
    Section { id: "notifications", label: i18n::key("notifications.title") },
];

/// Typed props from the React host.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsProps {
    pub version: String,
    pub host_reachable: bool,
    pub dictation: bool,
    pub documents: bool,
    /// The section the shell is currently on.
    pub section: String,
}

impl Default for SettingsProps {
    fn default() -> Self {
        Self {
            version: String::new(),
            host_reachable: false,
            dictation: false,
            documents: false,
            section: "overview".into(),
        }
    }
}

fn flag(value: &Value, name: &str) -> bool {
    value.get(name).and_then(Value::as_bool).unwrap_or(false)
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<SettingsProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("settings props must be a JSON object".into());
    }
    Ok(SettingsProps {
        version: value
            .get("version")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        host_reachable: flag(&value, "hostReachable"),
        dictation: flag(&value, "dictation"),
        documents: flag(&value, "documents"),
        section: value
            .get("section")
            .and_then(Value::as_str)
            .unwrap_or("overview")
            .to_owned(),
    })
}

/// Island state: the props plus the row the user activated.
pub struct SettingsState {
    pub props: SettingsProps,
    pub selected: usize,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl SettingsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: SettingsProps) -> Self {
        let selected = section_index(&props.section);
        Self { props, selected, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SettingsProps) -> Self {
        let selected = section_index(&props.section);
        Self { props, selected }
    }

    /// Selects a section and tells the React shell where to navigate.
    pub fn select(&mut self, index: usize) {
        let Some(section) = SECTIONS.get(index) else { return };
        self.selected = index;
        self.props.section = section.id.to_owned();
        #[cfg(target_arch = "wasm32")]
        {
            let payload = Value::Object(vec![(
                "path".into(),
                Value::String(format!("/settings/{}", section.id)),
            )]);
            crate::events::emit_action_event(
                &self.host,
                "openchat-settings-change",
                "navigate",
                payload,
            )
            .ok();
        }
    }
}

fn section_index(id: &str) -> usize {
    SECTIONS.iter().position(|s| s.id == id).unwrap_or(0)
}

#[cfg(target_arch = "wasm32")]
/// Applies host props and forces a redraw (see `appearance::apply_props`).
pub(crate) fn apply_props(state: &mut SettingsState, props: SettingsProps, tx: &mut rune::Tx) {
    state.selected = section_index(&props.section);
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn availability(t: &Tokens, enabled: bool) -> El {
    let (label, color) = if enabled {
        (i18n::text(i18n::key("settings.available")), t.success())
    } else {
        (i18n::text(i18n::key("settings.unavailable")), t.text_muted())
    };
    text(label).font(type_::BODY).color(color)
}

fn status_row(
    t: &Tokens,
    key: &str,
    test_id: &str,
    label: Key,
    value: El,
) -> El {
    el()
        .key(key)
        .test_id(test_id)
        .w_full()
        .gap(8.0)
        .py(4.0)
        .child(text(i18n::text(label)).font(type_::BODY).color(t.text_secondary()))
        .child(value)
}

fn nav(state: &SettingsState, t: &Tokens) -> El {
    let mut list = col()
        .key("settings-nav")
        .role("navigation")
        .label(i18n::text(i18n::key("settings.title")))
        .w_full()
        .gap(4.0);
    for (index, section) in SECTIONS.iter().enumerate() {
        let selected = index == state.selected;
        list = list.child(
            el()
                .key(format!("nav-{}", section.id))
                .role("button")
                .label(i18n::text(section.label))
                .test_id(&format!("settings-nav-{}", section.id))
                .focusable(true)
                .press_on_return()
                .w_full()
                .px(12.0)
                .py(8.0)
                .radius(8.0)
                .fill(if selected { t.bg_selected() } else { t.bg_surface() })
                .on_press(move |s: &mut SettingsState, _tx: &mut rune::Tx| s.select(index))
                .child(
                    text(i18n::text(section.label))
                        .font(type_::LABEL)
                        .color(t.text_primary()),
                ),
        );
    }
    list
}

fn server_status(state: &SettingsState, t: &Tokens) -> El {
    let p = &state.props;
    let version = if p.version.is_empty() {
        i18n::text(i18n::key("settings.unavailable")).to_owned()
    } else {
        p.version.clone()
    };
    col()
        .key("server-status")
        .w_full()
        .gap(8.0)
        .child(
            text(i18n::text(i18n::key("settings.serverStatus")))
                .key("server-status-title")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(status_row(
            t,
            "status-version-row",
            "status-version",
            i18n::key("settings.version"),
            text(version).font(type_::BODY).color(t.text_primary()),
        ))
        .child(status_row(
            t,
            "status-host-row",
            "status-host",
            i18n::key("settings.hostReachable"),
            availability(t, p.host_reachable),
        ))
        .child(status_row(
            t,
            "status-dictation-row",
            "status-dictation",
            i18n::key("settings.dictation"),
            availability(t, p.dictation),
        ))
        .child(status_row(
            t,
            "status-documents-row",
            "status-documents",
            i18n::key("settings.documents"),
            availability(t, p.documents),
        ))
}

pub fn view(state: &SettingsState, cx: &mut Cx<SettingsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let [top, right, bottom, left] = cx.safe_area();
    col()
        .w_full()
        .h_full()
        .gap(16.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .child(
            text(i18n::text(i18n::key("settings.title")))
                .key("settings-title")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(nav(state, &t))
        .child(server_status(state, &t))
}

/// Native runner for local iteration on the Settings index.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_settings() {
    rune::run(rune::AppSpec::new(
        "OpenChat Settings",
        (390.0, 760.0),
        || SettingsState::from_props(SettingsProps::default()),
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::Runtime;
    use rune::Env;

    const SIZE: (f32, f32) = (390.0, 760.0);
    const DT: f64 = 1.0 / 60.0;

    fn props(section: &str) -> SettingsProps {
        SettingsProps {
            version: "9.9.9".into(),
            host_reachable: true,
            dictation: false,
            documents: true,
            section: section.into(),
        }
    }

    fn app() -> rune::App<SettingsState> {
        rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || SettingsState::from_props(props("overview")),
            view,
        ))
    }

    fn by_key<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
        if node.get("key").and_then(Value::as_str) == Some(key) {
            return Some(node);
        }
        node.get("children")?
            .as_array()?
            .iter()
            .find_map(|child| by_key(child, key))
    }

    #[test]
    fn props_parse_with_defaults() {
        let parsed = parse_props(r#"{"version":"1.2.3","hostReachable":true,"section":"data"}"#).unwrap();
        assert_eq!(parsed.version, "1.2.3");
        assert!(parsed.host_reachable);
        assert!(!parsed.dictation);
        assert_eq!(parsed.section, "data");
        assert_eq!(parse_props("{}").unwrap(), SettingsProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn index_renders_nav_and_status_rows() {
        let _locale = crate::i18n::locale_lock();
        let mut rt: Runtime<SettingsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for id in ["overview", "models", "appearance", "notifications"] {
            assert!(
                by_key(&tree, &format!("nav-{id}")).is_some(),
                "nav row {id} is in the tree"
            );
        }
        assert!(by_key(&tree, "server-status-title").is_some());
        let version = by_key(&tree, "status-version-row").expect("version row");
        assert!(version.to_string().contains("9.9.9"));
        let host = by_key(&tree, "status-host-row").expect("host row");
        assert!(host.to_string().contains("Available"));
        let dictation = by_key(&tree, "status-dictation-row").expect("dictation row");
        assert!(dictation.to_string().contains("Unavailable"));
    }

    #[test]
    fn pressing_a_nav_row_selects_the_section() {
        let mut rt: Runtime<SettingsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("nav-appearance");
        rt.frame(DT);
        assert_eq!(rt.state.selected, section_index("appearance"));
        assert_eq!(rt.state.props.section, "appearance");
    }
}
