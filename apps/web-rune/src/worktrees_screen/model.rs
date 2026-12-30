//! Worktree row/list types, BFF normalization and request builders
//! for the native `/worktrees` screen (see the parent module).

use crate::bridge::FetchRequest;

pub(crate) const LIST_URL: &str = "/api/worktrees";

/// One normalized row: the rendered fields of the `WorktreeInfo`
/// contract. `name`/`projectID`/`strategy` are not rendered by the
/// React page (only the top-level project line is), so they are not
/// retained.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct WorktreeInfo {
    pub(crate) directory: String,
    pub(crate) branch: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct WorktreeList {
    pub(crate) rows: Vec<WorktreeInfo>,
    pub(crate) project_id: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum LoadStatus {
    #[default]
    Loading,
    Ready,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CreateProblem {
    Failed,
    Exists,
    Limit,
}
impl CreateProblem {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Self::Failed => "worktrees.create.failed",
            Self::Exists => "worktrees.create.exists",
            Self::Limit => "worktrees.create.limit",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RemoveProblem {
    Dirty,
    Unknown,
    Failed,
}
impl RemoveProblem {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Self::Dirty => "worktrees.remove.dirty",
            Self::Unknown => "worktrees.remove.unknown",
            Self::Failed => "worktrees.remove.failed",
        }
    }
}

/// One bridge outcome, separating HTTP (status is data, possibly
/// non-2xx) from transport failure (no code is meaningful).
#[cfg(any(test, target_arch = "wasm32"))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum HttpOutcome {
    Response(u16, String),
    Transport,
}
#[cfg(any(test, target_arch = "wasm32"))]
impl HttpOutcome {
    /// React `errorCode()`: only `ApiError.code` counts, i.e. a
    /// structured string code on a non-2xx response.
    pub(crate) fn error_code(&self) -> Option<String> {
        let (status, body) = match self {
            Self::Response(status, body) if !(200..300).contains(status) => (*status, body),
            _ => return None,
        };
        let _ = status;
        let value = rune::rune_json::parse_owned(body).ok()?;
        value.get("error")?.get("code")?.as_str().map(str::to_owned)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum CreateResult {
    Created(WorktreeInfo),
    Problem(CreateProblem),
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RemoveResult {
    Removed,
    Problem(RemoveProblem),
}

fn info_from(value: &rune::rune_json::Value) -> Option<WorktreeInfo> {
    let directory = value.get("directory")?.as_str().filter(|s| !s.is_empty())?;
    let branch = value
        .get("branch")
        .and_then(|b| b.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    Some(WorktreeInfo {
        directory: directory.to_owned(),
        branch,
    })
}

/// `GET /api/worktrees` normalization (React `api.worktrees()`): a
/// missing/non-array `worktrees` reads as empty and a non-object root
/// as an empty list; rows without a usable directory are skipped and
/// duplicate directories keep the first row, so a key collision can
/// never render two remove targets for one path.
#[cfg(test)]
pub(crate) fn list_from(status: u16, body: &str) -> Option<WorktreeList> {
    list_from_outcome(&HttpOutcome::Response(status, body.to_owned()))
}
#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn list_from_outcome(outcome: &HttpOutcome) -> Option<WorktreeList> {
    let (status, body) = match outcome {
        HttpOutcome::Response(status, body) if (200..300).contains(status) => (*status, body),
        _ => return None,
    };
    let _ = status;
    let value = rune::rune_json::parse_owned(body).ok()?;
    let project_id = value
        .get("projectID")
        .and_then(|p| p.as_str())
        .map(str::to_owned);
    let mut seen = std::collections::HashSet::new();
    let rows = value
        .get("worktrees")
        .and_then(|w| w.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(info_from)
                .filter(|row| seen.insert(row.directory.clone()))
                .collect()
        })
        .unwrap_or_default();
    Some(WorktreeList { rows, project_id })
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn create_result_from(outcome: &HttpOutcome) -> CreateResult {
    if let HttpOutcome::Response(status, body) = outcome
        && (200..300).contains(status)
        && let Ok(value) = rune::rune_json::parse_owned(body)
        && let Some(info) = info_from(&value)
    {
        return CreateResult::Created(info);
    }
    CreateResult::Problem(match outcome.error_code().as_deref() {
        Some("worktree_exists") => CreateProblem::Exists,
        Some("worktree_limit") => CreateProblem::Limit,
        _ => CreateProblem::Failed,
    })
}

#[cfg(any(test, target_arch = "wasm32"))]
pub(crate) fn remove_result_from(outcome: &HttpOutcome) -> RemoveResult {
    if let HttpOutcome::Response(status, _) = outcome
        && (200..300).contains(status)
    {
        return RemoveResult::Removed;
    }
    RemoveResult::Problem(match outcome.error_code().as_deref() {
        Some("worktree_dirty") => RemoveProblem::Dirty,
        Some("worktree_unknown") => RemoveProblem::Unknown,
        _ => RemoveProblem::Failed,
    })
}

pub(crate) fn list_request() -> FetchRequest {
    FetchRequest {
        method: "GET".into(),
        url: LIST_URL.into(),
        body: None,
    }
}
pub(crate) fn create_request(branch: &str, from: Option<&str>, name: Option<&str>) -> FetchRequest {
    let mut fields = vec![(
        "branch".into(),
        rune::rune_json::Value::String(branch.into()),
    )];
    if let Some(from) = from {
        fields.push(("from".into(), rune::rune_json::Value::String(from.into())));
    }
    if let Some(name) = name {
        fields.push(("name".into(), rune::rune_json::Value::String(name.into())));
    }
    let body =
        rune::rune_json::to_string(&rune::rune_json::Value::Object(fields)).expect("only strings");
    FetchRequest {
        method: "POST".into(),
        url: LIST_URL.into(),
        body: Some(body),
    }
}
pub(crate) fn remove_request(directory: &str, force: bool) -> FetchRequest {
    FetchRequest {
        method: "DELETE".into(),
        url: format!(
            "{LIST_URL}?directory={}&force={}",
            crate::chat_screen::encode(directory),
            if force { "true" } else { "false" }
        ),
        body: Some("{}".into()),
    }
}
