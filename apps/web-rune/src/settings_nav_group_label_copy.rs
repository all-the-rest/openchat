//! Uppercased static group label of `SettingsNav` as one Rune island
//! (#165, #261). One `openchat-settings-nav-group-label-copy` instance is
//! mounted per non-empty group from the 6 static `SETTINGS_GROUPS` in
//! `apps/web/src/settings/sections.ts`, in both the desktop sidebar mount
//! (`SettingsLayout.tsx`, `bg-app`) and the mobile drawer mount
//! (`SettingsIndexDrawer.tsx`, `bg-sidebar`). Host CSS defines
//! `--oc-bg-app` and `--oc-bg-sidebar` identically in both themes, so one
//! opaque `bg_app` fill matches both mounts with no visible seam (Rune's own
//! `assets/theme.json` dark tokens differ by 4/255; no surface prop crosses).
//!
//! The React host keeps `useId`, query state and case-insensitive filtering,
//! the `sr-only` label + `input[data-testid="settings-search"]` + `searchRef`,
//! the dynamic `settings-search-empty`, `<nav aria-label data-testid>`, the
//! `<section>` frames with `aria-labelledby`, the `<ul>`/`NavLink` rows with
//! `LINK`/`LINK_ACTIVE`, `onNavigate` and all i18n. Only the `<h2>` text is
//! painted here, inside an `aria-hidden` overlay that covers the host `px-3
//! pb-1` heading box alone: `px-3` is mirrored by root `.px(12.0)` (no `pt`),
//! and the 4 pt `pb-1` belongs in the seat as a blank fill at the root bottom.
//! The `id` on the host `<h2>` (the sole accessible label target for
//! `aria-labelledby`) stays host-side, as do the 2 pt `gap-0.5` on `<ul>` and
//! the 16 pt `gap-4` between `<section>`s. When the conservative estimate
//! exceeds 120 pt, the host keeps the `break-words` DOM copy visible and does
//! not mount the island.
//!
//! Props are strictly `{labelText, seat}`: `labelText` is host-resolved
//! `t(group.label).toUpperCase()` (mirroring the host `uppercase` CSS class,
//! which remains idempotently on the `<h2>`), and `seat` is the exact integer
//! from `settingsNavGroupLabelCopySeat(labelText)` in `SettingsNav.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT` and `host_seat` here. No query, `group.id`,
//! route or callback crosses the boundary. The root is `.a11y_hidden()` with
//! no tab stops, so the host `<h2>` remains the sole accessible heading.
//! `apply_props` updates group surfaces in place without remount.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Narrowest 320 px viewport overlay width: mobile drawer
/// `SettingsIndexDrawer.tsx:54` `w-[340px] max-w-[85vw]` → 272 px, − 1 pt
/// `border-e`, − 24 pt `p-3` = **247 pt** for `SettingsNav` and its overlay.
/// Desktop `lg:w-64` = 256 pt overlay.
pub const CANVAS_WIDTH: f32 = 247.0;
/// Host `<h2>` `px-3` (12 pt each side), mirrored on the Rune root; no `pt`.
pub const PAD_X: f32 = 12.0;
/// Narrowest group-label text column after `px-3` (24 pt): 247 − 24 = 223 pt
/// (desktop sidebar: 256 − 24 = 232 pt).
pub const TEXT_WIDTH: f32 = CANVAS_WIDTH - 2.0 * PAD_X;
/// Conservative code-point columns for the narrowest 223 pt text column:
/// 223 / 16 = 13.9375 pt/col ≥ one full-width 13 px em + 0.325 pt
/// `tracking-wide` (`0.025em`) = 13.325 pt/col. 17 cols would give 13.12
/// pt/col and is unsafe. Mirrored by `SettingsNav.tsx`.
pub const GROUP_COLUMNS: usize = 16;

/// React's `text-xs font-medium uppercase tracking-wide` with
/// `--text-xs--line-height: 1.0625rem` (13 px, 500, 17 px; `tracking-wide`
/// 0.025em = 0.325 pt), matching `shortcuts_help_group.rs`.
pub const LABEL_FONT: TextStyle = TextStyle::new(13.0, 500.0)
    .lh(17.0)
    .tracking(0.325);
pub const LABEL_LINE: i32 = 17;
/// Host `<h2>` `pb-1` (4 pt), included in the seat and left blank at the
/// bottom of the root fill.
pub const BOTTOM_PAD: f32 = 4.0;

/// Host seat bounds in points, mirrored by
/// `SETTINGS_NAV_GROUP_LABEL_COPY_MIN_SEAT` / `MAX_SEAT` and
/// `settingsNavGroupLabelCopySeat` in `SettingsNav.tsx`.
pub const MIN_SEAT: i32 = 21;
pub const MAX_SEAT: i32 = 120;

