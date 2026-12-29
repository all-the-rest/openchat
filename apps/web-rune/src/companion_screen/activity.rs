//! Companion activity popover logic + list port (`useCompanionActivity`,
//! `CompanionActivityControl`, `ActivityList`, `ActivitySteerControls`).
//! The read loads once on mount and silently refreshes on open and after
//! steer actions — React has no polling cadence here (unlike `/tasks`).
use super::model::*;
use super::*;
use crate::components::button::{ButtonVariant, button, link};
use crate::kit_adapter::kit_from_tokens;
use rune::{LiveRegion, TextStyle, col, row, text};
use rune_kit::ControlSize;

mod steer;
use steer::steer_controls;

const BODY: TextStyle = TextStyle::new(14., 400.).lh(20.);
const SMALL: TextStyle = TextStyle::new(12., 400.).lh(17.);
pub(super) const NOTICE: &str = "tasks-activity-notice";
const GROUP_KEYS: [&str; 4] = [
    "tasks.activity.waiting",
    "tasks.activity.runningGroup",
    "tasks.activity.done",
    "tasks.activity.failed",
];
const GROUP_NAMES: [&str; 4] = ["waiting", "running", "done", "failed"];
pub(super) const REDIRECT_MAX_UTF16: usize = 4000;

pub(super) fn begin(s: &mut AppState, silent: bool) {
    if s.companion.activity_ticket.is_some() {
        return;
    }
    let seq = s.companion.next_seq();
    let visit = s.companion.visit;
    s.companion.activity_ticket = Some(ActivityTicket { visit, seq, silent });
    if !silent {
        s.companion.activity.status = ActivityStatus::Loading;
    }
    browser::send(
        s,
        FetchJob::Activity(ActivityTicket { visit, seq, silent }),
    );
}

pub(super) fn retry(s: &mut AppState) {
    begin(s, false);
}

/// `(id, parentID)` rows for scoping: history rows plus the companion's own
/// session as its own root, so the subtree walk starts at the root session.
fn session_pairs(s: &AppState) -> Vec<(String, Option<String>)> {
    s.history
        .rows
        .iter()
        .map(|row| (row.id.clone(), row.parent.clone()))
        .collect()
}

pub(super) fn scoped_jobs(s: &AppState) -> (Vec<Job>, bool) {
    let Some(record) = s.history.companion(&route_id(s)) else {
        return (s.companion.activity.jobs.clone(), false);
    };
    scope_jobs(
        &s.companion.activity.jobs,
        &session_pairs(s),
        &record.session_id,
    )
}

fn route_id(s: &AppState) -> String {
    match &s.route {
        Route::Companion(id) => id.clone(),
        _ => String::new(),
    }
}

fn group_counts(jobs: &[Job]) -> [usize; 4] {
    let mut counts = [0usize; 4];
    for job in jobs {
        counts[job.group(None)] += 1;
    }
    counts
}

/// Announces group-count changes from silent refreshes, once per change
/// (React `ActivityList` effect); the first settled read only pins.
pub(super) fn refresh_counts(s: &mut AppState) {
    let (jobs, _) = scoped_jobs(s);
    let counts = group_counts(&jobs);
    let key = counts
        .iter()
        .map(|n| n.to_string())
        .collect::<Vec<_>>()
        .join(":");
    let companion = &mut s.companion;
    match &companion.counts_prev {
        None => companion.counts_prev = Some(key),
        Some(prev) if *prev != key => {
            companion.counts_prev = Some(key);
            companion.counts_announcement = GROUP_KEYS
                .iter()
                .zip(counts)
                .map(|(group_key, count)| fmt(group_key, &[("count", Arg::Int(count as i64))]))
                .collect::<Vec<_>>()
                .join(" · ");
        }
        _ => {}
    }
}

fn job_label(jobs: &[Job], job: &Job) -> String {
    let kind = t(job.kind_key());
    let args = [("kind", Arg::Text(kind)), ("title", Arg::Text(&job.title))];
    let duplicate = jobs
        .iter()
        .any(|other| other.id != job.id && other.kind == job.kind && other.title == job.title);
    if duplicate && let Some(own) = job.own() {
        let units: Vec<u16> = own.encode_utf16().collect();
        let suffix = String::from_utf16_lossy(&units[units.len().saturating_sub(8)..]);
        return fmt(
            "tasks.jobs.kindWithSession",
            &[
                ("kind", Arg::Text(kind)),
                ("title", Arg::Text(&job.title)),
                ("session", Arg::Text(&suffix)),
            ],
        );
    }
    fmt("tasks.jobs.kind", &args)
}

