//! The transcript's tool card as a Rune island (#165, #261). The host keeps the
//! i18n catalogue, `Intl` duration formatting and all four disclosure/full-text
//! states; every visible string and state boolean arrives as a plain prop, and
//! the island reports presses as `openchat-tool-card-change`.
//!
//! A locale switch remounts Rune islands (`RuneSurface`), so the host owns the
//! state and the explicit canvas seat: the island renders the props, flips its
//! local copy optimistically for instant feedback, and adopts host props on
//! `apply_props`. The seat is computed from the same state so it always holds
//! the header, optional error (whose exact height arrives as `errorHeight`),
//! each section (288 pt panel cap) and focus rings.
//!
//! Each disclosure button names its labelled `group` panel by a host-provided
//! unique `panelId`; the panel key stays in the tree in both states so
//! `aria-controls` resolves collapsed and expanded. Rune exposes no DOM anchor
//! without an a11y node at this revision, so an empty labelled group while
//! collapsed is the tradeoff (same as `reasoning_block.rs`).

use rune::rune_json::{self, Value};
use rune::tok::{TextStyle, type_};
use rune::{Cx, El, ScrollSpec, col, el, row, text};

use crate::theme::Tokens;

/// The change event the React host listens for.
pub const CHANGE_EVENT: &str = "openchat-tool-card-change";

/// React's `TRUNCATE_AT`, in characters.
pub const TRUNCATE_AT: usize = 2000;

/// Seat constants, mirrored by `apps/web/src/render/ToolCard.tsx`.
pub const HEADER_H: f32 = 32.0;
pub const TOGGLE_H: f32 = 28.0;
pub const PANEL_H: f32 = 288.0;
pub const SHOW_FULL_H: f32 = 24.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Queued,
    Running,
    Success,
    Error,
}

impl Status {
    fn parse(value: &str) -> Option<Status> {
        match value {
            "queued" => Some(Status::Queued),
            "running" => Some(Status::Running),
            "success" => Some(Status::Success),
            "error" => Some(Status::Error),
            _ => None,
        }
    }

