//! Pure Companion logic ported from `apps/web/src/companion/*`: status and
//! pet-state derivation, sprite atlas geometry, resolved sheet lookup,
//! activity scoping, endpoint construction and form validation. No
//! rendering or fetching lives here.
use super::*;
use crate::history::CompanionRecord;
use crate::pets_screen::PetEntry;
use rune::rune_json::{self, Value};
use std::collections::HashSet;

// --- UTF-16 length guards -------------------------------------------------
// React `maxLength` counts UTF-16 code units and JS `string.length` does
// too; Rune's TextInput has no maxLength, so callers apply these at the
// snapshot/validation points instead.

pub(super) fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The first `max` UTF-16 code units of `text`, lossy-decoded (a surrogate
/// pair split by the cut becomes one replacement char, never a panic).
pub(super) fn truncate_utf16(text: &str, max: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().take(max).collect();
    String::from_utf16_lossy(&units)
}

// --- Status derivation (`companion-status.ts`) ----------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CompanionStatus {
    Active,
    Paused,
    Waiting,
}

impl CompanionStatus {
    pub(super) fn key(self) -> &'static str {
        match self {
            Self::Active => "companion.status.active",
            Self::Paused => "companion.status.paused",
            Self::Waiting => "companion.status.waiting",
        }
    }
    pub(super) fn word(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Waiting => "waiting",
        }
    }
}

/// Pending input wins over pause; known-not-paused + known-not-waiting is
/// active; any unknown signal stays unknown (`None`, line omitted).
pub(super) fn companion_status(
    paused: Option<bool>,
    waiting: Option<bool>,
) -> Option<CompanionStatus> {
    if waiting == Some(true) {
        return Some(CompanionStatus::Waiting);
    }
    if paused == Some(true) {
        return Some(CompanionStatus::Paused);
    }
    if paused == Some(false) && waiting == Some(false) {
        return Some(CompanionStatus::Active);
    }
    None
}

// --- Pet atlas (`pet-atlas.ts` / `pet-state.ts` / `PetSprite.tsx`) --------

pub(super) const PRESET_PET_ID: &str = "preset:cat";
pub(super) const DEFAULT_PET_SHEET: &str = "/pets/cat-spritesheet.png";
#[allow(dead_code)] // ticking walk for a future animated surface (see `frame_at`)
pub(super) const FRAME_MS: u64 = 120;

/// Full atlas state union (`pet-atlas.ts`): status derivation currently
/// yields idle/waiting (waving/failed are one-shot dialog states), but the
/// row/frame mapping covers every React state for parity.
#[allow(dead_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PetState {
    Idle,
    RunningRight,
    RunningLeft,
    Waving,
    Jumping,
    Failed,
    Waiting,
    Running,
    Review,
}