pub(super) fn toggle_key(id: &str) -> String {
    format!("tasks-activity-toggle-{id}")
}
pub(super) fn confirm_key(id: &str) -> String {
    format!("tasks-activity-stop-confirm-{id}")
}
pub(super) fn stop_key(id: &str) -> String {
    format!("tasks-activity-stop-{id}")
}
pub(super) fn send_key(id: &str) -> String {
    format!("tasks-activity-redirect-send-{id}")
}
pub(super) fn redirect_key(id: &str) -> String {
    format!("tasks-activity-redirect-{id}")
}

fn successor_key(s: &AppState, job_id: &str) -> String {
    let (jobs, _) = scoped_jobs(s);
    let mut ordered: Vec<&Job> = Vec::new();
    for group in 0..4 {
        ordered.extend(jobs.iter().filter(|j| j.group(None) == group));
    }
    if let Some(index) = ordered.iter().position(|j| j.id == job_id)
        && let Some(next) = ordered.get(index + 1)
    {
        return toggle_key(&next.id);
    }
    let group = ordered
        .iter()
        .find(|j| j.id == job_id)
        .map_or(1, |j| j.group(None));
    format!("tasks-activity-{}", GROUP_NAMES[group])
}

pub(super) fn begin_steer(s: &mut AppState, ticket: SteerTicket) {
    if s.companion.steer_ticket.is_some() {
        return;
    }
    let request = if ticket.stop {
        interrupt_request(&ticket.child)
    } else {
        prompt_request(&ticket.child, ticket.draft.as_deref().unwrap_or_default())
    };
    s.companion.steer_ticket = Some(ticket);
    // Rebuild the ticket value for the job (SteerTicket is not Clone).
    let stored = s.companion.steer_ticket.as_ref().unwrap();
    let visit = stored.visit;
    let seq = stored.seq;
    let job_id = stored.job.clone();
    let child = stored.child.clone();
    let stop = stored.stop;
    let draft = stored.draft.clone();
    let label = stored.label.clone();
    browser::send(
        s,
        FetchJob::Steer {
            ticket: SteerTicket {
                visit,
                seq,
                job: job_id,
                child,
                stop,
                draft,
                label,
            },
            request,
        },
    );
}

