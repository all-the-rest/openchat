use super::*;
const GROUPS: [(&str, &str); 4] = [
    ("waiting", "tasks.activity.waiting"),
    ("running", "tasks.activity.runningGroup"),
    ("done", "tasks.activity.done"),
    ("failed", "tasks.activity.failed"),
];
pub(super) fn group_name(index: usize) -> &'static str {
    GROUPS[index].0
}
pub(super) fn group_title(index: usize, count: usize) -> String {
    fmt(GROUPS[index].1, &[("count", Arg::Int(count as i64))])
}
pub(super) fn session_path(id: &str, path: &str) -> String {
    format!("/api/sessions/{}/{path}", crate::chat_screen::encode(id))
}
pub(super) fn get(url: &str) -> FetchRequest {
    FetchRequest {
        method: "GET".into(),
        url: url.into(),
        body: None,
    }
}
pub(super) const SESSIONS: &str = "/api/sessions";
pub(super) const JOBS: &str = "/api/jobs";
pub(super) const APPROVALS: &str = "/api/permissions";
pub(super) fn segment(s: &str) -> bool {
    !s.trim().is_empty() && !matches!(s, "." | "..")
}
pub(super) fn field<'a>(v: &'a Value, name: &str) -> Option<&'a str> {
    v.get(name)?.as_str()
}
pub(super) fn list<'a>(v: &'a Value, name: &str) -> Option<&'a [Value]> {
    v.as_array()
        .or_else(|| v.get(name)?.as_array())
        .map(|a| &a[..])
}
pub(super) fn waiting(body: &str) -> Option<HashSet<String>> {
    let v = rune_json::parse_owned(body).ok()?;
    v.get("requests")?
        .as_array()?
        .iter()
        .map(|r| {
            field(r, "sessionID")
                .filter(|s| segment(s))
                .map(String::from)
        })
        .collect()
}
pub(super) struct Job {
    pub id: String,
    kind: String,
    pub status: String,
    title: String,
    session: Option<String>,
    child: Option<String>,
    pub started: Option<f64>,
    pub finished: Option<f64>,
}
impl Job {
    fn parse(v: &Value) -> Option<Self> {
        let id = field(v, "id").filter(|s| segment(s))?;
        let kind = field(v, "kind")?;
        if !matches!(kind, "subagent" | "image" | "shell") {
            return None;
        }
        let time = |k| v.get(k)?.as_f64().filter(|n| n.abs() <= 8.64e15);
        let session = field(v, "sessionID")?;
        let child = field(v, "childSessionID")
            .filter(|s| kind == "subagent" && segment(s))
            .map(String::from);
        Some(Self {
            id: id.into(),
            kind: kind.into(),
            status: field(v, "status")?.into(),
            title: field(v, "title").unwrap_or(id).into(),
            session: segment(session).then(|| session.into()),
            child,
            started: time("started"),
            finished: time("finished"),
        })
    }
    pub fn own(&self) -> Option<&str> {
        self.child.as_deref().or(self.session.as_deref())
    }
    pub fn steer(&self) -> Option<&str> {
        if self.status == "running" {
            self.child.as_deref()
        } else {
            None
        }
    }
    pub fn status_label(&self) -> &'static str {
        t(match self.status.as_str() {
            "running" => "tasks.status.running",
            "completed" => "tasks.status.completed",
            "error" => "tasks.status.error",
            "cancelled" => "tasks.status.cancelled",
            _ => "tasks.status.unknown",
        })
    }
    fn group(&self, waiting: Option<&HashSet<String>>) -> usize {
        match self.status.as_str() {
            "running"
                if self
                    .steer()
                    .is_some_and(|id| waiting.is_some_and(|w| w.contains(id))) =>
            {
                0
            }
            "running" => 1,
            "completed" => 2,
            _ => 3,
        }
    }
}
pub(super) struct Board {
    pub sessions: Vec<Session>,
    pub jobs: Vec<Job>,
    pub schedules: Vec<schedules::Schedule>,
}
impl Board {
    #[cfg(any(test, target_arch = "wasm32"))]
    pub fn parse(sessions: &str, jobs: &str) -> Option<Self> {
        let sv = rune_json::parse_owned(sessions).ok()?;
        let jv = rune_json::parse_owned(jobs).ok()?;
        let mut seen = HashSet::new();
        let sessions = list(&sv, "sessions")?
            .iter()
            .filter_map(|v| Session::from_value(v, "id"))
            .filter(|s| segment(&s.id) && seen.insert(s.id.clone()))
            .collect();
        seen.clear();
        let mut duplicate = HashSet::new();
        let mut jobs: Vec<_> = list(&jv, "jobs")?.iter().filter_map(Job::parse).collect();
        for job in &jobs {
            if !seen.insert(job.id.clone()) {
                duplicate.insert(job.id.clone());
            }
        }
        jobs.retain(|j| !duplicate.contains(&j.id));
        jobs.sort_by(|a, b| {
            b.started
                .unwrap_or(f64::NEG_INFINITY)
                .total_cmp(&a.started.unwrap_or(f64::NEG_INFINITY))
        });
        Some(Self {
            sessions,
            jobs,
            schedules: vec![],
        })
    }
    pub fn job(&self, id: &str) -> Option<&Job> {
        self.jobs.iter().find(|j| j.id == id)
    }
    pub fn session(&self, id: &str) -> Option<&Session> {
        self.sessions.iter().find(|s| s.id == id)
    }
    pub fn title<'a>(&'a self, id: &'a str) -> &'a str {
        self.session(id)
            .map(|s| s.title.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(id)
    }
    pub fn groups(&self, waiting: Option<&HashSet<String>>) -> [Vec<&Job>; 4] {
        let mut groups: [Vec<_>; 4] = Default::default();
        for j in &self.jobs {
            groups[j.group(waiting)].push(j)
        }
        groups
    }
    pub fn successor(&self, id: &str, waiting: Option<&HashSet<String>>) -> String {
        let mut rows = self.groups(waiting).into_iter().flatten();
        let j = rows.find(|j| j.id == id).unwrap();
        rows.next()
            .map(|next| key("toggle", &next.id))
            .unwrap_or_else(|| format!("tasks-activity-{}", group_name(j.group(waiting))))
    }
    pub fn label(&self, j: &Job) -> String {
        let kind = t(match j.kind.as_str() {
            "subagent" => "tasks.kind.subagent",
            "image" => "tasks.kind.image",
            _ => "tasks.kind.shell",
        });
        let args = [("kind", Arg::Text(kind)), ("title", Arg::Text(&j.title))];
        if let Some(own) = j.own()
            && self
                .jobs
                .iter()
                .any(|other| other.id != j.id && j.kind == other.kind && j.title == other.title)
        {
            let units: Vec<_> = own.encode_utf16().collect();
            let suffix = String::from_utf16_lossy(&units[units.len().saturating_sub(8)..]);
            return fmt(
                "tasks.jobs.kindWithSession",
                &[
                    ("kind", Arg::Text(kind)),
                    ("title", Arg::Text(&j.title)),
                    ("session", Arg::Text(&suffix)),
                ],
            );
        }
        fmt("tasks.jobs.kind", &args)
    }
}
