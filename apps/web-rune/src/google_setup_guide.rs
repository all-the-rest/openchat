//! The admin-only Google setup guide on `/apps` as a separate Rune island.
//! The React host owns status requests, state branching, the accessible DOM
//! copy, and the focusable “Check again” button. Only host-localized guide text
//! and the bounded copy seat cross this island boundary.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Cx, El, col, row, text};

use crate::theme::{Tokens, opaque_over};

#[cfg(not(target_arch = "wasm32"))]
use rune::el;

/// Seat bounds mirrored by `googleSetupGuideSeat` in `apps/web/src/apps/GoogleSetupGuide.tsx`.
pub const MIN_SEAT: i32 = 64;
pub const MAX_SEAT: i32 = 760;

/// Approximate maximum Latin glyph advance for the shipped English/German
/// copy, in the same CSS-pixel/point units used by the host. The narrower
/// ordered-step column reserves 20 pt for its number marker.
pub const GLYPH_ADVANCE: f32 = 9.5;
pub const STEP_INDENT: f32 = 20.0;
pub const COPY_TOP_INSET: i32 = 8;
pub const COPY_RIGHT_INSET: f32 = 8.0;
pub const BODY_LINE: i32 = 20;
pub const HEADING_LINE: i32 = 17;
pub const BODY_TO_HEADING_GAP: i32 = 8;
pub const HEADING_TO_STEPS_GAP: i32 = 4;
pub const STEP_GAP: i32 = 2;

pub const BODY_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(BODY_LINE as f32);
pub const HEADING_FONT: TextStyle = TextStyle::new(13.0, 600.0).lh(HEADING_LINE as f32);
pub const STEP_FONT: TextStyle = TextStyle::new(14.0, 400.0).lh(BODY_LINE as f32);

/// Minimum WCAG AA contrast for the guide text over its opaque surface.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GoogleSetupGuideProps {
    /// Host-resolved `apps.google.notConfiguredBody`.
    pub body_text: String,
    /// Host-resolved `apps.google.setupHeading`.
    pub heading_text: String,
    /// Host-resolved first setup step.
    pub step_project_text: String,
    /// Host-resolved second setup step.
    pub step_consent_text: String,
    /// Host-resolved, origin-interpolated third setup step.
    pub step_client_text: String,
    /// Host-resolved, origin-interpolated fourth setup step.
    pub step_env_text: String,
    /// Exact host-computed guide height in points, `64..=760`.
    pub seat: i32,
}

impl GoogleSetupGuideProps {
    pub fn steps(&self) -> [&str; 4] {
        [
            &self.step_project_text,
            &self.step_consent_text,
            &self.step_client_text,
            &self.step_env_text,
        ]
    }
}

fn columns(width: f32) -> usize {
    if !width.is_finite() || width <= 0.0 {
        return 1;
    }
    ((width / GLYPH_ADVANCE).floor() as usize).max(1)
}

fn line_count(text: &str, width: f32) -> usize {
    text.chars().count().div_ceil(columns(width)).max(1)
}

/// Mirrors `googleSetupGuideSeat` in `apps/web/src/apps/GoogleSetupGuide.tsx`.
///
/// `copy_width` is the available guide column after the AppsPage and card
/// insets. The copy keeps a small top/right inset, and list items reserve
/// `STEP_INDENT` for their ordered marker.
/// A `None` result means the host must leave its DOM guide visible and omit
/// Rune rather than create an oversized overlay.
pub fn host_seat(props: &GoogleSetupGuideProps, copy_width: f32) -> Option<i32> {
    if !copy_width.is_finite() || copy_width <= 0.0 {
        return None;
    }
    let text_width = (copy_width - COPY_RIGHT_INSET).max(GLYPH_ADVANCE);
    let step_width = (text_width - STEP_INDENT).max(GLYPH_ADVANCE);
    let body_height = line_count(&props.body_text, text_width).saturating_mul(BODY_LINE as usize);
    let heading_height =
        line_count(&props.heading_text, text_width).saturating_mul(HEADING_LINE as usize);
    let steps_height = props
        .steps()
        .iter()
        .map(|step| line_count(step, step_width).saturating_mul(BODY_LINE as usize))
        .fold(0usize, usize::saturating_add);
    let required = (COPY_TOP_INSET as usize)
        .saturating_add(body_height)
        .saturating_add(BODY_TO_HEADING_GAP as usize)
        .saturating_add(heading_height)
        .saturating_add(HEADING_TO_STEPS_GAP as usize)
        .saturating_add(steps_height)
        .saturating_add(STEP_GAP as usize * 3);
    if required > MAX_SEAT as usize {
        None
    } else {
        Some((required.max(MIN_SEAT as usize)) as i32)
    }
}

