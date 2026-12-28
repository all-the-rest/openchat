//! Settings overview (#165/#261). Only retain fields rendered here; never
//! surface raw fetch errors or a server-supplied validation explanation.
//! Loading is text-only; an empty configured chain paints no entries.

#[cfg(target_arch = "wasm32")]
use crate::app_router::{Route, SettingsSection};
use crate::{
    app::AppState,
    components::button::{self, ButtonVariant},
    i18n,
    kit_adapter::kit_from_tokens,
    theme::Tokens,
};
use rune::{Cx, El, TextStyle, Tx, col, row, rune_json::Value, text, tok::type_};

const HEADING: &str = "settings-fallback-heading";
const RETRY: &str = "settings-index-fallback-retry";
const SMALL: TextStyle = TextStyle::new(12.0, 400.0).lh(16.0);

#[derive(Debug, PartialEq)]
pub struct ServerInfoSimplified {
    version: Option<String>,
    reachable: bool,
    dictation: bool,
    artifacts: bool,
}

fn response(status: u16, body: &str) -> Option<Value> {
    if !(200..300).contains(&status) {
        return None;
    }
    rune::rune_json::parse_owned(body).ok()
}

pub fn info_from(status: u16, body: &str) -> Option<ServerInfoSimplified> {
    let v = response(status, body)?;
    Some(ServerInfoSimplified {
        version: v
            .get("server")
            .and_then(|s| s.get("version"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        reachable: v.get("host")?.get("reachable")?.as_bool()?,
        dictation: v.get("dictation")?.get("enabled")?.as_bool()?,
        artifacts: v.get("artifacts")?.get("available")?.as_bool()?,
    })
}

struct Entry {
    provider: String,
    model: String,
    variant: Option<String>,
    free: Option<bool>,
}

pub struct FallbackStatus {
    configured: bool,
    invalid: bool,
    reason: Option<(&'static str, &'static str)>,
    chain: Vec<Entry>,
    cap: f64,
    paid: f64,
    total: f64,
    ledger_error: bool,
}

pub fn fallback_from(status: u16, body: &str) -> Option<FallbackStatus> {
    let v = response(status, body)?;
    let chain = v
        .get("chain")?
        .as_array()?
        .iter()
        .map(|e| {
            Some(Entry {
                provider: e.get("providerID")?.as_str()?.to_owned(),
                model: e.get("modelID")?.as_str()?.to_owned(),
                variant: e.get("variant").and_then(Value::as_str).map(str::to_owned),
                free: e.get("isFree").and_then(Value::as_bool),
            })
        })
        .collect::<Option<Vec<_>>>()?;
    let reason = match v.get("invalidReasonCode").and_then(Value::as_str) {
        Some("chain_json") => Some(("chain_json", "settings.fallbackInvalidChainJson")),
        Some("chain_shape") => Some(("chain_shape", "settings.fallbackInvalidChainShape")),
        Some("entry") => Some(("entry", "settings.fallbackInvalidEntry")),
        _ => None,
    };
    Some(FallbackStatus {
        configured: v.get("configured")?.as_bool()?,
        invalid: v.get("invalid")?.as_bool()?,
        reason,
        chain,
        cap: v.get("paidDailyCap")?.as_f64()?,
        paid: v.get("paidTurnsToday")?.as_f64()?,
        total: v.get("turnsToday")?.as_f64()?,
        ledger_error: v
            .get("ledgerError")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

#[derive(Default)]
pub enum InfoLoad {
    #[default]
    Loading,
    Loaded(ServerInfoSimplified),
    Failed,
}
#[derive(Default)]
pub enum FallbackLoad {
    #[default]
    Loading,
    Ready(Box<FallbackStatus>),
    Error,
}
#[derive(Default)]
pub struct IndexState {
    info: InfoLoad,
    fallback: FallbackLoad,
    #[cfg(any(test, target_arch = "wasm32"))]
    visit: u64,
    attempt: u64,
}

impl IndexState {
    fn begin_fallback(&mut self) -> u64 {
        self.fallback = FallbackLoad::Loading;
        self.attempt = self.attempt.wrapping_add(1);
        self.attempt
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn begin(&mut self) -> (u64, u64) {
        self.info = InfoLoad::Loading;
        self.visit = self.visit.wrapping_add(1);
        (self.visit, self.begin_fallback())
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_info(&mut self, visit: u64, result: Option<ServerInfoSimplified>) -> bool {
        if self.visit != visit {
            return false;
        }
        self.info = result.map_or(InfoLoad::Failed, InfoLoad::Loaded);
        true
    }

    #[cfg(any(test, target_arch = "wasm32"))]
    fn finish_fallback(
        &mut self,
        attempt: u64,
        result: Option<FallbackStatus>,
    ) -> Option<&'static str> {
        if self.attempt != attempt {
            return None;
        }
        if let Some(data) = result {
            self.fallback = FallbackLoad::Ready(Box::new(data));
            Some(HEADING)
        } else {
            self.fallback = FallbackLoad::Error;
            Some(RETRY)
        }
    }
}

#[cfg(target_arch = "wasm32")]
async fn load<T>(url: &str, parse: fn(u16, &str) -> Option<T>) -> Option<T> {
    let request = crate::bridge::FetchRequest {
        method: "GET".into(),
        url: url.into(),
        body: None,
    };
    let res = crate::bridge::fetch(&request).await.ok()?;
    parse(res.status, &res.body)
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn spawn_index_loads(state: &mut AppState) {
    if !matches!(state.route, Route::Settings(SettingsSection::Index)) {
        return;
    }
    let Some(handle) = state.handle.clone() else {
        return;
    };
    let (visit, attempt) = state.settings_index.begin();
    spawn_fallback(handle.clone(), attempt, false);
    wasm_bindgen_futures::spawn_local(async move {
        let info = load("/api/info", info_from).await;
        handle.update_if(move |state, _tx| {
            matches!(state.route, Route::Settings(SettingsSection::Index))
                && state.settings_index.finish_info(visit, info)
        });
    });
}

#[cfg(target_arch = "wasm32")]
fn spawn_fallback(handle: rune::AppHandle<AppState>, attempt: u64, retry: bool) {
    wasm_bindgen_futures::spawn_local(async move {
        let result = load("/api/fallback", fallback_from).await;
        handle.update_if(move |state, tx| {
            if !matches!(state.route, Route::Settings(SettingsSection::Index)) {
                return false;
            }
            let Some(target) = state.settings_index.finish_fallback(attempt, result) else {
                return false;
            };
            if retry {
                settle_retry_focus(tx, target);
            }
            true
        });
    });
}

/// Retry parks focus on the status region; the completion settles to the
/// resolved target only while focus is still displaced (parked there or
/// nowhere) — focus the user placed elsewhere meanwhile is never stolen
/// (React `useSettleFocus`).
fn settle_retry_focus(tx: &mut Tx, target: &str) {
    let displaced = matches!(tx.focused(), None | Some("fallback-status"));
    if displaced {
        tx.focus(target, false);
    }
}

fn retry_fallback(state: &mut AppState, tx: &mut Tx) {
    tx.focus("fallback-status", false);
    let _attempt = state.settings_index.begin_fallback();
    #[cfg(target_arch = "wasm32")]
    if let Some(handle) = state.handle.clone() {
        spawn_fallback(handle, _attempt, true);
    }
}

fn tr(key: &str) -> &'static str {
    i18n::text(i18n::key(key))
}
fn heading(id: &'static str, label: &str, t: &Tokens) -> El {
    text(tr(label))
        .key(id)
        .test_id(id)
        .role("heading")
        .level(2)
        .focusable(true)
        .tab_index(-1)
        .font(TextStyle::new(14.0, 600.0).lh(20.0))
        .color(t.text_secondary())
}
fn line(content: El, t: &Tokens) -> El {
    col()
        .w_full()
        .child(
            content
                .w_full()
                .py(8.0)
                .items_center()
                .justify_between()
                .gap(16.0),
        )
        .child(row().w_full().h(1.0).fill(t.border_subtle()).a11y_hidden())
}
fn pair(id: &'static str, label: &str, value: &str, t: &Tokens) -> El {
    line(
        row()
            .child(
                text(tr(label))
                    .key(format!("{id}-label"))
                    .min_w(0.0)
                    .truncate()
                    .font(type_::BODY)
                    .color(t.text_secondary()),
            )
            .child(
                text(value.to_owned())
                    .key(id)
                    .test_id(id)
                    .min_w(0.0)
                    .truncate()
                    .font(type_::BODY)
                    .color(t.text_primary()),
            ),
        t,
    )
}
fn server(info: &InfoLoad, t: &Tokens) -> El {
    let root = col()
        .key("server-status")
        .test_id("server-status")
        .w_full()
        .gap(8.0)
        .child(heading(
            "settings-section-index",
            "settings.serverStatus",
            t,
        ));
    let InfoLoad::Loaded(info) = info else {
        return root.child(
            text(tr("settings.loadFailed"))
                .key("status-failed")
                .font(type_::BODY)
                .color(t.danger()),
        );
    };
    let availability = |yes| {
        tr(if yes {
            "settings.available"
        } else {
            "settings.unavailable"
        })
    };
    root.child(
        col()
            .w_full()
            .child(pair(
                "status-version",
                "settings.version",
                info.version
                    .as_deref()
                    .unwrap_or_else(|| availability(false)),
                t,
            ))
            .child(pair(
                "status-host",
                "settings.hostReachable",
                tr(if info.reachable {
                    "settings.hostReachable"
                } else {
                    "settings.hostUnreachable"
                }),
                t,
            ))
            .child(pair(
                "status-dictation",
                "settings.dictation",
                availability(info.dictation),
                t,
            ))
            .child(pair(
                "status-documents",
                "settings.documents",
                availability(info.artifacts),
                t,
            )),
    )
}

fn format_number(n: f64) -> String {
    if n == 0.0 { "0".into() } else { n.to_string() }
}
fn cap_text(cap: f64) -> String {
    if cap == 0.0 {
        return tr("settings.fallbackCapOff").into();
    }
    let raw = format_number(cap);
    let Ok(decimal) = raw.parse::<rune_i18n::Decimal>() else {
        return raw;
    };
    i18n::format(
        i18n::key("settings.fallbackCapValue"),
        &[("cap", i18n::Arg::Decimal(&decimal))],
    )
}
fn entry_row(index: usize, entry: &Entry, t: &Tokens) -> El {
    let mut details = row().items_center().gap(8.0);
    if let Some(variant) = &entry.variant {
        let label = i18n::format(
            i18n::key("settings.fallbackVariant"),
            &[("variant", i18n::Arg::Text(variant))],
        );
        details = details.child(
            text(label)
                .key(format!("fallback-variant-{index}"))
                .font(SMALL)
                .color(t.text_muted()),
        );
    }
    if entry.free == Some(true) {
        details = details.child(
            text(tr("settings.fallbackFree"))
                .key(format!("fallback-free-{index}"))
                .font(SMALL)
                .color(t.text_muted())
                .px(6.0)
                .radius(8.0)
                .border(1.0, t.border_subtle()),
        );
    }
    let name = row()
        .min_w(0.0)
        .items_center()
        .gap(8.0)
        .child(
            text(format!("{}.", index + 1))
                .font(SMALL)
                .color(t.text_muted()),
        )
        .child(
            text(format!("{}/{}", entry.provider, entry.model))
                .key(format!("fallback-model-{index}"))
                .min_w(0.0)
                .truncate()
                .font(SMALL.mono())
                .color(t.text_primary()),
        );
    line(row().child(name).child(details), t)
        .key(format!("fallback-entry-{index}"))
        .test_id("fallback-entry")
}
fn ready(mut root: El, data: &FallbackStatus, t: &Tokens) -> El {
    if data.ledger_error {
        root = root.child(
            text(tr("settings.fallbackLedgerError"))
                .key("fallback-ledger-error")
                .test_id("fallback-ledger-error")
                .role("alert")
                .font(type_::BODY)
                .color(t.warning()),
        );
    }
    if data.invalid {
        let mut alert = col()
            .key("fallback-invalid")
            .test_id("fallback-invalid")
            .role("alert")
            .child(
                text(tr("settings.fallbackInvalid"))
                    .font(type_::BODY)
                    .color(t.warning()),
            );
        if let Some((code, label)) = data.reason {
            alert = alert
                .child(
                    text(tr(label))
                        .key("fallback-invalid-detail")
                        .font(type_::BODY)
                        .color(t.warning()),
                )
                .child(
                    text(code)
                        .key("fallback-invalid-code")
                        .test_id("fallback-invalid-code")
                        .font(SMALL.mono())
                        .color(t.text_muted()),
                );
        }
        return root.child(alert);
    }
    if !data.configured {
        return root.child(
            text(tr("settings.fallbackUnconfigured"))
                .key("fallback-unconfigured")
                .test_id("fallback-unconfigured")
                .font(type_::BODY)
                .color(t.text_muted()),
        );
    }
    let mut chain = col()
        .w_full()
        .key("fallback-chain")
        .test_id("fallback-chain");
    for (i, entry) in data.chain.iter().enumerate() {
        chain = chain.child(entry_row(i, entry, t));
    }
    root.child(chain).child(
        col()
            .w_full()
            .child(pair(
                "fallback-cap",
                "settings.fallbackPaidCap",
                &cap_text(data.cap),
                t,
            ))
            .child(pair(
                "fallback-paid-today",
                "settings.fallbackPaidTurnsToday",
                &format_number(data.paid),
                t,
            ))
            .child(pair(
                "fallback-turns-today",
                "settings.fallbackTurnsToday",
                &format_number(data.total),
                t,
            ))
            .child(
                text(tr("settings.fallbackReadOnly"))
                    .key("fallback-read-only")
                    .pt(4.0)
                    .font(SMALL)
                    .color(t.text_muted()),
            ),
    )
}
fn fallback(load: &FallbackLoad, t: &Tokens) -> El {
    let root = col()
        .w_full()
        .key("fallback-settings")
        .test_id("fallback-settings")
        .gap(8.0)
        .child(
            col().child(heading(HEADING, "settings.fallback", t)).child(
                text("")
                    .key("fallback-status")
                    .test_id("fallback-status")
                    .role("status")
                    .min_h(20.0)
                    .focusable(true)
                    .tab_index(-1),
            ),
        );
    match load {
        FallbackLoad::Loading => root.child(
            text(tr("settings.loading"))
                .key("fallback-loading")
                .test_id("fallback-loading")
                .font(type_::BODY)
                .color(t.text_muted()),
        ),
        FallbackLoad::Error => root.child(
            col()
                .key("fallback-error")
                .test_id("fallback-error")
                .role("alert")
                .gap(8.0)
                .child(
                    text(tr("settings.fallbackLoadFailed"))
                        .key("fallback-failed")
                        .font(type_::BODY)
                        .color(t.danger()),
                )
                .child(
                    button::button(
                        t,
                        &kit_from_tokens(t),
                        ButtonVariant::Outline,
                        rune_kit::ControlSize::Regular,
                        tr("settings.fallbackRetry"),
                        RETRY,
                        false,
                        false,
                        retry_fallback,
                    )
                    .test_id("fallback-retry"),
                ),
        ),
        FallbackLoad::Ready(data) => ready(root, data, t),
    }
}
pub fn view(state: &AppState, cx: &mut Cx<AppState>) -> El {
    let t = Tokens::resolve(state.dark(cx.system_dark()));
    col()
        .w_full()
        .key("settings-index")
        .test_id("settings-index")
        .gap(32.0)
        .child(server(&state.settings_index.info, t))
        .child(fallback(&state.settings_index.fallback, t))
}

#[cfg(test)]
#[path = "settings_index_screen_tests.rs"]
mod tests;
