use super::*;
use std::collections::HashSet;

pub(super) const VOCAB: [(&str, &[&str]); 4] = [
    (
        "kind",
        &[
            "preference",
            "profile",
            "project",
            "decision",
            "episode",
            "snippet",
        ],
    ),
    ("trust", &["explicit", "observed", "inferred"]),
    ("status", &["active", "superseded", "expired", "deleted"]),
    ("scope", &["shared", "own"]),
];
pub(super) fn bounded(raw: &str, n: usize) -> String {
    let units: Vec<_> = raw.encode_utf16().take(n + 1).collect();
    if units.len() > n {
        String::from_utf16_lossy(&units[..n - 1]) + "…"
    } else {
        raw.into()
    }
}
pub(super) fn label(group: &str, value: &str) -> String {
    if group == "actor" && value.is_empty() {
        return t("memory.actor.notRecorded").into();
    }
    if VOCAB
        .iter()
        .any(|(g, values)| *g == group && values.contains(&value))
        || group == "actor" && matches!(value, "agent" | "owner" | "system")
    {
        t(&format!("memory.{group}.{value}")).into()
    } else {
        bounded(value, 48)
    }
}
#[derive(Default)]
pub(super) struct Filters {
    pub search: TextEdit,
    pub topic: TextEdit,
    pub values: [String; 4],
    pub combos: [rune_kit::ComboboxState; 4],
}
impl Filters {
    pub fn active(&self) -> bool {
        !self.search.text.is_empty()
            || !self.topic.text.is_empty()
            || self.values.iter().any(|s| !s.is_empty())
    }
    pub fn url(&self) -> String {
        let [kind, trust, status, scope] = &self.values;
        let mut url = String::from("/api/memory/search");
        let mut sep = '?';
        for (key, value) in [
            ("search", &self.search.text),
            ("kind", kind),
            ("trust", trust),
            ("status", status),
            ("topicTag", &self.topic.text),
            ("scope", scope),
        ] {
            let value = value.trim();
            if value.is_empty() {
                continue;
            }
            url.push(sep);
            sep = '&';
            url.push_str(key);
            url.push('=');
            for b in value.bytes() {
                match b {
                    b' ' => url.push('+'),
                    b if b.is_ascii_alphanumeric() || b"*-._".contains(&b) => url.push(b as char),
                    _ => url.push_str(&format!("%{b:02X}")),
                }
            }
        }
        url
    }
    pub fn visible<'a>(&'a self, facts: &'a [Fact], now: f64) -> impl Iterator<Item = &'a Fact> {
        let topic = self.topic.text.trim().to_lowercase();
        let q = self.search.text.trim().to_lowercase();
        facts.iter().filter(move |f| {
            let status = effective_fact(f, now);
            self.values
                .iter()
                .zip([&f.kind, &f.trust, &status, &f.scope])
                .all(|(needle, v)| needle.is_empty() || needle == v.as_str())
                && (topic.is_empty()
                    || std::iter::once(&f.topic)
                        .chain(&f.tags)
                        .any(|s| s.to_lowercase().contains(&topic)))
                && (q.is_empty()
                    || [&f.id, &f.kind, &f.topic, &f.text, &f.session, &f.message]
                        .into_iter()
                        .chain(&f.tags)
                        .map(String::as_str)
                        .collect::<Vec<_>>()
                        .join("\n")
                        .to_lowercase()
                        .contains(&q))
        })
    }
}
#[derive(Default)]
pub(super) struct Fact {
    pub id: String,
    pub kind: String,
    pub topic: String,
    pub text: String,
    pub trust: String,
    pub status: String,
    pub scope: String,
    pub reason: String,
    pub actor: String,
    pub tags: Vec<String>,
    pub supersedes: Vec<String>,
    pub session: String,
    pub message: String,
    pub at: String,
    pub created: String,
    pub confirmed: String,
    pub expires: String,
}
pub(super) struct Audit {
    pub at: String,
    pub actor: String,
    pub action: String,
    pub reason: String,
    pub ids: Vec<String>,
}
pub(super) struct Results {
    pub facts: Vec<Fact>,
    pub total: usize,
    pub truncated: bool,
    pub scan_truncated: bool,
}
pub(super) fn string(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .into()
}
fn strings(v: &Value, key: &str) -> Option<Vec<String>> {
    match v.get(key) {
        None | Some(Value::Null) => Some(vec![]),
        Some(a) => a
            .as_array()?
            .iter()
            .map(|x| Some(x.as_str()?.into()))
            .collect(),
    }
}
pub(super) fn number(v: &Value, key: &str) -> Option<usize> {
    let n = v.get(key)?.as_f64()?;
    (n >= 0. && n.fract() == 0. && n <= u32::MAX as f64).then_some(n as usize)
}
pub(super) fn valid(id: &str) -> bool {
    !matches!(id.trim(), "" | "." | "..") && !id.chars().any(char::is_control)
}
fn facts(root: &Value) -> Option<Vec<Fact>> {
    let mut seen = HashSet::new();
    root.get("facts")?
        .as_array()?
        .iter()
        .map(|v| {
            let id = string(v, "id");
            if !valid(&id) || !seen.insert(id.clone()) {
                return None;
            }
            let get = |k| string(v, k);
            let missing = Value::Null;
            let src = v.get("source").unwrap_or(&missing);
            let expires = get("expiresAt");
            let status = v.get("status")?.as_str()?.to_owned();
            Some(Fact {
                id,
                kind: v.get("kind")?.as_str()?.into(),
                text: v.get("text")?.as_str()?.into(),
                trust: v.get("trust")?.as_str()?.into(),
                topic: get("topic"),
                status,
                scope: get("scope"),
                reason: get("reason"),
                actor: get("actor"),
                tags: strings(v, "tags")?,
                supersedes: strings(v, "supersedes")?,
                session: string(src, "sessionID"),
                message: string(src, "messageID"),
                at: string(src, "at"),
                created: get("createdAt"),
                confirmed: get("lastConfirmedAt"),
                expires,
            })
        })
        .collect()
}
pub(super) fn effective(status: String, expiry: f64, now: f64) -> String {
    if status == "active" && expiry <= now {
        "expired".into()
    } else {
        status
    }
}
pub(super) fn effective_fact(f: &Fact, now: f64) -> String {
    effective(f.status.clone(), expiry_ms(&f.expires), now)
}
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
/// Epoch milliseconds for the server's ISO-8601 `expiresAt`, or NaN when
/// absent/unparseable (mirroring `Date.parse` on the values the store emits:
/// UTC `Z` timestamps). A zone-less value reads as UTC.
pub(super) fn expiry_ms(value: &str) -> f64 {
    let nan = f64::NAN;
    let (date, rest) = match value.split_once(['T', 't', ' ']) {
        Some((d, r)) => (d, Some(r)),
        None => (value, None),
    };
    let mut dp = date.split('-');
    let (Some(y), Some(mo), Some(d), None) = (dp.next(), dp.next(), dp.next(), dp.next()) else {
        return nan;
    };
    let (Ok(y), Ok(mo), Ok(d)) = (y.parse::<i64>(), mo.parse::<i64>(), d.trim().parse::<i64>())
    else {
        return nan;
    };
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return nan;
    }
    let mut ms = days_from_civil(y, mo, d) as f64 * 86_400_000.;
    let Some(rest) = rest else { return ms };
    let (time, zone) = match rest.rfind(['Z', 'z']) {
        Some(i) if i == rest.len() - 1 => (&rest[..i], 0i64),
        _ => match rest.find(['+', '-']) {
            Some(i) => {
                let z = &rest[i + 1..];
                let (sign, z) = if rest.as_bytes()[i] == b'-' {
                    (-1i64, z)
                } else {
                    (1i64, z)
                };
                let mut zp = z.split(':');
                let (h, mi) = match (zp.next(), zp.next(), zp.next()) {
                    (Some(h), Some(m), None) => (h, m),
                    (Some(h), None, None) if h.len() == 4 => (&h[..2], &h[2..]),
                    (Some(h), None, None) if h.len() <= 2 => (h, "0"),
                    _ => return nan,
                };
                let (Ok(h), Ok(mi)) = (h.parse::<i64>(), mi.parse::<i64>()) else {
                    return nan;
                };
                (&rest[..i], sign * (h * 60 + mi) * 60_000)
            }
            None => (rest, 0i64),
        },
    };
    let mut tp = time.split(':');
    let (Some(h), Some(mi)) = (tp.next(), tp.next()) else {
        return nan;
    };
    let sec = tp.next().unwrap_or("0");
    if tp.next().is_some() {
        return nan;
    }
    let (Ok(h), Ok(mi)) = (h.parse::<i64>(), mi.parse::<i64>()) else {
        return nan;
    };
    let (sec_i, frac_ms) = match sec.split_once('.') {
        Some((s, frac)) => {
            if frac.is_empty() || !frac.bytes().all(|b| b.is_ascii_digit()) {
                return nan;
            }
            let mut digits = frac.to_owned();
            digits.truncate(3);
            while digits.len() < 3 {
                digits.push('0');
            }
            match s.parse::<i64>() {
                Ok(v) => (v, digits.parse::<i64>().unwrap_or(0)),
                Err(_) => return nan,
            }
        }
        None => match sec.parse::<i64>() {
            Ok(v) => (v, 0),
            Err(_) => return nan,
        },
    };
    if h > 24 || mi > 59 || sec_i > 60 {
        return nan;
    }
    ms += (h * 3600 + mi * 60 + sec_i) as f64 * 1000. + frac_ms as f64 - zone as f64;
    ms
}
pub(super) fn loaded(body: &str) -> Option<(Vec<Fact>, Vec<Audit>)> {
    let root = rune_json::parse_owned(body).ok()?;
    let audit = root
        .get("audit")?
        .as_array()?
        .iter()
        .map(|v| {
            Some(Audit {
                at: string(v, "at"),
                actor: string(v, "actor"),
                action: string(v, "action"),
                reason: string(v, "reason"),
                ids: strings(v, "ids")?,
            })
        })
        .collect::<Option<_>>()?;
    Some((facts(&root)?, audit))
}
pub(super) fn results(body: &str) -> Option<Results> {
    let root = rune_json::parse_owned(body).ok()?;
    let facts = facts(&root)?;
    let total = number(&root, "total")?;
    if total < facts.len() {
        return None;
    }
    Some(Results {
        facts,
        total,
        truncated: root.get("truncated").and_then(Value::as_bool) == Some(true),
        scan_truncated: root.get("scanTruncated").and_then(Value::as_bool) == Some(true),
    })
}
impl State {
    pub(super) fn shown(&self) -> Vec<&Fact> {
        match &self.result {
            Some(r) => r.facts.iter().collect(),
            None => self.filters.visible(&self.facts, browser::now()).collect(),
        }
    }
    pub(super) fn actor(&self, f: &Fact) -> &str {
        self.actors
            .get(&f.id)
            .map(String::as_str)
            .unwrap_or_default()
    }
    pub(super) fn reverse(&self, id: &str) -> Vec<&str> {
        self.links
            .get(id)
            .into_iter()
            .flatten()
            .map(String::as_str)
            .collect()
    }
    pub(super) fn excerpt(&self, id: &str) -> String {
        self.excerpts
            .get(id)
            .cloned()
            .unwrap_or_else(|| bounded(id, 60))
    }
    pub(super) fn index(&mut self) {
        self.links.clear();
        self.actors.clear();
        self.excerpts.clear();
        let view = self.result.as_ref().map_or(&self.facts, |r| &r.facts);
        for f in self
            .facts
            .iter()
            .chain(self.result.iter().flat_map(|r| &r.facts))
        {
            self.excerpts.insert(f.id.clone(), bounded(&f.text, 60));
        }
        for f in view {
            if !f.actor.is_empty() {
                self.actors.insert(f.id.clone(), f.actor.clone());
            }
            for old in &f.supersedes {
                self.links
                    .entry(old.clone())
                    .or_default()
                    .push(f.id.clone());
            }
        }
        // Only split-log updates with a corroborating changed pair establish authorship.
        for a in &self.audit {
            if a.actor.is_empty() {
                continue;
            }
            match (a.action.as_str(), a.ids.as_slice()) {
                ("write", ids) => {
                    for id in ids {
                        self.actors
                            .entry(id.clone())
                            .or_insert_with(|| a.actor.clone());
                    }
                }
                ("update", [old, new])
                    if old != new
                        && a.reason == "applied 1 update(s)"
                        && self.links.get(old).is_some_and(|ids| ids.contains(new)) =>
                {
                    self.actors
                        .entry(new.clone())
                        .or_insert_with(|| a.actor.clone());
                }
                _ => {}
            }
        }
    }
    pub(super) fn count_text(&self) -> String {
        if !self.ready || self.facts.is_empty() {
            return String::new();
        }
        if let Some(r) = &self.result {
            showing("memory.search.showing", r.facts.len(), r.total)
        } else {
            self.settled
                .map(|n| showing("memory.filter.showingWindow", n, self.facts.len()))
                .unwrap_or_default()
        }
    }
}
pub(super) fn showing(key: &str, n: usize, total: usize) -> String {
    fmt(
        key,
        &[
            ("shown", Arg::Int(n as i64)),
            ("total", Arg::Int(total as i64)),
        ],
    )
}
