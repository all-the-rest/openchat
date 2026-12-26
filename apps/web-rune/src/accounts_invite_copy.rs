//! The `h3` + `p` copy of `AccountsInviteCard` as one Rune island (#165, #261).
//! The React host keeps the card `<div data-testid="accounts-invite">` with its
//! `rounded-card border border-subtle bg-surface p-4` frame, the always-mounted
//! `sr-only` `role="status"` live region (`invite-live`), the create button
//! (`invite-create`, disabled/aria-busy/min-h-11), the revealed-link block
//! (`invite-reveal`, `alert-warning`, read-only `invite-url` input,
//! `invite-copy` button), the `invite-error` alert, all state/clipboard logic
//! and i18n. Only the two localized copy lines are painted here, inside an
//! `aria-hidden` `pointer-events-none absolute inset-x-0 top-0` overlay that
//! ends strictly before the `mt-3` create button and the reveal input.
//!
//! Props are strictly `{titleText, descriptionText, seat}`: both strings are
//! host-resolved via `t("invites.createTitle")` /
//! `t("invites.createDescription")` and `seat` is the exact integer from
//! `accountsInviteCopySeat(title, description)` in `AccountsInviteCard.tsx`,
//! mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` here. No invite URL, token,
//! clipboard value, error code, id, event or credential ever crosses the
//! boundary. The root is `.a11y_hidden()` with no tab stops, so the host's
//! `h3`/`p` and live region remain the sole accessible representation.

use rune::rune_json::{self, Value};
use rune::tok::TextStyle;
use rune::{Align, Color, Cx, El, col, text};

use crate::theme::{Tokens, opaque_over};

/// Host seat bounds in points, mirrored by `accountsInviteCopySeat` in
/// `AccountsInviteCard.tsx`.
pub const MIN_SEAT: i32 = 41;
pub const MAX_SEAT: i32 = 160;

/// Conservative code-point columns for the narrowest 254 pt invite-card copy
/// column (320 px viewport − 32 pt `RuneAccountsPage` `px-4` − 32 pt card `p-4`
/// − 2 pt card `border`). Mirrored by `AccountsInviteCard.tsx`. At 18 title
/// columns each column gets 14.11 pt (> 10.5 pt em at 14 px semibold), and at
/// 24 description columns each gets 10.58 pt (> 9.75 pt em at 13 px regular),
/// leaving margin for wide glyphs.
pub const TITLE_COLUMNS: usize = 18;
pub const DESCRIPTION_COLUMNS: usize = 24;

/// React's `text-sm font-semibold` / `--text-sm--line-height` (14 px, 600,
/// 20 px) and `text-xs` / `--text-xs--line-height` (13 px, 400, 17 px).
pub const TITLE_FONT: TextStyle = TextStyle::new(14.0, 600.0).lh(20.0);
pub const DESCRIPTION_FONT: TextStyle = TextStyle::new(13.0, 400.0).lh(17.0);

/// Host `mt-1` gap between the `h3` and the `p`, line heights in points.
pub const GAP: f32 = 4.0;
pub const TITLE_LINE: i32 = 20;
pub const DESCRIPTION_LINE: i32 = 17;

/// Minimum WCAG AA contrast for both lines on the opaque `bg_surface` canvas.
pub const MIN_TEXT_CONTRAST: f32 = 4.5;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountsInviteCopyProps {
    /// Host-resolved `invites.createTitle`.
    pub title_text: String,
    /// Host-resolved `invites.createDescription`.
    pub description_text: String,
    /// Exact host-computed copy height in points, 41..=160; oversized copy is
    /// kept in host DOM and never passed as island props.
    pub seat: i32,
}

/// Exact mirror of `accountsInviteCopySeat(titleText, descriptionText)` in
/// `AccountsInviteCard.tsx`: 20 pt per `text-sm` title line over 18 conservative
/// columns, 4 pt `mt-1`, and 17 pt per `text-xs` description line over 24
/// columns, floored at 41 pt. Returns `None` when the uncapped height exceeds
/// 160 pt so the host omits the island and keeps the DOM copy visible.
pub fn host_seat(title: &str, description: &str) -> Option<i32> {
    let title_lines = title.chars().count().div_ceil(TITLE_COLUMNS).max(1);
    let description_lines = description.chars().count().div_ceil(DESCRIPTION_COLUMNS).max(1);
    let required = (TITLE_LINE as usize)
        .saturating_mul(title_lines)
        .saturating_add(GAP as usize)
        .saturating_add((DESCRIPTION_LINE as usize).saturating_mul(description_lines));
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
        .ok_or_else(|| format!("accounts invite copy needs a string `{name}`"))?;
    if text.trim().is_empty() {
        return Err(format!("accounts invite copy needs a non-empty `{name}`"));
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
            "accounts invite copy `seat` must be an integer in {MIN_SEAT}..={MAX_SEAT}"
        )),
    }
}

