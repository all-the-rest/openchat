//! The chat header's context fill as a Rune island (#165, #261). It needs both
//! halves to say anything true: the model's window and the last reported usage.
//! Either missing renders a neutral dash with an explanatory label instead of an
//! invented number. The host keeps the arithmetic (`contextFill`); the island
//! formats the numbers in the active locale and renders them.

use rune::rune_json::{self, Value};
use rune::tok::type_;
use rune::{Cx, El, row, text};

use crate::i18n;
use crate::theme::Tokens;

/// A known context fill, already clamped by the host.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fill {
    pub used: u64,
    pub limit: u64,
    pub percent: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ContextMeterProps {
    pub fill: Option<Fill>,
}

/// Reads a non-negative integer field; JSON numbers may arrive signed.
fn number(fill: &Value, name: &str) -> Result<u64, String> {
    match fill.get(name) {
        Some(value) => value
            .as_u64()
            .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))
            .ok_or_else(|| format!("context fill `{name}` must be a non-negative integer")),
        None => Err(format!("context fill needs `{name}`")),
    }
}

pub fn parse_props(raw: &str) -> Result<ContextMeterProps, String> {
    let value: Value = rune_json::parse_owned(raw).map_err(|err| err.to_string())?;
    if !matches!(value, Value::Object(_)) {
        return Err("context meter props must be an object".into());
    }
    let fill = match value.get("fill") {
        None | Some(Value::Null) => None,
        Some(fill) if matches!(fill, Value::Object(_)) => {
            let used = number(fill, "used")?;
            let limit = number(fill, "limit")?;
            let percent = number(fill, "percent")?;
            // A zero window cannot be a fill; the host already reports it as
            // unknown, so a stray zero stays unknown instead of dividing.
            (limit > 0).then_some(Fill { used, limit, percent: percent.min(100) })
        }
        Some(_) => return Err("context fill must be an object or null".into()),
    };
    Ok(ContextMeterProps { fill })
}

pub struct ContextMeterState {
    pub props: ContextMeterProps,
}

