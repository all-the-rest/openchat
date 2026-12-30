use super::*;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name=setTimeout)]
    fn timeout(callback: JsValue, ms: u32);
}
#[cfg(target_arch = "wasm32")]
pub(super) fn now() -> f64 {
    js_sys::Date::now()
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.)
}
#[cfg(target_arch = "wasm32")]
pub(super) fn send(s: &AppState, job: Job) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let visit = s.memory.visit;
    wasm_bindgen_futures::spawn_local(async move {
        let result = bridge::fetch(&job.request())
            .await
            .ok()
            .filter(|r| (200..300).contains(&r.status));
        handle.update_if(move |s, tx| {
            complete(s, tx, visit, job, result.as_ref().map(|r| r.body.as_str()))
        });
    });
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn send(_: &AppState, _: Job) {}
#[cfg(target_arch = "wasm32")]
pub(super) fn later(s: &AppState) {
    let Some(handle) = s.handle.clone() else {
        return;
    };
    let visit = s.memory.visit;
    let ticket = s.memory.count_ticket;
    timeout(
        Closure::once_into_js(move || {
            handle.update_if(move |s, _| settle_count(&mut s.memory, visit, ticket));
        }),
        400,
    );
}
#[cfg(not(target_arch = "wasm32"))]
pub(super) fn later(_: &AppState) {}
pub(super) fn settle_count(m: &mut State, visit: u64, ticket: u64) -> bool {
    if m.visit != visit || m.count_ticket != ticket || !m.ready || m.settled == m.pending_count {
        return false;
    }
    m.settled = m.pending_count;
    true
}
pub(super) fn complete(
    s: &mut AppState,
    tx: &mut Tx,
    visit: u64,
    job: Job,
    body: Option<&str>,
) -> bool {
    let m = &mut s.memory;
    if m.visit != visit || s.route != Route::Memory {
        return false;
    }
    match job {
        Job::Load(ticket) if ticket == m.load => {
            m.load += 1;
            if let Some((facts, audit)) = body.and_then(loaded) {
                m.facts = facts;
                m.audit = audit;
                m.ready = true;
                m.failed = false;
                m.index();
                count_later(s)
            } else {
                m.ready = false;
                m.failed = true;
                m.pending_count = None;
                m.count_ticket += 1;
                // The error view unmounts the rows and the prune section in
                // React, so their local state goes with them.
                m.drafts.clear();
                m.prune.invalidate();
            }
        }
        Job::Search(ticket, _) if ticket == m.query && m.searching => {
            m.searching = false;
            m.result = body.and_then(results);
            m.search_failed = m.result.is_none();
            m.index();
            if let Some(target) = m.jump_target() {
                settle(s, tx, JUMP, &target)
            }
        }
        Job::Write(w) => {
            let Some(d) = m.drafts.get_mut(&w.id) else {
                return false;
            };
            let ok = body.is_some();
            let closed = d.finish(&w, ok);
            let target = if closed {
                if w.delete() {
                    m.neighbor(&w.id)
                } else {
                    m.edit_target(&w.id)
                }
            } else {
                format!(
                    "memory-{}-{}",
                    if w.delete() { "delete" } else { "save" },
                    w.id
                )
            };
            if ok {
                refresh(s)
            }
            settle(s, tx, &format!("memory-row-{}", w.id), &target)
        }
        Job::Preview(ticket) if m.prune.ticket == ticket && m.prune.loading => {
            m.prune.previewed(body);
            settle(s, tx, prune::STATUS, prune::PREVIEW)
        }
        Job::Apply(ticket) if m.prune.ticket == ticket && m.prune.busy => {
            let ok = m.prune.applied(body);
            if ok {
                refresh(s)
            }
            settle(
                s,
                tx,
                prune::STATUS,
                if ok { prune::PREVIEW } else { prune::CONFIRM },
            )
        }
        _ => return false,
    }
    true
}