pub(super) fn finish_steer(s: &mut AppState, tx: &mut Tx, ticket: &SteerTicket, ok: bool) {
    if ticket.stop {
        if ok {
            let target = successor_key(s, &ticket.job);
            s.companion.confirming_stop = None;
            s.companion.steer_banner = None;
            s.companion.steer_notice = fmt(
                "tasks.activity.stopped",
                &[("title", Arg::Text(&ticket.label))],
            );
            if parked(tx, &[NOTICE]) {
                tx.focus(target, false);
            }
            begin(s, true);
        } else {
            s.companion.steer_banner = Some(fmt(
                "tasks.activity.stopFailed",
                &[("title", Arg::Text(&ticket.label))],
            ));
            s.companion.steer_notice.clear();
            if parked(tx, &[NOTICE]) {
                tx.focus(confirm_key(&ticket.job), false);
            }
        }
    } else if ok {
        s.companion.steer_drafts.remove(&ticket.job);
        s.companion.steer_banner = None;
        s.companion.steer_notice = fmt(
            "tasks.activity.redirectSent",
            &[("title", Arg::Text(&ticket.label))],
        );
        if parked(tx, &[NOTICE]) {
            tx.focus(format!("{}-control", redirect_key(&ticket.job)), false);
        }
    } else {
        s.companion.steer_banner = Some(fmt(
            "tasks.activity.redirectFailed",
            &[("title", Arg::Text(&ticket.label))],
        ));
        s.companion.steer_notice.clear();
        if parked(tx, &[NOTICE]) {
            tx.focus(send_key(&ticket.job), false);
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn when(epoch: f64) -> String {
    use js_sys::{Date, Object, Reflect};
    let options = Object::new();
    let _ = Reflect::set(&options, &"dateStyle".into(), &"medium".into());
    let _ = Reflect::set(&options, &"timeStyle".into(), &"short".into());
    Date::new(&epoch.into())
        .to_locale_string(i18n::active_locale(), &options)
        .into()
}
#[cfg(not(target_arch = "wasm32"))]
fn when(epoch: f64) -> String {
    epoch.to_string()
}

pub(super) fn line(tokens: &Tokens, value: impl Into<String>) -> El {
    text(value.into())
        .wrap_anywhere()
        .font(BODY)
        .color(tokens.text_primary())
}

pub(super) fn list(s: &AppState, tokens: &Tokens) -> El {
    let kit = kit_from_tokens(tokens);
    let (jobs, _) = scoped_jobs(s);
    let companion = &s.companion;
    let busy = companion.steer_ticket.is_some();
    let mut root = col()
        .key("tasks-activity")
        .test_id("tasks-activity")
        .w_full()
        .gap(8.)
        .child(
            text(companion.counts_announcement.clone())
                .key("tasks-activity-counts")
                .test_id("tasks-activity-counts")
                .role("status")
                .live_region(LiveRegion::Polite)
                .size(2., 2.)
                .color(tokens.bg_app()),
        )
        .child(
            text(if companion.activity.stale {
                t("tasks.activity.stale")
            } else {
                ""
            })
            .key("tasks-activity-stale")
            .test_id("tasks-activity-stale")
            .role("status")
            .wrap_anywhere()
            .font(BODY)
            .color(tokens.text_muted()),
        )
        .child(
            text(t("tasks.activity.waitingUnknown"))
                .key("tasks-activity-waiting-unknown")
                .test_id("tasks-activity-waiting-unknown")
                .role("status")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_muted()),
        );
    if let Some(banner) = &companion.steer_banner {
        root = root.child(
            row()
                .key("tasks-activity-banner-row")
                .gap(8.)
                .center_y()
                .child(
                    text(banner.clone())
                        .key("tasks-activity-banner")
                        .role("alert")
                        .wrap_anywhere()
                        .grow(1.)
                        .font(BODY)
                        .color(tokens.danger()),
                )
                .child(
                    button(
                        tokens,
                        &kit,
                        ButtonVariant::Ghost,
                        ControlSize::Small,
                        t("chat.dismiss"),
                        "tasks-activity-banner-dismiss",
                        false,
                        false,
                        |s: &mut AppState, _: &mut Tx| s.companion.steer_banner = None,
                    )
                    .test_id("tasks-activity-banner-dismiss"),
                ),
        );
    }
    root = root.child(
        text(companion.steer_notice.clone())
            .key(NOTICE)
            .test_id(NOTICE)
            .role("status")
            .live_region(LiveRegion::Polite)
            .focusable(true)
            .tab_index(-1)
            .wrap_anywhere()
            .min_h(20.)
            .font(BODY)
            .color(tokens.text_muted()),
    );
    if jobs.is_empty() {
        return root.child(
            text(t("tasks.jobs.empty"))
                .key("tasks-jobs-empty")
                .test_id("tasks-jobs-empty")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_muted()),
        );
    }
    for group in 0..4 {
        let rows: Vec<&Job> = jobs.iter().filter(|j| j.group(None) == group).collect();
        if rows.is_empty() {
            continue;
        }
        let mut section = col()
            .key(format!("tasks-activity-group-section-{group}"))
            .w_full()
            .gap(8.)
            .child(
                text(fmt(
                    GROUP_KEYS[group],
                    &[("count", Arg::Int(rows.len() as i64))],
                ))
                .key(format!("tasks-activity-{}", GROUP_NAMES[group]))
                .role("heading")
                .level(3)
                .focusable(true)
                .tab_index(-1)
                .wrap_anywhere()
                .font(TextStyle::new(14., 600.).lh(20.))
                .color(tokens.text_primary()),
            );
        let mut group_list = col()
            .key(format!("tasks-activity-group-{}", GROUP_NAMES[group]))
            .test_id(format!("tasks-activity-group-{}", GROUP_NAMES[group]))
            .w_full()
            .gap(8.);
        for job in rows {
            group_list = group_list.child(job_row(s, tokens, &kit, &jobs, job, busy));
        }
        section = section.child(group_list);
        root = root.child(section);
    }
    root
}

fn job_row(
    s: &AppState,
    tokens: &Tokens,
    kit: &rune_kit::Kit,
    jobs: &[Job],
    job: &Job,
    busy: bool,
) -> El {
    let id = job.id.clone();
    let label = job_label(jobs, job);
    let expanded = s.companion.expanded_job.as_deref() == Some(id.as_str());
    let mut head = row()
        .key(format!("tasks-job-head-{id}"))
        .w_full()
        .gap(8.)
        .center_y()
        .flex_wrap()
        .child(
            button(
                tokens,
                kit,
                ButtonVariant::Ghost,
                ControlSize::Small,
                label.clone(),
                toggle_key(&id),
                false,
                false,
                {
                    let id = id.clone();
                    move |s: &mut AppState, _: &mut Tx| {
                        s.companion.expanded_job =
                            if s.companion.expanded_job.as_deref() == Some(id.as_str()) {
                                None
                            } else {
                                Some(id.clone())
                            };
                        s.companion.confirming_stop = None;
                    }
                },
            )
            .test_id("tasks-activity-toggle")
            .label(fmt(
                "tasks.activity.toggle",
                &[("title", Arg::Text(&label))],
            ))
            .expanded(expanded)
            .min_w(0.),
        )
        .child(
            text(t(job.status_key()))
                .key(format!("tasks-job-status-{id}"))
                .test_id("tasks-job-status")
                .font(SMALL)
                .color(tokens.text_secondary()),
        );
    if let Some(own) = job.own() {
        let title = s.history.title(own).unwrap_or(own).to_owned();
        head = head.child(
            link(
                tokens,
                kit,
                ButtonVariant::Neutral,
                ControlSize::Small,
                fmt(
                    "tasks.activity.openConversation",
                    &[("title", Arg::Text(&title))],
                ),
                format!("/c/{}", crate::chat_screen::encode(own)),
                format!("tasks-job-session-{id}"),
                false,
                None::<fn(&mut AppState, &mut Tx)>,
            )
            .test_id("tasks-job-session"),
        );
    }
    let card = col()
        .key(format!("tasks-job-{id}"))
        .test_id("tasks-job")
        .w_full()
        .gap(8.)
        .padding(12.)
        .radius(tokens.radius_md())
        .border(1., tokens.border_subtle())
        .fill(tokens.bg_surface())
        .child(head);
    if !expanded {
        return card;
    }
    let mut detail = col()
        .key(format!("tasks-activity-detail-{id}"))
        .test_id("tasks-activity-detail")
        .w_full()
        .gap(8.);
    for (stamp, key) in [
        (job.started, "tasks.jobs.started"),
        (job.finished, "tasks.jobs.finished"),
    ] {
        if let Some(stamp) = stamp {
            detail = detail.child(line(tokens, fmt(key, &[("when", Arg::Text(&when(stamp)))])));
        }
    }
    if let Some(parent) = job
        .own()
        .and_then(|own| s.history.rows.iter().find(|r| r.id == own))
        .and_then(|row| row.parent.as_deref())
        .filter(|p| !matches!(*p, "." | ".."))
    {
        let title = s.history.title(parent).unwrap_or(parent).to_owned();
        let parent_title = title.clone();
        detail = detail
            .child(line(
                tokens,
                fmt(
                    "tasks.activity.parent",
                    &[("title", Arg::Text(&parent_title))],
                ),
            ))
            .child(
                link(
                    tokens,
                    kit,
                    ButtonVariant::Neutral,
                    ControlSize::Small,
                    fmt("tasks.activity.openParent", &[("title", Arg::Text(&title))]),
                    format!("/c/{}", crate::chat_screen::encode(parent)),
                    format!("tasks-activity-parent-{id}"),
                    false,
                    None::<fn(&mut AppState, &mut Tx)>,
                )
                .test_id("tasks-activity-parent"),
            );
    }
    if job.status == "completed" {
        detail = detail.child(
            text(t("tasks.activity.unverified"))
                .key(format!("tasks-activity-unverified-{id}"))
                .test_id("tasks-activity-unverified")
                .role("status")
                .wrap_anywhere()
                .font(BODY)
                .color(tokens.text_secondary()),
        );
    }
    if job.status == "error" || job.status == "cancelled" {
        detail = detail.child(line(tokens, t("tasks.activity.errorInConversation")));
    }
    if let Some(child) = job.steer() {
        detail = detail.child(steer_controls(
            s,
            tokens,
            kit,
            job,
            &label,
            child.to_owned(),
            busy,
        ));
    }
    card.child(detail)
}
