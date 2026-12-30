use super::*;
use crate::chat_screen::attachments::{
    stored_name,
    web::{size, upload as send},
};
use crate::history::{
    Session,
    mutation::{MutationAction, MutationResult, apply_and_navigate},
};
use js_sys::{Array, Reflect};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::spawn_local;
#[wasm_bindgen(inline_js = r#"
export {openchatClaimShare} from '../../bridge.js';
export function scrubShare(){history.replaceState(null,'','/share')}
"#)]
extern "C" {
    #[wasm_bindgen(catch,js_name=scrubShare)]
    fn scrub() -> Result<(), JsValue>;
    #[wasm_bindgen(catch,js_name=openchatClaimShare)]
    async fn request(token: &str) -> Result<JsValue, JsValue>;
}
const FAILED: &str = "pwa.shareErrorFailed";
fn home(s: &mut AppState, tx: &mut Tx) {
    let _ = tx.replace_url("/");
    crate::app::enter(s, "/", tx, false);
}
pub(crate) fn claim(s: &mut AppState, token: String, tx: &mut Tx) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let _ = tx.replace_url("/share");
    let Some(ticket) = begin(s, scrub().is_ok()) else {
        home(s, tx);
        return;
    };
    spawn_local(async move {
        if ticket.upgrade().is_none() {
            return;
        }
        let response = request(&token).await;
        handle.update_if(move |s, tx| {
            let result = response
                .map_err(|_| FAILED)
                .and_then(|v| decode(v, s.locale()));
            if !settle(s, ticket, result) {
                return false;
            }
            home(s, tx);
            true
        });
    });
}
fn decode(value: JsValue, locale: &str) -> Result<(Option<String>, Vec<File>), &'static str> {
    if !Array::is_array(&value) {
        return Err(match value.as_string().as_deref() {
            Some("expired") => "pwa.shareErrorExpired",
            Some("too_many") => "pwa.shareErrorTooMany",
            Some("too_large") => "pwa.shareErrorTooLarge",
            _ => FAILED,
        });
    }
    let parts = Array::from(&value);
    let field = |i| parts.get(i).as_string().unwrap_or_default();
    let draft = compose::compose(&field(0), &field(1), &field(2));
    let mut files = vec![];
    for raw in Array::from(&parts.get(3)).iter() {
        let name = Reflect::get(&raw, &"name".into())
            .ok()
            .and_then(|v| v.as_string())
            .ok_or(FAILED)?;
        files.push(File {
            name,
            size: size(
                Reflect::get(&raw, &"size".into())
                    .ok()
                    .and_then(|v| v.as_f64())
                    .ok_or(FAILED)?,
                locale,
            ),
            failed: false,
            raw,
        });
    }
    Ok((draft, files))
}
// Start only after explicit landing submit and successful session creation.
// Dropping the visit invalidates even the next iteration of a multi-file send.
pub(crate) fn upload(s: &mut AppState, ticket: SendTicket, row: Session) -> bool {
    if s.share.files.is_empty() {
        return false;
    }
    let Some(handle) = s.handle.clone() else {
        return false;
    };
    let generation = ticket.generation;
    let files: Vec<_> = s.share.files.iter().map(|f| f.raw.clone()).collect();
    let owner = s.share.owner.clone();
    let valid = s.share.pending(s);
    spawn_local(async move {
        let mut stored = vec![];
        for file in files {
            if ticket.visit.upgrade().is_none() {
                break;
            }
            let name = if valid
                && crate::chat_screen::draft_store::last_user_hint().as_ref() == Some(&owner)
            {
                send(&row.id, file)
                    .await
                    .ok()
                    .and_then(|v| v.as_string())
                    .and_then(|raw| {
                        let value = rune::rune_json::parse_owned(&raw).ok()?;
                        stored_name(&value).map(str::to_owned)
                    })
            } else {
                None
            };
            stored.push(name);
        }
        handle.update_if(move |s, tx| {
            if let Some(changed) = ticket.abandoned(s, Some(&row.id), discard) {
                return changed;
            }
            if !finish_upload(s, stored) {
                if let Some(request) = ticket.cleanup(s, &row.id) {
                    discard(request);
                }
                return true;
            }
            apply_and_navigate(
                s,
                tx,
                generation,
                &MutationAction::Create,
                Ok(MutationResult::Created(row)),
            )
        });
    });
    true
}

pub(crate) fn discard(request: crate::bridge::FetchRequest) {
    spawn_local(async move {
        let _ = crate::bridge::fetch(&request).await;
    });
}