/// Minimum WCAG AA contrast for the label ink in both themes.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SettingsNavGroupLabelCopyProps {
    /// Host-localized, host-uppercased group label, e.g.
    /// "DATA & PRIVACY" / "DATEN & DATENSCHUTZ".
    pub label_text: String,
    /// Exact host-computed `<h2>` box height in points, 21..=120; oversized
    /// copy is kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `settingsNavGroupLabelCopySeat(labelText)` in
/// `SettingsNav.tsx`: 17 pt per `text-xs` line over 16 conservative
/// code-point columns plus 4 pt `pb-1`, floored at 21 pt (formula minimum),
/// returning `None` above 120 pt.
pub fn host_seat(label: &str) -> Option<i32> {
    let lines = label.chars().count().div_ceil(GROUP_COLUMNS).max(1);
    let required = (LABEL_LINE as usize)
        .saturating_mul(lines)
        .saturating_add(BOTTOM_PAD as usize);
    if required > MAX_SEAT as usize {
        None
    } else {
        Some((required.max(MIN_SEAT as usize)) as i32)
    }
}

fn required_non_empty(value: &Value, name: &str) -> Result<String, String> {
    let text = value
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("settings nav group label copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!(
            "settings nav group label copy needs a non-empty `{name}`"
        ));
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
            "settings nav group label copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `labelText` and `seat`, rejecting missing or extra
/// fields.
pub fn parse_props(raw: &str) -> Result<SettingsNavGroupLabelCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("settings nav group label copy props must be an object".into()),
    };
    let props = SettingsNavGroupLabelCopyProps {
        label_text: required_non_empty(&value, "labelText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 2 {
        return Err("settings nav group label copy needs exactly labelText and seat".into());
    }
    Ok(props)
}

pub struct SettingsNavGroupLabelCopyState {
    pub props: SettingsNavGroupLabelCopyProps,
}

impl SettingsNavGroupLabelCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: SettingsNavGroupLabelCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: SettingsNavGroupLabelCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut SettingsNavGroupLabelCopyState,
    props: SettingsNavGroupLabelCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque `bg_app` matching host CSS `--oc-bg-app == --oc-bg-sidebar` in both
/// themes, so the same fill suits the desktop sidebar and the mobile drawer.
pub fn fill(t: &Tokens) -> Color {
    t.bg_app()
}

/// Opaque AA-safe ink derived from `text_muted`, darkened toward
/// `text_primary` in 5% steps until it clears 4.5:1 on `bg_app` (3.15:1 raw
/// light, 4.85:1 raw dark), mirroring `shortcuts_help_group.rs`.
pub fn label_ink(t: &Tokens) -> Color {
    let bg = fill(t);
    let muted = t.text_muted();
    if t.contrast(muted, bg) >= MIN_TEXT_CONTRAST {
        return muted;
    }
    let primary = t.text_primary();
    for step in (1..=19).rev() {
        let candidate = opaque_over(muted.alpha(step as f32 / 20.0), primary);
        if t.contrast(candidate, bg) >= MIN_TEXT_CONTRAST {
            return candidate;
        }
    }
    primary
}

pub fn view(
    state: &SettingsNavGroupLabelCopyState,
    cx: &mut Cx<SettingsNavGroupLabelCopyState>,
) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No `center_y()` (wave-6 R2): top- and left-aligned with the host h2.
    // No scroll viewport inside `aria-hidden`: the host reserves the exact
    // conservative seat, and `.wrap_anywhere()` handles long localized copy.
    // `.px(12.0)` mirrors the host `px-3`; no `pt` (label starts at y=0), and
    // the host `pb-1` (4 pt) stays as blank fill at the bottom of the root.
    col()
        .key("settings-nav-group-label-copy")
        .test_id("settings-nav-group-label-copy")
        .w_full()
        .h_full()
        .px(PAD_X)
        .fill(fill(&t))
        .a11y_hidden()
        .child(
            text(p.label_text.clone())
                .key("settings-nav-group-label-copy-label")
                .test_id("settings-nav-group-label-copy-label")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(LABEL_FONT)
                .color(label_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en uppercased group label and its exact
/// `settingsNavGroupLabelCopySeat` result (21 pt).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "labelText": "DATA & PRIVACY",
    "seat": 21
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> SettingsNavGroupLabelCopyState {
    SettingsNavGroupLabelCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_settings_nav_group_label_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Settings Nav Group Label Copy",
        (CANVAS_WIDTH, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "settings_nav_group_label_copy_tests.rs"]
mod tests;
