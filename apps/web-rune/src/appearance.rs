//! The Appearance settings sub-view as a Rune island (#165): theme, language
//! and motion choices. The React providers stay authoritative for persistence
//! and for `data-theme`/`data-motion`; the island renders the choices and
//! reports each change back as a `CustomEvent`.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, col, el, text};
use rune_i18n::Key;

use crate::i18n::{self, Arg};
use crate::theme::Tokens;

/// One choice: the value shared with React and its catalog label.
pub struct Choice {
    pub value: &'static str,
    pub label: Key,
}

pub const THEMES: &[Choice] = &[
    Choice { value: "system", label: i18n::key("settings.themeSystem") },
    Choice { value: "light", label: i18n::key("settings.themeLight") },
    Choice { value: "dark", label: i18n::key("settings.themeDark") },
];

pub const LANGUAGES: &[Choice] = &[
    Choice { value: "en", label: i18n::key("language.en") },
    Choice { value: "de", label: i18n::key("language.de") },
];

pub const MOTIONS: &[Choice] = &[
    Choice { value: "auto", label: i18n::key("settings.motionAuto") },
    Choice { value: "reduce", label: i18n::key("settings.motionReduce") },
    Choice {
        value: "no-preference",
        label: i18n::key("settings.motionFull"),
    },
];

/// Typed props from the React host; `resolved` is the effective theme
/// (`dark`/`light`, after `system`) and `reduced` the effective motion state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AppearanceProps {
    pub theme: String,
    pub resolved: String,
    pub motion: String,
    pub locale: String,
    pub reduced: bool,
}

impl Default for AppearanceProps {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            resolved: "dark".into(),
            motion: "auto".into(),
            locale: "en".into(),
            reduced: false,
        }
    }
}

fn choice(value: &Value, name: &str, fallback: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback)
        .to_owned()
}

/// Decodes the props; unknown fields are ignored, missing ones default.
pub fn parse_props(json: &str) -> Result<AppearanceProps, String> {
    let value = rune_json::parse_owned(json).map_err(|err| format!("invalid props JSON: {err}"))?;
    if value.as_object().is_none() {
        return Err("appearance props must be a JSON object".into());
    }
    Ok(AppearanceProps {
        theme: choice(&value, "theme", "system"),
        resolved: choice(&value, "resolved", "dark"),
        motion: choice(&value, "motion", "auto"),
        locale: choice(&value, "locale", "en"),
        reduced: value.get("reduced").and_then(Value::as_bool).unwrap_or(false),
    })
}

/// Island state: the props plus the host handle on wasm.
pub struct AppearanceState {
    pub props: AppearanceProps,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl AppearanceState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: AppearanceProps) -> Self {
        Self { props, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AppearanceProps) -> Self {
        Self { props }
    }

    /// Records one choice and tells the React shell which provider to update.
    ///
    /// `auto` motion leaves `reduced` alone: only the host can resolve the OS
    /// preference, and an optimistic guess here would desync the hint when the
    /// host's props do not change.
    pub fn choose(&mut self, kind: &str, value: &str) {
        // The language group is keyed `language`, the provider field `locale`.
        let kind = if kind == "language" { "locale" } else { kind };
        match kind {
            "theme" => self.props.theme = value.to_owned(),
            "motion" => {
                self.props.motion = value.to_owned();
                match value {
                    "reduce" => self.props.reduced = true,
                    "no-preference" => self.props.reduced = false,
                    _ => {}
                }
            }
            "locale" => self.props.locale = value.to_owned(),
            _ => return,
        }
        #[cfg(target_arch = "wasm32")]
        {
            let payload = Value::Object(vec![("value".into(), Value::String(value.to_owned()))]);
            crate::events::emit_action_event(
                &self.host,
                "openchat-appearance-change",
                kind,
                payload,
            )
            .ok();
        }
    }
}