    /// The decorative status dot colour from the theme tokens.
    fn dot(self, t: &Tokens) -> rune::Color {
        match self {
            Status::Queued => t.text_muted(),
            Status::Running => t.accent(),
            Status::Success => t.success(),
            Status::Error => t.danger(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    Input,
    Output,
}

impl Section {
    pub fn id(self) -> &'static str {
        match self {
            Section::Input => "input",
            Section::Output => "output",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DetailSectionProps {
    pub text: String,
    pub label: String,
    pub panel_id: String,
    pub expanded: bool,
    pub full: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolCardProps {
    pub name: String,
    pub duration_text: Option<String>,
    pub status: Status,
    pub status_text: String,
    pub error_title: Option<String>,
    pub error_text: Option<String>,
    /// Host-computed height of the error section in points, sent verbatim so
    /// the island fills its reserved seat with no blank surface left over.
    pub error_height: Option<i32>,
    pub input: Option<DetailSectionProps>,
    pub output: Option<DetailSectionProps>,
    pub show_full_text: String,
    pub show_less_text: String,
}

fn string(value: &Value, name: &str, context: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("{context} needs a string `{name}`"))
}

fn non_empty(value: &Value, name: &str, context: &str) -> Result<String, String> {
    let text = string(value, name, context)?;
    if text.is_empty() {
        return Err(format!("{context} needs a non-empty `{name}`"));
    }
    Ok(text)
}

/// `null` means the host has no text for this slot; an empty string is allowed
/// (React renders detail sections for empty `part.input` / `part.output`).
fn optional_text(value: &Value, name: &str, context: &str) -> Result<Option<String>, String> {
    match value.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => Ok(Some(text.clone())),
        Some(_) => Err(format!("{context} `{name}` must be a string or null")),
    }
}

fn optional_non_empty(value: &Value, name: &str, context: &str) -> Result<Option<String>, String> {
    match optional_text(value, name, context)? {
        Some(text) if text.is_empty() => {
            Err(format!("{context} `{name}` must be a non-empty string or null"))
        }
        other => Ok(other),
    }
}

/// The host's integer `errorHeight` in `1..=500`. Required when `errorText` is
/// present; omitted or null otherwise.
fn error_height(value: &Value, has_error: bool) -> Result<Option<i32>, String> {
    match value.get("errorHeight") {
        None | Some(Value::Null) if !has_error => Ok(None),
        None => Err("tool card needs `errorHeight` when `errorText` is present".into()),
        Some(raw) => match raw.as_f64() {
            Some(height)
                if height.is_finite() && height.fract() == 0.0 && (1.0..=500.0).contains(&height) =>
            {
                Ok(Some(height as i32))
            }
            _ => Err("tool card `errorHeight` must be an integer in 1..=500".into()),
        },
    }
}

fn bool_prop(value: &Value, name: &str, context: &str) -> Result<bool, String> {
    value
        .get(name)
        .and_then(Value::as_bool)
        .ok_or_else(|| format!("{context} needs a boolean `{name}`"))
}

fn anchor_id(value: &Value, name: &str, context: &str) -> Result<String, String> {
    let id = non_empty(value, name, context)?;
    if !id
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(format!(
            "{context} `{name}` must use only ASCII letters, digits, `-` and `_`"
        ));
    }
    Ok(id)
}

fn parse_detail_section(
    value: &Value,
    section: Section,
    context: &str,
) -> Result<Option<DetailSectionProps>, String> {
    let text_key = format!("{}Text", section.id());
    let label_key = format!("{}Label", section.id());
    let panel_key = format!("{}PanelId", section.id());
    let expanded_key = format!("{}Expanded", section.id());
    let full_key = format!("{}Full", section.id());
    let text = optional_text(value, &text_key, context)?;
    let label = non_empty(value, &label_key, context)?;
    let panel_id = anchor_id(value, &panel_key, context)?;
    let expanded = bool_prop(value, &expanded_key, context)?;
    let full = bool_prop(value, &full_key, context)?;
    Ok(text.map(|text| DetailSectionProps { text, label, panel_id, expanded, full }))
}

pub fn parse_props(raw: &str) -> Result<ToolCardProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("tool card props must be an object".into());
    }
    const C: &str = "tool card";
    let status = match value.get("status") {
        Some(Value::String(raw)) => Status::parse(raw)
            .ok_or_else(|| format!("tool card unknown status `{raw}`"))?,
        Some(_) => return Err("tool card `status` must be a string".into()),
        None => return Err("tool card needs `status`".into()),
    };
    let duration_text = optional_non_empty(&value, "durationText", C)?;
    let error_title = optional_non_empty(&value, "errorTitle", C)?;
    let error_text = optional_non_empty(&value, "errorText", C)?;
    if error_text.is_some() && error_title.is_none() {
        return Err("tool card needs `errorTitle` when `errorText` is present".into());
    }
    let height = error_height(&value, error_text.is_some())?;
    let input = parse_detail_section(&value, Section::Input, C)?;
    let output = parse_detail_section(&value, Section::Output, C)?;
    if let (Some(input), Some(output)) = (&input, &output) {
        if input.panel_id == output.panel_id {
            return Err("tool card input and output panel ids must differ".into());
        }
    }
    Ok(ToolCardProps {
        name: string(&value, "name", C)?,
        duration_text,
        status,
        status_text: non_empty(&value, "statusText", C)?,
        error_title,
        error_text,
        error_height: height,
        input,
        output,
        show_full_text: non_empty(&value, "showFullText", C)?,
        show_less_text: non_empty(&value, "showLessText", C)?,
    })
}

fn section_detail(section: Section, key: &str, value: bool) -> Value {
    Value::Object(vec![
        ("section".into(), Value::String(section.id().into())),
        (key.into(), Value::Bool(value)),
    ])
}

/// The validated expansion intent exactly as the React host receives it.
pub fn change_detail(section: Section, expanded: bool) -> Value {
    crate::events::action_event_value("set-expanded", section_detail(section, "expanded", expanded))
        .expect("static tool-card expansion event is valid")
}

pub fn full_detail(section: Section, full: bool) -> Value {
    crate::events::action_event_value("set-full", section_detail(section, "full", full))
        .expect("static tool-card full-text event is valid")
}

pub struct ToolCardState {
    pub props: ToolCardProps,
    /// The last emitted intent, for native tests (the wasm host dispatches it
    /// as a DOM event instead).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl ToolCardState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: ToolCardProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ToolCardProps) -> Self {
        Self { props, last: None }
    }