impl PetState {
    pub(super) fn row(self) -> usize {
        match self {
            Self::Idle => 0,
            Self::RunningRight => 1,
            Self::RunningLeft => 2,
            Self::Waving => 3,
            Self::Jumping => 4,
            Self::Failed => 5,
            Self::Waiting => 6,
            Self::Running => 7,
            Self::Review => 8,
        }
    }
    pub(super) fn frames(self) -> usize {
        match self {
            Self::Idle => 6,
            Self::RunningRight | Self::RunningLeft => 8,
            Self::Waving => 4,
            Self::Jumping => 5,
            Self::Failed => 8,
            Self::Waiting | Self::Running | Self::Review => 6,
        }
    }
    /// One-shot playback: plays once, then hands back to idle (`failed`
    /// holds its last frame instead).
    pub(super) fn one_shot(self) -> bool {
        matches!(self, Self::Waving | Self::Jumping | Self::Failed)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Playback {
    Loop,
    Once,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Frame {
    pub row: usize,
    pub col: usize,
    pub frames: usize,
    pub mode: Playback,
}

pub(super) fn atlas_rows(version: u8) -> usize {
    if version == 1 { 9 } else { 11 }
}

/// v1 has no look rows: every direction falls back to the idle frame.
/// Non-finite input becomes 0 (up), then wraps into 0..16.
pub(super) fn look_cell(direction: f64, version: u8) -> (usize, usize) {
    if version == 1 {
        return (PetState::Idle.row(), 0);
    }
    let normalized = if direction.is_finite() {
        let integer = direction.trunc() as i64;
        integer.rem_euclid(16) as usize
    } else {
        0
    };
    (9 + normalized / 8, normalized % 8)
}

/// The static-first frame `PetSprite` computes before any animation tick:
/// a supplied look direction pins one cell; a finished one-shot rests on
/// idle column 0 (or holds `failed`'s last frame); otherwise column 0 of
/// the state's row with loop/once playback.
pub(super) fn frame_for(
    state: PetState,
    look: Option<f64>,
    finished: bool,
    version: u8,
    reduced: bool,
) -> Frame {
    if let Some(direction) = look {
        let (row, col) = look_cell(direction, version);
        return Frame {
            row,
            col,
            frames: 1,
            mode: Playback::None,
        };
    }
    let mode = |once: bool| {
        if reduced {
            Playback::None
        } else if once {
            Playback::Once
        } else {
            Playback::Loop
        }
    };
    if finished && state == PetState::Failed {
        return Frame {
            row: PetState::Failed.row(),
            col: PetState::Failed.frames() - 1,
            frames: PetState::Failed.frames(),
            mode: Playback::None,
        };
    }
    if finished {
        return Frame {
            row: PetState::Idle.row(),
            col: 0,
            frames: PetState::Idle.frames(),
            mode: Playback::None,
        };
    }
    Frame {
        row: state.row(),
        col: 0,
        frames: state.frames(),
        mode: mode(state.one_shot()),
    }
}

/// Column `PetSprite`'s CSS walk shows at `elapsed_ms` (120 ms per frame,
/// `steps(frames, jump-none)`): loop wraps, once clamps on the last frame
/// (and reports finished past the end). The Rune surface has no CSS
/// animation API, so rendering pins column 0 — this mapping is kept (and
/// tested) as the exact intended walk for a future ticking surface.
#[allow(dead_code)]
pub(super) fn frame_at(state: PetState, elapsed_ms: u64) -> (usize, bool) {
    let step = (elapsed_ms / FRAME_MS) as usize;
    if state.one_shot() {
        if step >= state.frames() {
            (state.frames() - 1, true)
        } else {
            (step, false)
        }
    } else {
        (step % state.frames(), false)
    }
}

/// Pure signal → sprite mapping (`pet-state.ts`): pending input or a
/// paused Companion waits; everything else rests.
pub(super) fn companion_pet_state(paused: Option<bool>, waiting: Option<bool>) -> PetState {
    if waiting == Some(true) || paused == Some(true) {
        PetState::Waiting
    } else {
        PetState::Idle
    }
}

fn stored_pet<'a>(pet_id: Option<&str>, pets: &'a [PetEntry]) -> Option<&'a PetEntry> {
    let id = pet_id.filter(|id| !id.is_empty() && *id != PRESET_PET_ID)?;
    pets.iter().find(|pet| pet.id() == id)
}

/// Sheet URL + atlas version for a `petID`; unset, preset, unknown and
/// foreign ids all fall back to the shipped cat (never requested).
pub(super) fn sheet_for_pet(pet_id: Option<&str>, pets: &[PetEntry]) -> (String, u8) {
    match stored_pet(pet_id, pets) {
        Some(pet) => (
            format!("/api/pets/{}/sheet", crate::chat_screen::encode(pet.id())),
            pet.atlas_version(),
        ),
        None => (DEFAULT_PET_SHEET.to_owned(), 2),
    }
}

// --- Background jobs + activity scoping (`activity-scope.ts`) -------------

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Job {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub title: String,
    pub session: Option<String>,
    pub child: Option<String>,
    pub started: Option<f64>,
    pub finished: Option<f64>,
}

fn segment(text: &str) -> bool {
    !text.trim().is_empty() && !matches!(text, "." | "..")
}

impl Job {
    fn parse(value: &Value) -> Option<Self> {
        let field = |key: &str| value.get(key)?.as_str();
        let id = field("id").filter(|text| segment(text))?;
        let kind = field("kind")?;
        if !matches!(kind, "subagent" | "image" | "shell") {
            return None;
        }
        let time = |key: &str| {
            value
                .get(key)?
                .as_f64()
                .filter(|n| n.is_finite() && n.abs() <= 8.64e15)
        };
        let session = field("sessionID")?;
        let child = field("childSessionID")
            .filter(|text| kind == "subagent" && segment(text))
            .map(str::to_owned);
        Some(Self {
            id: id.to_owned(),
            kind: kind.to_owned(),
            status: field("status")?.to_owned(),
            title: field("title").unwrap_or(id).to_owned(),
            session: segment(session).then(|| session.to_owned()),
            child,
            started: time("started"),
            finished: time("finished"),
        })
    }
    /// The conversation the task itself runs in (`taskSessionID`).
    pub(super) fn own(&self) -> Option<&str> {
        if self.kind == "subagent" {
            self.child.as_deref().or(self.session.as_deref())
        } else {
            self.session.as_deref()
        }
    }
    /// Stop/redirect target: only a running subagent task positively
    /// identified by `childSessionID` (`taskSteerSessionID`).
    pub(super) fn steer(&self) -> Option<&str> {
        if self.kind == "subagent" && self.status == "running" {
            self.child.as_deref()
        } else {
            None
        }
    }
    pub(super) fn status_key(&self) -> &'static str {
        match self.status.as_str() {
            "running" => "tasks.status.running",
            "completed" => "tasks.status.completed",
            "error" => "tasks.status.error",
            "cancelled" => "tasks.status.cancelled",
            _ => "tasks.status.unknown",
        }
    }
    /// Activity group index: 0 waiting, 1 running, 2 done, 3 failed. The
    /// companion popover always passes `waiting: None` (React
    /// `waitingKnown=false`), so the waiting group stays empty there.
    pub(super) fn group(&self, waiting: Option<&HashSet<String>>) -> usize {
        match self.status.as_str() {
            "running"
                if self
                    .steer()
                    .is_some_and(|id| waiting.is_some_and(|set| set.contains(id))) =>
            {
                0
            }
            "running" => 1,
            "completed" => 2,
            _ => 3,
        }
    }
    pub(super) fn kind_key(&self) -> &'static str {
        match self.kind.as_str() {
            "subagent" => "tasks.kind.subagent",
            "image" => "tasks.kind.image",
            _ => "tasks.kind.shell",
        }
    }
}