#[cfg(target_arch = "wasm32")]
/// Applies host props and forces a redraw. A targeted island update does not
/// dirty the view's memos at the pinned Rune revision, so without the
/// invalidation the canvas keeps the pre-update text.
pub(crate) fn apply_props(state: &mut AppearanceState, props: AppearanceProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn current(t: &Tokens, test_id: &str, label: Key) -> El {
    el()
        .key(test_id)
        .test_id(test_id)
        .w_full()
        .child(
            text(i18n::format(
                i18n::key("settings.currentValue"),
                &[("value", Arg::Text(i18n::text(label)))],
            ))
            .font(type_::LABEL)
            .color(t.text_muted()),
        )
}

/// One radio-like group: a heading, a hint, the options and the current line.
fn group(
    selected: &str,
    t: &Tokens,
    key: &str,
    heading: Key,
    hint: Key,
    options: &[Choice],
    test_id: &str,
) -> El {
    let mut list = col()
        .key(key)
        .test_id(test_id)
        .role("radiogroup")
        .label(i18n::text(heading))
        .w_full()
        .gap(4.0)
        .child(
            text(i18n::text(heading))
                .key(format!("{key}-heading"))
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            text(i18n::text(hint))
                .key(format!("{key}-hint"))
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    for option in options {
        let active = option.value == selected;
        let name = i18n::text(option.label);
        let kind = key.to_owned();
        let value = option.value.to_owned();
        // `checked` is a no-op in Rune's flat core at the pinned revision, so
        // the marker text and the current line carry the selection visually.
        list = list.child(
            el()
                .key(format!("{test_id}-{}", option.value))
                .role("radio")
                .checked(active)
                .label(name)
                .test_id(&format!("{test_id}-{}", option.value))
                .focusable(true)
                .press_on_return()
                .w_full()
                .px(12.0)
                .py(8.0)
                .radius(8.0)
                .fill(if active { t.bg_selected() } else { t.bg_surface() })
                .on_press(move |s: &mut AppearanceState, _tx: &mut rune::Tx| {
                    s.choose(&kind, &value)
                })
                .child(
                    text(format!("{} {name}", if active { "●" } else { "○" }))
                        .font(type_::LABEL)
                        .color(t.text_primary()),
                ),
        );
    }
    let active_label = options
        .iter()
        .find(|option| option.value == selected)
        .map_or(options[0].label, |option| option.label);
    let current_id = format!(
        "{}-current",
        test_id.strip_suffix("-setting").unwrap_or(test_id)
    );
    list.child(current(t, &current_id, active_label))
}

/// The token sample. The React preview also carries `data-theme`/`data-motion`
/// on its section; Rune elements expose no arbitrary data attributes, so the
/// resolved theme and motion are visible through the token colors and the
/// `preview-*` rows instead.
fn preview(t: &Tokens, reduced: bool, dark: bool) -> El {
    col()
        .key("appearance-preview")
        .test_id("appearance-preview")
        .w_full()
        .gap(8.0)
        .child(
            text(i18n::text(i18n::key("settings.previewLabel")))
                .key("preview-heading")
                .role("heading")
                .font(type_::TITLE)
                .color(t.text_primary()),
        )
        .child(
            col()
                .key("preview-card")
                .w_full()
                .gap(6.0)
                .px(16.0)
                .py(16.0)
                .radius(16.0)
                .fill(t.bg_surface())
                .child(
                    text(i18n::text(i18n::key("settings.previewTitle")))
                        .font(type_::LABEL)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.previewBody")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                )
                .child(
                    el()
                        .key("preview-bubble")
                        .px(12.0)
                        .py(6.0)
                        .radius(22.0)
                        .fill(t.bubble_user())
                        .child(
                            text(i18n::text(i18n::key("settings.previewBubble")))
                                .font(type_::BODY)
                                .color(t.bubble_user_text()),
                        ),
                )
                .child(
                    el()
                        .key("preview-reply")
                        .px(12.0)
                        .py(6.0)
                        .radius(22.0)
                        .fill(t.bg_elevated())
                        .child(
                            text(i18n::text(i18n::key("settings.previewReply")))
                                .font(type_::BODY)
                                .color(t.text_secondary()),
                        ),
                )
                .child(
                    el()
                        .key("preview-motion-track")
                        .w_full()
                        .h(8.0)
                        .radius(4.0)
                        .fill(t.bg_hover())
                        .child(
                            el()
                                .key("motion-sample")
                                .test_id("motion-sample")
                                .w(96.0)
                                .h(8.0)
                                .radius(4.0)
                                .fill(t.focus()),
                        ),
                ),
        )
        .child(
            el()
                .key("preview-theme")
                .test_id("preview-theme")
                .child(
                    text(format!(
                        "{} {}",
                        i18n::text(i18n::key("settings.previewTheme")),
                        i18n::text(i18n::key(if dark {
                            "settings.themeDark"
                        } else {
                            "settings.themeLight"
                        })),
                    ))
                    .font(type_::BODY)
                    .color(t.text_secondary()),
                ),
        )
        .child(
            el()
                .key("preview-motion")
                .test_id("preview-motion")
                .child(
                    text(i18n::text(i18n::key(if reduced {
                        "settings.previewMotionReduced"
                    } else {
                        "settings.previewMotionFull"
                    })))
                    .font(type_::BODY)
                    .color(t.text_secondary()),
                ),
        )
}

pub fn view(state: &AppearanceState, cx: &mut Cx<AppearanceState>) -> El {
    let p = &state.props;
    let dark = p.resolved != "light";
    let t = Tokens::resolve(dark);
    let [top, right, bottom, left] = cx.safe_area();
    col()
        .w_full()
        .h_full()
        .gap(24.0)
        .pt(16.0 + top)
        .pr(16.0 + right)
        .pb(16.0 + bottom)
        .pl(16.0 + left)
        .fill(t.bg_app())
        .test_id("settings-appearance")
        .child(
            col()
                .key("appearance-header")
                .w_full()
                .gap(4.0)
                .child(
                    text(i18n::text(i18n::key("settings.navAppearance")))
                        .key("appearance-title")
                        .role("heading")
                        .font(type_::TITLE)
                        .color(t.text_primary()),
                )
                .child(
                    text(i18n::text(i18n::key("settings.appearanceDescription")))
                        .font(type_::BODY)
                        .color(t.text_muted()),
                ),
        )
        .child(group(
            &p.theme,
            &t,
            "theme",
            i18n::key("theme.label"),
            i18n::key("settings.themeDescription"),
            THEMES,
            "theme-setting",
        ))
        .child(group(
            &p.locale,
            &t,
            "language",
            i18n::key("language.label"),
            i18n::key("settings.languageDescription"),
            LANGUAGES,
            "language-setting",
        ))
        .child(group(
            &p.motion,
            &t,
            "motion",
            i18n::key("settings.motionLabel"),
            i18n::key("settings.motionDescription"),
            MOTIONS,
            "motion-setting",
        ))
        .child(
            el()
                .key("motion-hint")
                .test_id("motion-hint")
                .child(
                    text(i18n::text(i18n::key(if p.reduced {
                        "settings.motionReducedOn"
                    } else {
                        "settings.motionReducedOff"
                    })))
                    .font(type_::BODY)
                    .color(t.text_muted()),
                ),
        )
        .child(preview(&t, p.reduced, dark))
}

/// Native runner for local iteration on the Appearance view.
#[cfg(not(target_arch = "wasm32"))]
pub fn run_appearance() {
    rune::run(rune::AppSpec::new(
        "OpenChat Appearance",
        (390.0, 760.0),
        || AppearanceState::from_props(AppearanceProps::default()),
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    const SIZE: (f32, f32) = (390.0, 760.0);
    const DT: f64 = 1.0 / 60.0;

    fn props() -> AppearanceProps {
        AppearanceProps {
            theme: "dark".into(),
            resolved: "dark".into(),
            motion: "reduce".into(),
            locale: "de".into(),
            reduced: true,
        }
    }

    fn app() -> rune::App<AppearanceState> {
        rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || AppearanceState::from_props(props()),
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
        let parsed = parse_props(r#"{"theme":"light","resolved":"light","locale":"de","reduced":true}"#)
            .unwrap();
        assert_eq!(parsed.theme, "light");
        assert_eq!(parsed.resolved, "light");
        assert_eq!(parsed.motion, "auto");
        assert_eq!(parsed.locale, "de");
        assert!(parsed.reduced);
        assert_eq!(parse_props("{}").unwrap(), AppearanceProps::default());
        assert!(parse_props("[]").is_err());
    }

    #[test]
    fn view_renders_every_group_and_the_preview() {
        let _locale = crate::i18n::locale_lock();
        let mut rt: Runtime<AppearanceState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        for key in [
            "theme-setting-system",
            "theme-setting-dark",
            "language-setting-de",
            "motion-setting-reduce",
            "theme-current",
            "appearance-preview",
            "motion-sample",
        ] {
            assert!(by_key(&tree, key).is_some(), "{key} is in the tree");
        }
        let preview = by_key(&tree, "preview-motion").expect("preview motion row");
        assert!(
            preview.to_string().contains("Reduced"),
            "reduced motion is reported: {preview}"
        );
        let theme = by_key(&tree, "preview-theme").expect("preview theme row");
        assert!(
            theme.to_string().contains("Dark"),
            "the resolved theme is reported: {theme}"
        );
    }

    #[test]
    fn the_preview_follows_the_resolved_theme() {
        let _locale = crate::i18n::locale_lock();
        let mut light = rune::App::new(rune::AppSpec::new(
            "OpenChat",
            SIZE,
            || {
                AppearanceState::from_props(AppearanceProps {
                    resolved: "light".into(),
                    ..props()
                })
            },
            view,
        ))
        .headless_runtime(SIZE, Env::new(false, 1.0));
        light.frame(0.0);
        let tree = light.accessibility_json();
        let theme = by_key(&tree, "preview-theme").expect("preview theme row");
        assert!(
            theme.to_string().contains("Light"),
            "a light theme is reported as light: {theme}"
        );
    }

    #[test]
    fn choosing_auto_motion_keeps_the_host_resolved_state() {
        let mut rt: Runtime<AppearanceState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        assert!(rt.state.props.reduced);
        rt.click("motion-setting-auto");
        rt.frame(DT);
        assert_eq!(rt.state.props.motion, "auto");
        // Only the host can resolve the OS preference; no optimistic guess.
        assert!(rt.state.props.reduced);
    }

    #[test]
    fn choosing_an_option_updates_the_props() {
        let mut rt: Runtime<AppearanceState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("theme-setting-light");
        rt.frame(DT);
        assert_eq!(rt.state.props.theme, "light");
        rt.click("motion-setting-no-preference");
        rt.frame(DT);
        assert_eq!(rt.state.props.motion, "no-preference");
        assert!(!rt.state.props.reduced);
        rt.click("language-setting-de");
        rt.frame(DT);
        assert_eq!(rt.state.props.locale, "de");
    }
}