    /// Host props replace the local state wholesale: a locale remount starts
    /// from the host's seat state and can never diverge from it.
    pub fn apply(&mut self, props: ToolCardProps) {
        self.props = props;
    }

    fn section_mut(&mut self, section: Section) -> Option<&mut DetailSectionProps> {
        match section {
            Section::Input => self.props.input.as_mut(),
            Section::Output => self.props.output.as_mut(),
        }
    }

    fn emit(&mut self, action: &str, payload: Value) {
        self.last = Some(
            crate::events::action_event_value(action, payload.clone())
                .expect("static tool-card event is valid"),
        );
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(&self.host, CHANGE_EVENT, action, payload).ok();
    }

    pub fn toggle_expanded(&mut self, section: Section) {
        let Some(expanded) = self.section_mut(section).map(|part| {
            part.expanded = !part.expanded;
            part.expanded
        }) else { return };
        self.emit("set-expanded", section_detail(section, "expanded", expanded));
    }

    pub fn toggle_full(&mut self, section: Section) {
        let Some(full) = self.section_mut(section).map(|part| {
            part.full = !part.full;
            part.full
        }) else { return };
        self.emit("set-full", section_detail(section, "full", full));
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ToolCardState, props: ToolCardProps, tx: &mut rune::Tx) {
    state.apply(props);
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

fn truncated(text: &str) -> bool {
    text.chars().count() > TRUNCATE_AT
}

fn shown_text(text: &str, full: bool) -> String {
    if full || !truncated(text) {
        return text.to_owned();
    }
    let mut shown: String = text.chars().take(TRUNCATE_AT).collect();
    shown.push('…');
    shown
}

fn header(state: &ToolCardState, t: &Tokens) -> El {
    let mut row_el = row()
        .key("tool-header")
        .h(HEADER_H)
        .w_full()
        .px(12.0)
        .gap(8.0)
        .center_y()
        .child(
            text("⚒")
                .key("tool-icon")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        )
        .child(
            text(state.props.name.clone())
                .key("tool-name")
                .grow(1.0)
                .min_w(0.0)
                .truncate()
                .font(TextStyle::new(13.0, 400.0).mono())
                .color(t.text_primary()),
        );
    if let Some(duration) = &state.props.duration_text {
        row_el = row_el.child(
            text(duration.clone())
                .key("tool-duration")
                .font(type_::LABEL)
                .color(t.text_muted()),
        );
    }
    row_el
        .child(
            text("●")
                .key("tool-status-dot")
                .a11y_hidden()
                .font(type_::LABEL)
                .color(state.props.status.dot(t)),
        )
        .child(
            text(state.props.status_text.clone())
                .key("tool-status-label")
                .font(type_::LABEL)
                // Muted is 3.23:1 on light bg-surface; secondary is 6.58:1.
                .color(t.text_secondary()),
        )
}

fn error_section(title: &str, message: &str, height: f32, t: &Tokens) -> El {
    col()
        .key("tool-error")
        .w_full()
        .h(height)
        .border_sides([1.0, 0.0, 0.0, 0.0], t.border_subtle())
        .px(12.0)
        .py(8.0)
        .gap(4.0)
        .child(
            text(title.to_owned())
                .key("tool-error-title")
                .font(TextStyle::new(12.0, 500.0))
                .color(t.danger()),
        )
        .child(
            col()
                .key("tool-error-scroll")
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .focusable(true)
                .scroll(ScrollSpec::default())
                .child(
                    text(message.to_owned())
                        .key("tool-error-text")
                        .wrap_anywhere()
                        .w_full()
                        .font(type_::BODY)
                        .color(t.danger()),
                ),
        )
}

fn detail_section(
    state: &ToolCardState,
    section: Section,
    t: &Tokens,
) -> El {
    let part = match match section {
        Section::Input => &state.props.input,
        Section::Output => &state.props.output,
    } {
        Some(part) => part,
        None => return el(),
    };
    let id = section.id();
    let is_truncated = truncated(&part.text);
    let show_less = state.props.show_less_text.clone();
    let show_full = state.props.show_full_text.clone();
    let label = part.label.clone();
    let panel_id = part.panel_id.clone();
    let expanded = part.expanded;
    let full = part.full;
    let shown = shown_text(&part.text, full);

    let toggle = row()
        .key(format!("tool-{id}-toggle"))
        .role("button")
        .label(label.clone())
        .expanded(expanded)
        .controls(panel_id.clone())
        .h(TOGGLE_H)
        .w_full()
        .px(12.0)
        .gap(8.0)
        .center_y()
        .border_sides([1.0, 0.0, 0.0, 0.0], t.border_subtle())
        .focusable(true)
        .press_on_return()
        .on_press(move |s: &mut ToolCardState, _tx: &mut rune::Tx| s.toggle_expanded(section))
        .child(
            text(label.clone())
                .key(format!("tool-{id}-label"))
                .font(TextStyle::new(12.0, 500.0))
                .color(t.text_secondary()),
        )
        .child(el().grow(1.0))
        .child(
            text(if expanded { "▴" } else { "▾" })
                .key(format!("tool-{id}-chevron"))
                .a11y_hidden()
                .font(type_::LABEL)
                .color(t.text_muted()),
        );

    // The panel stays mounted while collapsed so `aria-controls` always
    // resolves; its empty labelled group is documented above and in README.md.
    let mut panel = col()
        .key(panel_id)
        .role("group")
        .label(label)
        .w_full();
    if expanded {
        panel = panel.px(12.0).pb(8.0).child(
            col()
                .key(format!("tool-{id}-scroll"))
                .w_full()
                .h(PANEL_H)
                .focusable(true)
                .scroll(ScrollSpec::default())
                .radius(t.radius_sm())
                .fill(t.code_bg())
                .px(8.0)
                .py(8.0)
                .child(
                    text(shown)
                        .key(format!("tool-{id}-text"))
                        .wrap_anywhere()
                        .w_full()
                        .font(TextStyle::new(12.0, 400.0).mono())
                        .color(t.text_primary()),
                ),
        );
        if is_truncated {
            let button_text = if full { show_less } else { show_full };
            panel = panel.child(
                el()
                    .key(format!("tool-{id}-full"))
                    .role("button")
                    .label(button_text.clone())
                    .h(SHOW_FULL_H)
                    .px(12.0)
                    .center_y()
                    .focusable(true)
                    .press_on_return()
                    .on_press(move |s: &mut ToolCardState, _tx: &mut rune::Tx| {
                        s.toggle_full(section)
                    })
                    .child(
                        text(button_text)
                            .font(TextStyle::new(12.0, 400.0))
                            .color(t.accent()),
                    ),
            );
        }
    }
    col()
        .key(format!("tool-{id}-section"))
        .w_full()
        .child(toggle)
        .child(panel)
}

pub fn view(state: &ToolCardState, cx: &mut Cx<ToolCardState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let mut card = col()
        .key("tool-card")
        .test_id("tool-card")
        .w_full()
        .h_full()
        .radius(t.radius_md())
        .fill(t.bg_surface())
        .border(1.0, t.border_subtle())
        .child(header(state, &t));
    // Base React order: header → input → output → error.
    if state.props.input.is_some() {
        card = card.child(detail_section(state, Section::Input, &t));
    }
    if state.props.output.is_some() {
        card = card.child(detail_section(state, Section::Output, &t));
    }
    if let (Some(title), Some(message), Some(height)) = (
        &state.props.error_title,
        &state.props.error_text,
        state.props.error_height,
    ) {
        card = card.child(error_section(title, message, height as f32, &t));
    }
    // Unpainted seats clear to black, so the island owns its whole canvas.
    col().w_full().h_full().fill(t.bg_app()).child(card)
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ToolCardState {
    ToolCardState::from_props(
        parse_props(
            r#"{
                "name": "read_file",
                "durationText": "420 ms",
                "status": "success",
                "statusText": "Done",
                "errorTitle": null,
                "errorText": null,
                "errorHeight": null,
                "inputText": "src/index.ts",
                "inputLabel": "Input",
                "inputPanelId": "tool-input-demo",
                "inputExpanded": true,
                "inputFull": false,
                "outputText": "export const value = 1",
                "outputLabel": "Output",
                "outputPanelId": "tool-output-demo",
                "outputExpanded": false,
                "outputFull": false,
                "showFullText": "Show full",
                "showLessText": "Show less"
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_tool_card() {
    rune::run(rune::AppSpec::new("OpenChat Tool Card", (390.0, 396.0), demo_state, view));
}

#[cfg(test)]
#[path = "tool_card_tests.rs"]
mod tests;