/// `GET /api/jobs`: bare array or `{jobs}` envelope; bad rows are skipped,
/// duplicated ids dropped, newest first (the tasks board rules).
pub(super) fn jobs_from(status: u16, body: &str) -> Option<Vec<Job>> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    let items = value.as_array().or_else(|| value.get("jobs")?.as_array())?;
    let mut seen = HashSet::new();
    let mut duplicate = HashSet::new();
    let mut jobs: Vec<_> = items.iter().filter_map(Job::parse).collect();
    for job in &jobs {
        if !seen.insert(job.id.clone()) {
            duplicate.insert(job.id.clone());
        }
    }
    jobs.retain(|job| !duplicate.contains(&job.id));
    jobs.sort_by(|a, b| {
        b.started
            .unwrap_or(f64::NEG_INFINITY)
            .total_cmp(&a.started.unwrap_or(f64::NEG_INFINITY))
    });
    Some(jobs)
}

/// The Companion's session plus every session below it (transitive via
/// `parentID`), from `(id, parentID)` rows.
pub(super) fn companion_session_ids(
    sessions: &[(String, Option<String>)],
    root: &str,
) -> HashSet<String> {
    let mut ids: HashSet<String> = [root.to_owned()].into_iter().collect();
    let mut grew = true;
    while grew {
        grew = false;
        for (id, parent) in sessions {
            let blocked = parent.as_deref().is_none_or(|p| !ids.contains(p)) || ids.contains(id);
            if !blocked {
                ids.insert(id.clone());
                grew = true;
            }
        }
    }
    ids
}

/// Rows belonging to the Companion's subtree; when none match, the whole
/// workspace list is shown unchanged and `scoped` reports false.
pub(super) fn scope_jobs(
    jobs: &[Job],
    sessions: &[(String, Option<String>)],
    root: &str,
) -> (Vec<Job>, bool) {
    let ids = companion_session_ids(sessions, root);
    let own: Vec<Job> = jobs
        .iter()
        .filter(|job| {
            ids.contains(job.session.as_deref().unwrap_or(""))
                || job.child.as_ref().is_some_and(|child| ids.contains(child))
        })
        .cloned()
        .collect();
    if own.is_empty() {
        (jobs.to_vec(), false)
    } else {
        (own, true)
    }
}

// --- Endpoints (exact React `api/companions.ts` / `api/pets.ts` paths) ----

