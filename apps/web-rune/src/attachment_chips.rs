//! The composer's attachment strip as a Rune island (#165, #261). The host
//! keeps the upload state (`useAttachments`), the i18n catalogue and the
//! `Intl` size formatting; the island renders one chip per attachment and
//! reports the remove intent as `openchat-attachment-chips-change`.
//!
//! The seat needs an explicit height, so the strip stays one chip row high and
//! scrolls horizontally instead of wrapping: the host cannot know how many
//! rows a wrapped list would take (the canvas does not size itself to its
//! content), while one row is exact at every width.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, el, row, text};

use crate::theme::Tokens;

/// The change event the React host listens for.
pub const CHANGE_EVENT: &str = "openchat-attachment-chips-change";

/// Transfer state of one attachment.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Uploading,
    Ready,
    Error,
}

impl Status {
    fn parse(value: &str) -> Option<Status> {
        match value {
            "uploading" => Some(Status::Uploading),
            "ready" => Some(Status::Ready),
            "error" => Some(Status::Error),
            _ => None,
        }
    }
}

/// One chip, flattened by the host: every visible string is already in the
/// active locale, so the island never looks up the catalogue or `Intl`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChipItem {
    pub id: i64,
    pub name: String,
    pub size_text: String,
    pub status: Status,
    /// Only set while uploading.
    pub uploading_text: String,
    /// Only set on error.
    pub error_text: String,
    pub remove_label: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AttachmentChipsProps {
    /// Accessible name of the list, host-formatted ("Attachments").
    pub label: String,
    pub items: Vec<ChipItem>,
    /// Coarse pointer: the remove target grows to the 44pt touch size, as the
    /// React button did under `pointer: coarse`.
    pub touch: bool,
}

fn non_empty(value: &Value, name: &str, context: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| format!("{context} needs a non-empty `{name}`"))
}

fn id_of(item: &Value) -> Result<i64, String> {
    match item.get("id") {
        Some(id) => id
            .as_i64()
            .or_else(|| id.as_u64().and_then(|n| i64::try_from(n).ok()))
            .ok_or_else(|| "attachment chip `id` must be an integer".to_owned()),
        None => Err("attachment chip needs `id`".into()),
    }
}

fn chip_item(item: &Value) -> Result<ChipItem, String> {
    if !matches!(item, Value::Object(_)) {
        return Err("attachment chip must be an object".into());
    }
    let status = item
        .get("status")
        .and_then(Value::as_str)
        .and_then(Status::parse)
        .ok_or("attachment chip `status` must be uploading, ready or error")?;
    let mut chip = ChipItem {
        id: id_of(item)?,
        name: non_empty(item, "name", "attachment chip")?,
        size_text: non_empty(item, "sizeText", "attachment chip")?,
        status,
        uploading_text: String::new(),
        error_text: String::new(),
        remove_label: non_empty(item, "removeLabel", "attachment chip")?,
    };
    // The state-dependent line is required exactly when it is shown: a host
    // that forgets it would otherwise ship a silent chip.
    match status {
        Status::Uploading => {
            chip.uploading_text = non_empty(item, "uploadingText", "uploading chip")?
        }
        Status::Error => chip.error_text = non_empty(item, "errorText", "error chip")?,
        Status::Ready => {}
    }
    Ok(chip)
}

pub fn parse_props(raw: &str) -> Result<AttachmentChipsProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("attachment chips props must be an object".into());
    }
    let label = non_empty(&value, "label", "attachment chips")?;
    let items = match value.get("items") {
        Some(Value::Array(items)) => items.iter().map(chip_item).collect::<Result<Vec<_>, _>>()?,
        Some(_) => return Err("attachment chips `items` must be an array".into()),
        None => return Err("attachment chips needs `items`".into()),
    };
    let touch = match value.get("touch") {
        None => false,
        Some(Value::Bool(touch)) => *touch,
        Some(_) => return Err("attachment chips `touch` must be a boolean".into()),
    };
    Ok(AttachmentChipsProps { label, items, touch })
}

/// The validated remove intent exactly as the React host receives it.
pub fn remove_detail(id: i64) -> Value {
    crate::events::action_event_value("remove", Value::Object(vec![("id".into(), Value::Int(id))]))
        .expect("static attachment removal event is valid")
}

pub struct AttachmentChipsState {
    pub props: AttachmentChipsProps,
    /// The last emitted remove detail, for the native tests (the wasm host
    /// dispatches it as a DOM event instead).
    pub last: Option<Value>,
    #[cfg(target_arch = "wasm32")]
    host: rune::web::IslandHost,
}