impl ContextMeterState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: ContextMeterProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: ContextMeterProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(state: &mut ContextMeterState, props: ContextMeterProps, tx: &mut rune::Tx) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &ContextMeterState, cx: &mut Cx<ContextMeterState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    // `progressbar` is the one role whose web mirror carries both the name and
    // the description; without a range it is the indeterminate state, which is
    // exactly "unknown". A bare text node would mirror as an unnamed paragraph.
    let content = match state.props.fill {
        None => text("–")
            .key("context-fill-unknown")
            .test_id("context-fill-unknown")
            .role("progressbar")
            .label(i18n::text(i18n::key("chat.contextUsageUnknown")))
            .font(type_::LABEL)
            .color(t.text_muted()),
        Some(fill) => {
            // ICU formats the integers with the locale's digits and grouping,
            // matching the `Intl.NumberFormat` the React version used.
            let label = i18n::format(
                i18n::key("chat.contextUsage"),
                &[
                    ("used", i18n::Arg::Int(fill.used as i64)),
                    ("limit", i18n::Arg::Int(fill.limit as i64)),
                    ("percent", i18n::Arg::Int(fill.percent as i64)),
                ],
            );
            text(label.clone())
                .key("context-fill")
                .test_id("context-fill")
                .role("progressbar")
                .range_value(fill.percent as f64, 0.0, 100.0)
                .label(label)
                // Rune's web surface has no HTML `title`; the hint stays
                // available to assistive tech as the accessible description.
                .description(i18n::text(i18n::key("chat.contextUsageHint")))
                .font(type_::LABEL)
                .color(t.text_muted())
        }
    };
    // The island owns its whole canvas: an unpainted seat clears to black. The
    // chat header is `bg-app`, so the meter paints the same and sits invisible
    // in it, one text line high.
    row()
        .w_full()
        .h_full()
        .center_y()
        .fill(t.bg_app())
        .child(content)
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> ContextMeterState {
    ContextMeterState::from_props(ContextMeterProps { fill: None })
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_context_meter() {
    rune::run(rune::AppSpec::new(
        "OpenChat Context Meter",
        (240.0, 48.0),
        demo_state,
        view,
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};

    // The shipped seat (apps/web/src/chat/ContextMeter.tsx): one text line.
    const SIZE: (f32, f32) = (208.0, 20.0);

    fn number_at(value: &Value, index: usize) -> Option<f64> {
        match value.as_array()?.get(index)? {
            Value::Float(f) => Some(*f),
            Value::Int(i) => Some(*i as f64),
            Value::Uint(u) => Some(*u as f64),
            _ => None,
        }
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
    fn props_parse_a_fill_or_nothing() {
        assert_eq!(parse_props("{}").unwrap().fill, None);
        assert_eq!(parse_props(r#"{"fill":null}"#).unwrap().fill, None);
        assert_eq!(
            parse_props(r#"{"fill":{"used":1000,"limit":200000,"percent":1}}"#)
                .unwrap()
                .fill,
            Some(Fill { used: 1000, limit: 200000, percent: 1 })
        );
        // An overrun never lies: the host clamps, the island clamps again.
        assert_eq!(
            parse_props(r#"{"fill":{"used":9,"limit":10,"percent":150}}"#)
                .unwrap()
                .fill
                .unwrap()
                .percent,
            100
        );
        // A zero window is not a fill.
        assert_eq!(
            parse_props(r#"{"fill":{"used":9,"limit":0,"percent":0}}"#)
                .unwrap()
                .fill,
            None
        );
        assert!(parse_props("[]").is_err());
        assert!(parse_props(r#"{"fill":{"used":1}}"#).is_err());
        assert!(parse_props(r#"{"fill":{"used":1,"limit":2,"percent":-1}}"#).is_err());
        assert!(parse_props(r#"{"fill":7}"#).is_err());
    }

    fn known_state() -> ContextMeterState {
        ContextMeterState::from_props(ContextMeterProps {
            fill: Some(Fill { used: 1000, limit: 200000, percent: 1 }),
        })
    }

    fn unknown_state() -> ContextMeterState {
        ContextMeterState::from_props(ContextMeterProps { fill: None })
    }

    #[test]
    fn view_formats_a_known_fill_in_the_active_locale() {
        let _locale = crate::i18n::locale_lock();
        let mut rt: Runtime<ContextMeterState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, known_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let meter = by_key(&tree, "context-fill").expect("the meter is in the tree");
        assert_eq!(
            meter.get("name").and_then(Value::as_str),
            Some("1,000 / 200,000 (1%)")
        );
        // A known fill is a determinate meter with its hint as description.
        // The dump order is [value, min, max, step]: a swapped argument in
        // `range_value` would ship wrong aria-valuenow/min/max for readers.
        let range = meter.get("range").expect("the fill carries its percent");
        let head: Vec<Option<f64>> = (0..3).map(|index| number_at(range, index)).collect();
        assert_eq!(head, [Some(1.0), Some(0.0), Some(100.0)]);
        assert_eq!(
            meter.get("description").and_then(Value::as_str),
            Some(i18n::text(i18n::key("chat.contextUsageHint")))
        );
    }

    #[test]
    fn view_stays_neutral_without_a_fill() {
        let _locale = crate::i18n::locale_lock();
        let mut rt: Runtime<ContextMeterState> =
            rune::App::new(rune::AppSpec::new("OpenChat", SIZE, unknown_state, view))
                .headless_runtime(SIZE, Env::new(true, 1.0));
        rt.frame(0.0);
        let tree = rt.accessibility_json();
        let meter = by_key(&tree, "context-fill-unknown").expect("the neutral meter is in the tree");
        assert_eq!(
            meter.get("name").and_then(Value::as_str),
            Some("Context usage unknown")
        );
        // Indeterminate: no range, so no invented number.
        assert!(meter.get("range").is_none());
        assert!(by_key(&tree, "context-fill").is_none());
    }
}