/// Strictly decodes exactly `titleText`, `descriptionText` and `seat`,
/// rejecting missing or extra fields (in particular any invite URL or error).
pub fn parse_props(raw: &str) -> Result<AccountsInviteCopyProps, String> {
    let value: Value =
        rune_json::parse_owned(raw).map_err(|err| format!("invalid props JSON: {err}"))?;
    let fields = match &value {
        Value::Object(fields) => fields,
        _ => return Err("accounts invite copy props must be an object".into()),
    };
    let props = AccountsInviteCopyProps {
        title_text: required_non_empty(&value, "titleText")?,
        description_text: required_non_empty(&value, "descriptionText")?,
        seat: seat(&value)?,
    };
    if fields.len() != 3 {
        return Err(
            "accounts invite copy needs exactly titleText, descriptionText and seat".into(),
        );
    }
    Ok(props)
}

pub struct AccountsInviteCopyState {
    pub props: AccountsInviteCopyProps,
}

impl AccountsInviteCopyState {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn from_host(
        _host: rune::web::IslandHost,
        props: AccountsInviteCopyProps,
    ) -> Self {
        Self { props }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn from_props(props: AccountsInviteCopyProps) -> Self {
        Self { props }
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn apply_props(
    state: &mut AccountsInviteCopyState,
    props: AccountsInviteCopyProps,
    tx: &mut rune::Tx,
) {
    state.props = props;
    tx.invalidate_memos_by_prefix("");
    tx.request_urgent_frame();
}

/// Opaque card background matching the host `bg-surface`, with no island border
/// (the host card's `border-subtle` stays sole).
pub fn fill(t: &Tokens) -> Color {
    t.bg_surface()
}

/// Opaque AA-safe ink starting from `text_muted` and darkened toward
/// `text_primary` when it falls below 4.5:1 on `bg_surface` (3.23:1 light,
/// 4.48:1 dark), mirroring `library_empty_copy`.
pub fn description_ink(t: &Tokens) -> Color {
    let muted = t.text_muted();
    if t.contrast(muted, fill(t)) >= MIN_TEXT_CONTRAST {
        muted
    } else {
        opaque_over(muted.alpha(0.60), t.text_primary())
    }
}

pub fn view(state: &AccountsInviteCopyState, cx: &mut Cx<AccountsInviteCopyState>) -> El {
    let t = Tokens::resolve(cx.system_dark());
    let p = &state.props;
    // No scroll viewport: the host-sized seat fits every localized line at the
    // narrowest 320 px column. Top- and left-aligned (no `center_y`), matching
    // the host h3 / p block.
    col()
        .key("accounts-invite-copy")
        .test_id("accounts-invite-copy")
        .w_full()
        .h_full()
        .gap(GAP)
        .fill(fill(&t))
        // The host h3 / p are the sole accessible representation; hiding the
        // mirror avoids duplicate text and adds no tab stops.
        .a11y_hidden()
        .child(
            text(p.title_text.clone())
                .key("accounts-invite-copy-title")
                .test_id("accounts-invite-copy-title")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(TITLE_FONT)
                .color(t.text_primary())
                .a11y_hidden(),
        )
        .child(
            text(p.description_text.clone())
                .key("accounts-invite-copy-description")
                .test_id("accounts-invite-copy-description")
                .w_full()
                .min_w(0.0)
                .wrap_anywhere()
                .align(Align::Start)
                .font(DESCRIPTION_FONT)
                .color(description_ink(&t))
                .a11y_hidden(),
        )
}

/// Native preview uses the real en strings and their exact
/// `accountsInviteCopySeat` result (1 title line + 4 pt + 3 description lines).
#[cfg(not(target_arch = "wasm32"))]
const DEMO_PROPS: &str = r#"{
    "titleText": "Invite a user",
    "descriptionText": "Create a one-time link that lets someone join this deployment as a user.",
    "seat": 75
}"#;

#[cfg(not(target_arch = "wasm32"))]
fn demo_state() -> AccountsInviteCopyState {
    AccountsInviteCopyState::from_props(parse_props(DEMO_PROPS).expect("valid demo props"))
}

/// Native preview entry (see `main.rs`).
#[cfg(not(target_arch = "wasm32"))]
#[allow(dead_code)]
pub fn run_accounts_invite_copy() {
    let seat = demo_state().props.seat as f32;
    rune::run(rune::AppSpec::new(
        "OpenChat Accounts Invite Copy",
        (254.0, seat),
        demo_state,
        view,
    ));
}

#[cfg(test)]
#[path = "accounts_invite_copy_tests.rs"]
mod tests;
