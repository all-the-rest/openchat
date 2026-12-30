use super::*;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = r#"
export function libraryRead(key) { try { return sessionStorage.getItem(key) } catch { return null } }
export function libraryStore(key, value) {
  try { if (value == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, value) } catch {}
}
const sizes = new Map(), dates = new Map();
export function librarySize(bytes, locale) {
  const small = bytes < 1024;
  const key = locale + small;
  if (!sizes.has(key)) sizes.set(key, new Intl.NumberFormat(locale, {
    style:'unit', unit: small ? 'byte' : 'kilobyte', unitDisplay:'narrow', maximumFractionDigits: small ? 0 : 1
  }));
  return sizes.get(key).format(small ? bytes : bytes / 1024);
}
export function libraryDate(raw, locale) {
  const d = new Date(raw);
  if (!dates.has(locale)) dates.set(locale, new Intl.DateTimeFormat(locale, { dateStyle:'medium', timeStyle:'short' }));
  return Number.isNaN(d.getTime()) ? raw : dates.get(locale).format(d);
}
// Rune web_image_fit creates display-only img nodes without a per-node
// referrerPolicy setter. Tighten the document policy before the first src.
export function libraryNoReferrer() {
  if (document.head.querySelector('meta[name="referrer"][content="no-referrer"]')) return;
  const meta = document.createElement('meta');
  meta.name = 'referrer'; meta.content = 'no-referrer'; document.head.append(meta);
}
"#)]
extern "C" {
    fn libraryRead(key: &str) -> Option<String>;
    fn libraryStore(key: &str, value: Option<&str>);
    fn librarySize(bytes: f64, locale: &str) -> String;
    fn libraryDate(raw: &str, locale: &str) -> String;
    fn libraryNoReferrer();
}
// A test thread stands in for one tab, so the real opener and arrival paths
// can be exercised together without a browser or production fallback store.
#[cfg(all(test, not(target_arch = "wasm32")))]
thread_local! {
    static TAB: std::cell::RefCell<std::collections::HashMap<String,String>> = Default::default();
}
pub(super) fn read(field: &str, name: &str) -> Option<String> {
    #[cfg(target_arch = "wasm32")]
    {
        libraryRead(&format!("openchat.{field}.{name}"))
    }
    #[cfg(all(test, not(target_arch = "wasm32")))]
    {
        TAB.with_borrow(|tab| tab.get(&format!("openchat.{field}.{name}")).cloned())
    }
    #[cfg(all(not(test), not(target_arch = "wasm32")))]
    {
        let _ = (field, name);
        None
    }
}
pub(super) fn store(field: &str, name: &str, value: Option<&str>) {
    #[cfg(target_arch = "wasm32")]
    libraryStore(&format!("openchat.{field}.{name}"), value);
    #[cfg(all(test, not(target_arch = "wasm32")))]
    TAB.with_borrow_mut(|tab| {
        let key = format!("openchat.{field}.{name}");
        if let Some(value) = value {
            tab.insert(key, value.into());
        } else {
            tab.remove(&key);
        }
    });
    #[cfg(all(not(test), not(target_arch = "wasm32")))]
    let _ = (field, name, value);
}
pub(super) fn metadata(item: &Item) -> (String, String) {
    #[cfg(target_arch = "wasm32")]
    {
        let locale = i18n::active_locale();
        (
            librarySize(item.bytes, locale),
            libraryDate(&item.date, locale),
        )
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        (item.bytes.to_string(), item.date.clone())
    }
}
#[cfg(target_arch = "wasm32")]
pub(super) fn send(s: &AppState, ticket: Ticket) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    wasm_bindgen_futures::spawn_local(async move {
        let response = bridge::fetch(&ticket.request())
            .await
            .ok()
            .filter(|r| (200..300).contains(&r.status));
        handle.update_if(move |s, tx| {
            if !complete(s, tx, ticket, response.as_ref().map(|r| r.body.as_str())) {
                return false;
            }
            tx.invalidate_memos_by_prefix("");
            if matches!(&s.library.phase,Phase::Ready(groups) if !groups.images.is_empty()) {
                libraryNoReferrer()
            }
            true
        });
    });
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, _: Ticket) {}
