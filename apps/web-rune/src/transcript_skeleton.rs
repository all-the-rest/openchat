//! The transcript loading skeleton as a Rune island (#165, #261).
//!
//! The React host keeps the `aria-hidden="true"` wrapper, the fixed 72 pt seat
//! (`3 * 16 + 2 * 12`, `--transcript-skeleton-seat`) and the three Tailwind
//! width fractions (`w-2/3`, `w-1/2`, `w-3/5`), and passes `seat` plus the
//! fractions as strict `num/den` strings. The island paints three opaque tinted
//! bars on an opaque `bg_app` root; it is `.a11y_hidden()` with no interactive
//! nodes or tab stops.
//!
//! The pinned Rune revision has no public shimmer/pulse API for arbitrary
//! boxes (`LoopSpec::slide` is internal to text shimmers), so the bars are
//! static. That is the documented tradeoff for this slice.

use rune::rune_json::{self, Value};
use rune::{Color, Cx, El, col, el, row};

use crate::theme::{Tokens, opaque_over};

/// Fixed host seat for the React loading state: `3 * 16 + 2 * 12` pt.
pub const SEAT: i32 = 72;
/// Height of each skeleton bar, matching daisyUI's `h-4` (1rem).
pub const BAR_HEIGHT: f32 = 16.0;
/// Vertical gap between bars, matching Tailwind's `gap-3` (0.75rem).
pub const BAR_GAP: f32 = 12.0;

/// Host seat bounds; mirrored by `Transcript.tsx`.
pub const MIN_SEAT: i32 = 40;
pub const MAX_SEAT: i32 = 160;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TranscriptSkeletonProps {
    /// Canvas seat height in points.
    pub seat: i32,
    /// Exact `(numerator, denominator)` width fractions of the three bars.
    pub widths: [(u16, u16); 3],
}

fn seat(value: &Value) -> Result<i32, String> {
    match value.get("seat").and_then(Value::as_f64) {
        Some(number)
            if number.is_finite()
                && number.fract() == 0.0
                && (MIN_SEAT as f64..=MAX_SEAT as f64).contains(&number) =>
        {
            Ok(number as i32)
        }
        _ => Err(format!(
            "transcript skeleton `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Parses one strict `<positive int>/<positive int>` fraction (`0 < n <= d`).
fn fraction(value: &Value, name: &str) -> Result<(u16, u16), String> {
    let text = value
        .as_str()
        .ok_or_else(|| format!("transcript skeleton `{name}` must be a fraction string"))?;
    let invalid = || {
        format!("transcript skeleton `{name}` must be a `num/den` fraction with 0 < num <= den")
    };
    let (num, den) = text.split_once('/').ok_or_else(invalid)?;
    if num.is_empty()
        || den.is_empty()
        || !num.bytes().all(|b| b.is_ascii_digit())
        || !den.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(invalid());
    }
    let num: u16 = num.parse().map_err(|_| invalid())?;
    let den: u16 = den.parse().map_err(|_| invalid())?;
    if num == 0 || den == 0 || num > den {
        return Err(invalid());
    }
    Ok((num, den))
}

fn widths(value: &Value) -> Result<[(u16, u16); 3], String> {
    let entries = value
        .get("widths")
        .and_then(Value::as_array)
        .ok_or("transcript skeleton needs an array `widths`")?;
    if entries.len() != 3 {
        return Err("transcript skeleton `widths` needs exactly 3 fractions".into());
    }
    Ok([
        fraction(&entries[0], "widths[0]")?,
        fraction(&entries[1], "widths[1]")?,
        fraction(&entries[2], "widths[2]")?,
    ])
}

/// Strictly decodes exactly the two host props: no ids, credentials or extras.
pub fn parse_props(raw: &str) -> Result<TranscriptSkeletonProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("transcript skeleton props must be an object".into()),
    };
    let props = TranscriptSkeletonProps {
        seat: seat(&value)?,
        widths: widths(&value)?,
    };
    if fields.len() != 2 {
        return Err("transcript skeleton needs exactly seat and widths".into());
    }
    Ok(props)
}

/// Opaque bar tint: translucent light `bg_hover` composited over `bg_app`
/// (`#efefef`), and opaque dark `bg_hover` (`#232935`).
pub fn bar_fill(t: &Tokens) -> Color {
    opaque_over(t.bg_hover(), t.bg_app())
}

/// One bar plus an invisible flex-growth remainder: `num / den` of the canvas
/// width, so the fractions stay responsive to the host's seat width without a
/// hard-coded reference width or a `window_width()` guess (which would be
/// wrong beside the desktop sidebar).
fn bar_row(index: usize, (num, den): (u16, u16), height: f32, fill: Color, radius: f32) -> El {
    let row_el = row()
        .key(format!("transcript-skeleton-row-{index}"))
        .w_full()
        .h(height)
        .a11y_hidden()
        .child(
            el()
                .key(format!("transcript-skeleton-bar-{index}"))
                .h(height)
                .min_w(0.0)
                .grow(f32::from(num))
                .radius(radius)
                .fill(fill)
                .a11y_hidden(),
        );
    let rest = den - num;
    if rest == 0 {
        row_el
    } else {
        row_el.child(
            el()
                .key(format!("transcript-skeleton-rest-{index}"))
                .h(height)
                .min_w(0.0)
                .grow(f32::from(rest))
                .a11y_hidden(),
        )
    }
}

pub struct TranscriptSkeletonState {
    pub props: TranscriptSkeletonProps,
}

impl TranscriptSkeletonState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: TranscriptSkeletonProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: TranscriptSkeletonProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut TranscriptSkeletonState,
    props: TranscriptSkeletonProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn view(state: &TranscriptSkeletonState, cx: &mut Cx<TranscriptSkeletonState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // Rune derives the canvas clear colour from the root fill and clears
    // unpainted seats to opaque black, so both the root and the precomposited
    // bar tint stay fully opaque.
    let bg = t.bg_app();
    let fill = bar_fill(&t);
    // Exact `16 + 12 + 16 + 12 + 16 = 72` pt at the host seat; smaller native
    // seats scale down proportionally so bars never overflow the canvas.
    let scale = ((p.seat as f32) / (SEAT as f32)).min(1.0);
    let bar_h = BAR_HEIGHT * scale;
    let gap = BAR_GAP * scale;
    let radius = t.radius_sm();

    let mut root = col()
        .key("transcript-skeleton")
        .w_full()
        .h_full()
        .justify_center()
        .gap(gap)
        .fill(bg)
        .a11y_hidden();
    for (index, fraction) in p.widths.iter().enumerate() {
        root = root.child(bar_row(index, *fraction, bar_h, fill, radius));
    }
    root
}

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> TranscriptSkeletonState {
    TranscriptSkeletonState::from_props(
        parse_props(
            r#"{
                "seat": 72,
                "widths": ["2/3", "1/2", "3/5"]
            }"#,
        )
        .unwrap(),
    )
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_transcript_skeleton() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Transcript Skeleton",
        (390.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "transcript_skeleton_tests.rs"]
mod tests;
