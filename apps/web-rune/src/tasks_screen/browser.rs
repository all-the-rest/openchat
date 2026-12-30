use super::*;
use crate::bridge;
use js_sys::{Array, Date, Object, Promise, Reflect};
use crate::app::ViewHandle;
use rune::Tx;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, future_to_promise, spawn_local};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timeout(callback: JsValue, ms: u32);
}
pub(super) fn tick(h: ViewHandle, epoch: u64) {
    timeout(
        Closure::once_into_js(move || {
            h.update_if(move |s, _| {
                if s.tasks.epoch == epoch
                    && let Some(h) = s.handle.clone()
                {
                    reload(s, true);
                    tick(h, epoch);
                }
                false
            })
        }),
        POLL_MS,
    );
}
pub(super) fn when(epoch: f64) -> String {
    let options = Object::new();
    let _ = Reflect::set(&options, &"dateStyle".into(), &"medium".into());
    let _ = Reflect::set(&options, &"timeStyle".into(), &"short".into());
    Date::new(&epoch.into())
        .to_locale_string(i18n::active_locale(), &options)
        .into()
}
async fn read(url: &str) -> Option<String> {
    bridge::fetch(&get(url))
        .await
        .ok()
        .filter(|r| (200..300).contains(&r.status))
        .map(|r| r.body)
}
async fn parallel(urls: impl IntoIterator<Item = String>) -> Option<Array> {
    let promises = Array::new();
    for url in urls {
        promises.push(&future_to_promise(async move {
            read(&url).await.map(JsValue::from).ok_or(JsValue::NULL)
        }));
    }
    JsFuture::from(Promise::all(&promises))
        .await
        .ok()
        .map(|v| Array::from(&v))
}
pub(super) fn reload(s: &mut AppState, poll: bool) {
    let Some(h) = s.handle.clone() else { return };
    let Some(ticket) = s.tasks.load(poll) else {
        return;
    };
    spawn_local(async move {
        let board = parallel([SESSIONS.into(), JOBS.into()])
            .await
            .and_then(|rows| Board::parse(&rows.get(0).as_string()?, &rows.get(1).as_string()?));
        h.update_if(move |s, tx| {
            if s.tasks.flight != Some(ticket) {
                return false;
            }
            if let Some(board) = board {
                let h = s.handle.clone().unwrap();
                spawn_local(async move {
                    // A failed per-conversation schedules read makes the whole board stale.
                    let schedules = parallel(
                        board
                            .sessions
                            .iter()
                            .map(|session| session_path(&session.id, "schedules")),
                    )
                    .await
                    .and_then(|bodies| {
                        board.with_schedules(bodies.iter().filter_map(|v| v.as_string()))
                    });
                    h.update_if(move |s, tx| publish(s, tx, ticket, schedules));
                });
                false
            } else {
                publish(s, tx, ticket, None)
            }
        });
    });
}
fn publish(s: &mut AppState, tx: &mut Tx, ticket: Ticket, board: Option<Board>) -> bool {
    if !s.tasks.rows(ticket, board) {
        return false;
    }
    preserve_focus(&s.tasks, tx);
    let h = s.handle.clone().unwrap();
    spawn_local(async move {
        let ids = read(APPROVALS).await.and_then(|body| waiting(&body));
        h.update_if(move |s, tx| {
            if s.tasks.flight != Some(ticket) {
                return false;
            }
            preserve_focus(&s.tasks, tx);
            if let Some(target) = s.tasks.finish(ticket, ids) {
                restore(s, tx, target);
            }
            s.tasks.schedules.refreshed(tx, !s.history.narrow_open);
            true
        });
    });
    true
}
fn restore(s: &AppState, tx: &mut Tx, target: String) {
    if !s.history.narrow_open && matches!(tx.focused(), None | Some(NOTICE)) {
        tx.focus(target, false);
    }
}
pub(super) fn steer(s: &mut AppState, action: Action) {
    let h = s.handle.clone().unwrap();
    spawn_local(async move {
        let success = bridge::fetch(&action.request)
            .await
            .is_ok_and(|r| (200..300).contains(&r.status));
        h.update_if(move |s, tx| {
            if s.tasks.epoch != action.epoch {
                return false;
            }
            complete_steer(s, tx, action, success);
            true
        });
    });
}