fn required_text(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("google setup guide needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("google setup guide needs a non-empty `{name}`"));
    }
    Ok(text.to_owned())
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
            "google setup guide `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly the six host-resolved strings and bounded seat.
pub fn parse_props(raw: &str) -> Result<GoogleSetupGuideProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("google setup guide props must be an object".into()),
    };
    let props = GoogleSetupGuideProps {
        body_text: required_text(&value, "bodyText")?,
        heading_text: required_text(&value, "headingText")?,
        step_project_text: required_text(&value, "stepProjectText")?,
        step_consent_text: required_text(&value, "stepConsentText")?,
        step_client_text: required_text(&value, "stepClientText")?,
        step_env_text: required_text(&value, "stepEnvText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 7 {
        return Err("google setup guide needs exactly six text fields and seat".into());
    }
    Ok(props)
}

pub struct GoogleSetupGuideState {
    pub props: GoogleSetupGuideProps,
    #[cfg(not(target_arch = "wasm32"))]
    review_width: f32,
}

impl GoogleSetupGuideState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(_host: rune::web::IslandHost, props: GoogleSetupGuideProps) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: GoogleSetupGuideProps) -> Self {
        Self {
            props,
            review_width: 332.0,
        }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut GoogleSetupGuideState,
    props: GoogleSetupGuideProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

pub fn fill(tokens: &Tokens) -> rune::Color {
    tokens.bg_surface()
}

fn body_ink(tokens: &Tokens) -> rune::Color {
    let muted = tokens.text_muted();
    if tokens.contrast(muted, fill(tokens)) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = tokens.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if tokens.contrast(candidate, fill(tokens)) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

fn text_line(value: &str, key: String, font: TextStyle, color: rune::Color) -> El {
    text(value.to_owned())
        .key(key)
        .w_full()
        .min_w(0.0)
        .wrap_anywhere()
        .align(Align::Start)
        .font(font)
        .color(color)
        .a11y_hidden()
}

fn guide_content(state: &GoogleSetupGuideState, tokens: &Tokens) -> El {
    let props = &state.props;
    let muted = body_ink(tokens);
    let mut list = col()
        .key("google-setup-guide-steps")
        .w_full()
        .gap(STEP_GAP as f32)
        .a11y_hidden();
    for (index, step) in props.steps().iter().enumerate() {
        list = list.child(
            row()
                .key(format!("google-setup-guide-step-row-{}", index + 1))
                .w_full()
                .items_start()
                .a11y_hidden()
                .child(
                    text(format!("{}.", index + 1))
                        .key(format!("google-setup-guide-step-number-{}", index + 1))
                        .w(STEP_INDENT)
                        .font(STEP_FONT)
                        .color(muted)
                        .a11y_hidden(),
                )
                .child(
                    text_line(
                        step,
                        format!("google-setup-guide-step-text-{}", index + 1),
                        STEP_FONT,
                        muted,
                    )
                    .shrink()
                    .max_w_frac(1.0),
                ),
        );
    }

    col()
        .key("google-setup-guide")
        .test_id("google-setup-guide")
        .w_full()
        .h_full()
        .pt(COPY_TOP_INSET as f32)
        .pr(COPY_RIGHT_INSET)
        .gap(BODY_TO_HEADING_GAP as f32)
        .fill(fill(tokens))
        .a11y_hidden()
        .child(text_line(
            &props.body_text,
            "google-setup-guide-body".to_owned(),
            BODY_FONT,
            muted,
        ))
        .child(
            col()
                .key("google-setup-guide-section")
                .w_full()
                .gap(HEADING_TO_STEPS_GAP as f32)
                .a11y_hidden()
                .child(text_line(
                    &props.heading_text,
                    "google-setup-guide-heading".to_owned(),
                    HEADING_FONT,
                    tokens.text_primary(),
                ))
                .child(list),
        )
}

/// Production island view: an opaque overlay on the host's matching surface.
pub fn view(state: &GoogleSetupGuideState, cx: &mut Cx<GoogleSetupGuideState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    guide_content(state, &tokens)
}

#[cfg(not(target_arch = "wasm32"))]
fn resolved_props(locale: &str, copy_width: f32) -> GoogleSetupGuideProps {
    let index = crate::i18n::locale_index(locale);
    let resolve = |name| crate::i18n::text_in(index, crate::i18n::key(name)).to_owned();
    let origin = "https://openchat.example";
    let mut props = GoogleSetupGuideProps {
        body_text: resolve("apps.google.notConfiguredBody"),
        heading_text: resolve("apps.google.setupHeading"),
        step_project_text: resolve("apps.google.setupStepProject"),
        step_consent_text: resolve("apps.google.setupStepConsent"),
        step_client_text: resolve("apps.google.setupStepClient").replace("{origin}", origin),
        step_env_text: resolve("apps.google.setupStepEnv").replace("{origin}", origin),
        seat: MIN_SEAT,
    };
    props.seat = host_seat(&props, copy_width).expect("review copy fits the safe seat");
    props
}

#[cfg(not(target_arch = "wasm32"))]
fn review_state() -> GoogleSetupGuideState {
    GoogleSetupGuideState::from_props(resolved_props("en", 332.0))
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_en_narrow(state: &mut GoogleSetupGuideState) {
    state.props = resolved_props("en", 332.0);
    state.review_width = 332.0;
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_en_desktop(state: &mut GoogleSetupGuideState) {
    state.props = resolved_props("en", 710.0);
    state.review_width = 710.0;
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_de_narrow(state: &mut GoogleSetupGuideState) {
    state.props = resolved_props("de", 332.0);
    state.review_width = 332.0;
}

#[cfg(not(target_arch = "wasm32"))]
fn scene_de_desktop(state: &mut GoogleSetupGuideState) {
    state.props = resolved_props("de", 710.0);
    state.review_width = 710.0;
}

#[cfg(not(target_arch = "wasm32"))]
const REVIEW_SCENES: &[(&str, fn(&mut GoogleSetupGuideState))] = &[
    ("en-narrow", scene_en_narrow),
    ("en-desktop", scene_en_desktop),
    ("de-narrow", scene_de_narrow),
    ("de-desktop", scene_de_desktop),
];

#[cfg(not(target_arch = "wasm32"))]
fn review_view(state: &GoogleSetupGuideState, cx: &mut Cx<GoogleSetupGuideState>) -> El {
    let tokens = Tokens::resolve(cx.system_dark());
    row()
        .key("google-setup-guide-review-frame")
        .w_full()
        .h_full()
        .fill(tokens.bg_app())
        .child(el().w(29.0).h_full())
        .child(
            col()
                .key("google-setup-guide-review-surface")
                .w(state.review_width)
                .h(state.props.seat as f32)
                .fill(fill(&tokens))
                .child(guide_content(state, &tokens)),
        )
}

#[cfg(not(target_arch = "wasm32"))]
fn review_spec() -> rune::AppSpec<GoogleSetupGuideState> {
    rune::AppSpec {
        scenes: REVIEW_SCENES,
        ..rune::AppSpec::new(
            "OpenChat Google Setup Guide",
            (390.0, 760.0),
            review_state,
            review_view,
        )
    }
}

/// Native capture entry (see `capture-google-setup-guide-review.sh`).
#[cfg(not(target_arch = "wasm32"))]
pub fn run_google_setup_guide_review() {
    rune::run(review_spec());
}

#[cfg(test)]
#[path = "google_setup_guide_tests.rs"]
mod tests;