fn companion_path(id: &str) -> String {
    format!("/api/companions/{}", crate::chat_screen::encode(id))
}

fn json(fields: Vec<(&str, Value)>) -> String {
    rune_json::to_string(&Value::Object(
        fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect(),
    ))
    .expect("string fields")
}

pub(super) fn create_request(display_name: &str, agent: Option<&str>) -> FetchRequest {
    let mut fields = vec![("displayName", Value::String(display_name.to_owned()))];
    if let Some(agent) = agent.filter(|text| !text.is_empty()) {
        fields.push(("agentID", Value::String(agent.to_owned())));
    }
    FetchRequest {
        method: "POST".into(),
        url: "/api/companions".into(),
        body: Some(json(fields)),
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct PetPatch {
    pub pet_id: Option<String>,
    pub pet_nickname: Option<String>,
}

pub(super) fn update_request(id: &str, patch: &PetPatch) -> FetchRequest {
    let mut fields = vec![];
    if let Some(pet) = &patch.pet_id {
        fields.push(("petID", Value::String(pet.clone())));
    }
    if let Some(nickname) = &patch.pet_nickname {
        fields.push(("petNickname", Value::String(nickname.clone())));
    }
    FetchRequest {
        method: "PATCH".into(),
        url: companion_path(id),
        body: Some(json(fields)),
    }
}

fn empty_post(url: String, method: &str) -> FetchRequest {
    FetchRequest {
        method: method.into(),
        url,
        body: Some("{}".into()),
    }
}

pub(super) fn delete_request(id: &str) -> FetchRequest {
    empty_post(companion_path(id), "DELETE")
}
pub(super) fn pause_request(id: &str) -> FetchRequest {
    empty_post(format!("{}/pause", companion_path(id)), "POST")
}
pub(super) fn resume_request(id: &str) -> FetchRequest {
    empty_post(format!("{}/resume", companion_path(id)), "POST")
}
pub(super) fn freeze_request(id: &str) -> FetchRequest {
    empty_post(format!("{}/freeze", companion_path(id)), "POST")
}
pub(super) fn unfreeze_request(id: &str) -> FetchRequest {
    empty_post(format!("{}/unfreeze", companion_path(id)), "POST")
}
pub(super) fn interrupt_request(child: &str) -> FetchRequest {
    empty_post(
        format!(
            "/api/sessions/{}/interrupt",
            crate::chat_screen::encode(child)
        ),
        "POST",
    )
}
pub(super) fn prompt_request(child: &str, text: &str) -> FetchRequest {
    FetchRequest {
        method: "POST".into(),
        url: format!("/api/sessions/{}/prompt", crate::chat_screen::encode(child)),
        body: Some(json(vec![
            ("text", Value::String(text.to_owned())),
            ("delivery", Value::String("queue".into())),
        ])),
    }
}

/// One Companion record from a create/update/freeze answer.
pub(super) fn record_from(status: u16, body: &str) -> Option<CompanionRecord> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    CompanionRecord::from_value(&value)
}

/// `apps.available === true` from `GET /api/info`; `None` only when the
/// read itself failed (absent fields read as unavailable, like React).
pub(super) fn apps_available_from(status: u16, body: &str) -> Option<bool> {
    if !(200..300).contains(&status) {
        return None;
    }
    let value = rune_json::parse_owned(body).ok()?;
    Some(
        value
            .get("apps")
            .and_then(|apps| apps.get("available"))
            .and_then(Value::as_bool)
            == Some(true),
    )
}

/// The BFF error code of a failed answer (`{error:{code}}` envelope).
pub(super) fn error_code(body: &str) -> Option<String> {
    let value = rune_json::parse_owned(body).ok()?;
    value
        .get("error")
        .and_then(|error| error.get("code"))
        .or_else(|| value.get("code"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

// --- Create-dialog validation (`CompanionCreateDialog` bounds) ------------

pub(super) const NAME_MAX_UTF16: usize = 80;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum NameError {
    Required,
    TooLong,
}

/// Trims, then mirrors the React checks in order: empty after trim is
/// required; UTF-16 length over 80 is too long.
pub(super) fn validate_create_name(raw: &str) -> Result<String, NameError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(NameError::Required);
    }
    if utf16_len(trimmed) > NAME_MAX_UTF16 {
        return Err(NameError::TooLong);
    }
    Ok(trimmed.to_owned())
}