impl AttachmentChipsState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(host: rune::web::IslandHost, props: AttachmentChipsProps) -> Self {
        Self { props, last: None, host }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AttachmentChipsProps) -> Self {
        Self { props, last: None }
    }

    pub fn remove(&mut self, id: i64) {
        let detail = remove_detail(id);
        self.last = Some(detail.clone());
        #[cfg(target_arch = "wasm32")]
        crate::events::emit_action_event(
            &self.host,
            CHANGE_EVENT,
            "remove",
            Value::Object(vec![("id".into(), Value::Int(id))]),
        )
        .ok();
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut AttachmentChipsState, props: AttachmentChipsProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub(crate) fn chip<M: 'static>(item: &ChipItem, t: &Tokens, touch: bool, remove: impl Fn(&mut M, i64) + 'static) -> El {
    let error = item.status == Status::Error;
    let id = item.id;
    let ink = if error { t.text_inverse() } else { t.text_primary() };
    let meta = if error { t.text_inverse() } else { t.text_muted() };
    let target = if touch { 44.0 } else { 24.0 };
    let mut root = row()
        .key(format!("attachment-chip-{id}"))
        .role("listitem")
        .shrink_by(0.0)
        .center_y()
        .gap(6.0)
        .px(8.0)
        .py(4.0)
        .radius(t.radius_full())
        .fill(if error { t.danger() } else { t.bg_surface() })
        .busy(item.status == Status::Uploading)
        // Ready is neither busy nor invalid: the e2e readiness wait relies on it.
        .invalid(error);
    if touch {
        root = root.min_h(target);
    }
    root = root
        .child(
            text(item.name.clone())
                .key(format!("attachment-name-{id}"))
                .max_w(192.0)
                .truncate()
                .font(type_::LABEL)
                .color(ink),
        )
        .child(
            text(item.size_text.clone())
                .key(format!("attachment-size-{id}"))
                .font(type_::LABEL)
                .color(meta),
        );
    match item.status {
        Status::Uploading => {
            root = root.child(
                text(item.uploading_text.clone())
                    .key(format!("attachment-uploading-{id}"))
                    .font(type_::LABEL)
                    .color(meta),
            );
        }
        Status::Error => {
            root = root.child(
                text(item.error_text.clone())
                    .key(format!("attachment-error-{id}"))
                    .font(type_::LABEL)
                    .color(meta),
            );
        }
        Status::Ready => {}
    }
    root.child(
        el()
            .key(format!("attachment-remove-{id}"))
            .role("button")
            .label(item.remove_label.clone())
            .focusable(true)
            .press_on_return()
            .center()
            .min_w(target)
            .min_h(target)
            .radius(t.radius_sm())
            .on_press(move |s: &mut M, _tx: &mut rune::Tx| remove(s,id))
            .child(text("×").font(type_::LABEL).color(ink)),
    )
}

pub fn view(state: &AttachmentChipsState, cx: &mut Cx<AttachmentChipsState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let mut list = row()
        .w_full()
        .h_full()
        .gap(6.0)
        .center_y()
        // One row high, scrolled: see the module comment for why not wrapped.
        .scroll_x()
        .scroll_x_wheel(true)
        .fill(t.bg_app())
        .role("list")
        .label(state.props.label.clone());
    for item in &state.props.items {
        list = list.child(chip(item, &t, state.props.touch, AttachmentChipsState::remove));
    }
    list
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AttachmentChipsState {
    AttachmentChipsState::from_props(AttachmentChipsProps {
        label: "Attachments".into(),
        items: vec![
            ChipItem {
                id: 1,
                name: "report.pdf".into(),
                size_text: "11 B".into(),
                status: Status::Uploading,
                uploading_text: "Uploading…".into(),
                error_text: String::new(),
                remove_label: "Remove report.pdf".into(),
            },
            ChipItem {
                id: 2,
                name: "photo.png".into(),
                size_text: "1.2 MB".into(),
                status: Status::Error,
                uploading_text: String::new(),
                error_text: "This file type is not allowed.".into(),
                remove_label: "Remove photo.png".into(),
            },
        ],
        touch: false,
    })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_attachment_chips() {
    rune::run(rune::AppSpec::new(
        "OpenChat Attachment Chips",
        (390.0, 32.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    // The shipped seat (apps/web/src/chat/AttachmentChips.tsx): one chip row,
    // py(4)*2 + the 24px remove target.
    const SIZE: (f32, f32) = (390.0, 32.0);
    const DT: f64 = 1.0 / 60.0;

    fn props_json() -> &'static str {
        r#"{
            "label": "Attachments",
            "items": [
                {"id": 1, "name": "report.pdf", "sizeText": "11 B", "status": "uploading",
                 "uploadingText": "Uploading…", "removeLabel": "Remove report.pdf"},
                {"id": 2, "name": "photo.png", "sizeText": "1.2 MB", "status": "error",
                 "errorText": "This file type is not allowed.", "removeLabel": "Remove photo.png"},
                {"id": 3, "name": "notes.txt", "sizeText": "4 B", "status": "ready",
                 "removeLabel": "Remove notes.txt"}
            ],
            "touch": false
        }"#
    }

    fn state() -> AttachmentChipsState {
        AttachmentChipsState::from_props(parse_props(props_json()).unwrap())
    }

    fn app() -> rune::App<AttachmentChipsState> {
        rune::App::new(rune::AppSpec::new("OpenChat", SIZE, state, view))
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

    fn name(node: &Value) -> &str {
        node.get("name").and_then(Value::as_str).unwrap_or_default()
    }

    #[test]
    fn props_parse_a_strict_chip_list() {
        let parsed = parse_props(props_json()).unwrap();
        assert_eq!(parsed.label, "Attachments");
        assert_eq!(parsed.items.len(), 3);
        assert_eq!(parsed.items[0].id, 1);
        assert_eq!(parsed.items[0].status, Status::Uploading);
        assert_eq!(parsed.items[0].uploading_text, "Uploading…");
        assert_eq!(parsed.items[1].status, Status::Error);
        assert_eq!(parsed.items[1].error_text, "This file type is not allowed.");
        assert_eq!(parsed.items[2].status, Status::Ready);

        // An empty strip is legal; the list still has its name.
        let empty = parse_props(r#"{"label":"Attachments","items":[]}"#).unwrap();
        assert_eq!(empty.items, []);
        assert!(!empty.touch, "fine pointer by default");
        assert!(parse_props(r#"{"label":"Attachments","items":[],"touch":true}"#).unwrap().touch);

        assert!(
            parse_props(r#"{"label":"Attachments","items":[],"touch":"yes"}"#).is_err(),
            "touch must be a boolean"
        );
        assert!(parse_props("[]").is_err(), "props must be an object");
        assert!(parse_props("{}").is_err(), "missing label and items");
        assert!(parse_props(r#"{"label":"","items":[]}"#).is_err(), "blank label");
        assert!(parse_props(r#"{"label":"Attachments"}"#).is_err(), "missing items");
        assert!(parse_props(r#"{"label":"Attachments","items":{}}"#).is_err(), "items not an array");
        assert!(
            parse_props(r#"{"label":"Attachments","items":[{"id":1}]}"#).is_err(),
            "missing fields"
        );
        assert!(
            parse_props(
                r#"{"label":"Attachments","items":[{"id":1,"name":"a","sizeText":"1 B","status":"gone","removeLabel":"Remove a"}]}"#
            )
            .is_err(),
            "unknown status"
        );
        assert!(
            parse_props(
                r#"{"label":"Attachments","items":[{"id":"1","name":"a","sizeText":"1 B","status":"ready","removeLabel":"Remove a"}]}"#
            )
            .is_err(),
            "id must be a number"
        );
        assert!(
            parse_props(
                r#"{"label":"Attachments","items":[{"id":1,"name":"a","sizeText":"1 B","status":"uploading","removeLabel":"Remove a"}]}"#
            )
            .is_err(),
            "an uploading chip needs its text"
        );
        assert!(
            parse_props(
                r#"{"label":"Attachments","items":[{"id":1,"name":"a","sizeText":"1 B","status":"error","removeLabel":"Remove a"}]}"#
            )
            .is_err(),
            "an error chip needs its text"
        );
    }

    #[test]
    fn view_renders_the_list_and_every_chip_state() {
        let mut rt: Runtime<AttachmentChipsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();

        // The strip is a named list, not a bare row of text. The list root has
        // no key, so it is found by role.
        let named = tree
            .get("children")
            .and_then(Value::as_array)
            .and_then(|children| {
                children
                    .iter()
                    .find(|child| child.get("role").and_then(Value::as_str) == Some("list"))
            });
        let named = named.expect("the list is in the tree");
        assert_eq!(name(named), "Attachments");

        // One listitem per item, each carrying its name and size as children.
        // (AccessKit gives a bare listitem no name of its own, unlike a button;
        // the web mirror is the same `<li>` with the text inside.)
        for (id, file, size) in [(1, "report.pdf", "11 B"), (2, "photo.png", "1.2 MB"), (3, "notes.txt", "4 B")] {
            let item = by_key(&tree, &format!("attachment-chip-{id}")).expect("chip is in the tree");
            // The dump uses AccessKit's role spelling; the web mirror is `<li>`.
            assert_eq!(item.get("role").and_then(Value::as_str), Some("list-item"));
            let name_node = by_key(&tree, &format!("attachment-name-{id}")).expect("name text");
            assert_eq!(name(name_node), file);
            let size_node = by_key(&tree, &format!("attachment-size-{id}")).expect("size text");
            assert_eq!(name(size_node), size);
        }

        // The state line exists only in its state.
        let uploading = by_key(&tree, "attachment-uploading-1").expect("uploading text");
        assert_eq!(name(uploading), "Uploading…");
        assert!(by_key(&tree, "attachment-error-1").is_none());
        let error = by_key(&tree, "attachment-error-2").expect("error text");
        assert_eq!(name(error), "This file type is not allowed.");
        assert!(by_key(&tree, "attachment-uploading-2").is_none());
        assert!(by_key(&tree, "attachment-uploading-3").is_none());
        assert!(by_key(&tree, "attachment-error-3").is_none());

        // Every remove control is a named button.
        for (id, label) in [
            (1, "Remove report.pdf"),
            (2, "Remove photo.png"),
            (3, "Remove notes.txt"),
        ] {
            let remove = by_key(&tree, &format!("attachment-remove-{id}")).expect("remove button");
            assert_eq!(remove.get("role").and_then(Value::as_str), Some("button"));
            assert_eq!(name(remove), label);
        }
    }

    #[test]
    fn busy_marks_only_the_uploading_chip() {
        let mut rt: Runtime<AttachmentChipsState> = app().headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        // The dump reports ARIA states as an array, e.g. ["busy"].
        let has = |id: i64, wanted: &str| {
            by_key(&tree, &format!("attachment-chip-{id}"))
                .and_then(|item| item.get("states"))
                .and_then(Value::as_array)
                .is_some_and(|states| states.iter().any(|state| state.as_str() == Some(wanted)))
        };
        assert!(has(1, "busy"), "the uploading chip is busy");
        assert!(!has(2, "busy"));
        assert!(!has(3, "busy"));
        // Ready is neither busy nor invalid - the e2e readiness wait needs both.
        assert!(has(2, "invalid"), "the error chip is invalid");
        assert!(!has(1, "invalid"));
        assert!(!has(3, "invalid"));
    }

    #[test]
    fn touch_pointer_grows_the_remove_target() {
        // py(4)*2 + the 44px coarse remove target.
        const TOUCH: (f32, f32) = (390.0, 52.0);
        let state = || {
            AttachmentChipsState::from_props(
                parse_props(
                    r#"{"label":"Attachments","touch":true,"items":[{"id":1,"name":"a.pdf","sizeText":"1 B","status":"ready","removeLabel":"Remove a.pdf"}]}"#,
                )
                .unwrap(),
            )
        };
        let mut rt: Runtime<AttachmentChipsState> =
            rune::App::new(rune::AppSpec::new("OpenChat", TOUCH, state, view))
                .headless_runtime(TOUCH, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let remove = by_key(&tree, "attachment-remove-1").expect("remove button");
        let bounds = remove.get("bounds").and_then(Value::as_array).expect("bounds");
        let number = |value: &Value| match value {
            Value::Float(f) => *f,
            Value::Int(i) => *i as f64,
            Value::Uint(u) => *u as f64,
            _ => f64::NAN,
        };
        assert!(number(&bounds[2]) >= 44.0, "width {bounds:?}");
        assert!(number(&bounds[3]) >= 44.0, "height {bounds:?}");
    }

    #[test]
    fn remove_reports_the_intent_for_the_pressed_chip() {
        // Wide enough for every chip: a clipped control is not clickable.
        const WIDE: (f32, f32) = (900.0, 24.0);
        let mut rt: Runtime<AttachmentChipsState> = app().headless_runtime(WIDE, Env::new(true, 1.0));
        rt.frame(0.0);
        rt.click("attachment-remove-2");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(rune_json::parse_owned(r#"{"action":"remove","payload":{"id":2}}"#,).unwrap()),
            "the second chip's remove reports its own id"
        );
        rt.click("attachment-remove-1");
        rt.frame(DT);
        assert_eq!(
            rt.state.last,
            Some(rune_json::parse_owned(r#"{"action":"remove","payload":{"id":1}}"#,).unwrap())
        );
    }
}
