//! Keep these bounds in step with packages/contracts/src/tasks.ts. The host
//! checks timezone existence and whether a cron expression has a real slot.
use super::create::{Form, Mode};
pub(super) type Errors = [Option<&'static str>; 7];
pub(super) fn validate(f: &Form, now: f64) -> Errors {
    let [prompt, after, at, every, cron, zone, end] = f.fields.each_ref().map(|e| e.text.as_str());
    let mut errors = [None; 7];
    if prompt.trim().is_empty() {
        errors[0] = Some("tasks.create.errorPrompt");
    }
    match f.mode {
        Mode::After if !duration(after, false) => errors[1] = Some("tasks.create.errorDuration"),
        Mode::At if !future(at, now) => errors[2] = Some("tasks.create.errorAt"),
        Mode::Every if !duration(every, true) => errors[3] = Some("tasks.create.errorEvery"),
        Mode::Cron if !valid_cron(cron) => errors[4] = Some("tasks.create.errorCron"),
        _ => {}
    }
    if f.mode.recurring() {
        if !zone.trim().is_empty() && !timezone(zone.trim()) {
            errors[5] = Some("tasks.create.errorTimezone");
        }
        if !end.is_empty() && !future(end, now) {
            errors[6] = Some("tasks.create.errorEndDate");
        }
    }
    errors
}
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}
fn number(s: &str) -> Option<u32> {
    digits(s).then(|| s.parse().ok()).flatten()
}
pub(super) fn duration(s: &str, every: bool) -> bool {
    let mut words = s.split_whitespace();
    let Some(n) = words.next().and_then(number) else {
        return false;
    };
    let Some(unit) = words.next() else {
        return false;
    };
    if words.next().is_some() {
        return false;
    }
    let unit = unit.to_ascii_lowercase();
    let seconds = match unit.strip_suffix('s').unwrap_or(&unit) {
        "second" => 1,
        "minute" => 60,
        "hour" => 3600,
        "day" => 86400,
        "week" => 604800,
        _ => return false,
    };
    n > 0 && n <= 7_776_000 / seconds && (!every || n * seconds >= 60)
}
pub(super) fn valid_cron(s: &str) -> bool {
    let mut fields = s.split_whitespace();
    for (min, max) in [(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)] {
        let Some(field) = fields.next() else {
            return false;
        };
        for item in field.split(',') {
            let base = if let Some((base, step)) = item.split_once('/') {
                if !digits(step) || step.bytes().all(|b| b == b'0') {
                    return false;
                }
                base
            } else {
                item
            };
            if base == "*" {
                continue;
            }
            let (lo, hi) = base.split_once('-').unwrap_or((base, base));
            let (Some(a), Some(b)) = (number(lo), number(hi)) else {
                return false;
            };
            if a < min || b > max || a > b {
                return false;
            }
        }
    }
    fields.next().is_none()
}
fn offset(s: &str) -> Option<i64> {
    if !s.is_ascii() || s.len() != 6 || !s.starts_with(['+', '-']) || &s[3..4] != ":" {
        return None;
    }
    let h = number(&s[1..3])?;
    let m = number(&s[4..])?;
    (h <= 23 && m <= 59).then_some((h * 60 + m) as i64 * if s.starts_with('-') { -1 } else { 1 })
}
pub(super) fn timezone(s: &str) -> bool {
    offset(s).is_some()
        || (s.len() <= 64
            && s.starts_with(|c: char| c.is_ascii_alphabetic())
            && s.split('/').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_+-".contains(&b))
            }))
}
pub(super) fn future(s: &str, now: f64) -> bool {
    instant(s).is_some_and(|epoch| epoch > now)
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = r#"
export { openchatScheduleInstant } from "../../bridge.js";
"#)]
extern "C" {
    #[wasm_bindgen::prelude::wasm_bindgen(js_name = openchatScheduleInstant)]
    fn js_schedule_instant(value: &str) -> Option<String>;
}

/// Never send an offset-less wall clock to a server in another timezone.
/// Native render/tests use the same deterministic UTC clock as instant().
pub(super) fn wire_instant(s: &str) -> Option<String> {
    instant(s)?;
    #[cfg(target_arch = "wasm32")]
    {
        js_schedule_instant(s)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        if s.ends_with('Z') || s[16..].contains(['+', '-']) {
            Some(s.into())
        } else {
            Some(format!("{s}Z"))
        }
    }
}
fn instant(s: &str) -> Option<f64> {
    if !s.is_ascii()
        || s.len() < 16
        || &s[4..5] != "-"
        || &s[7..8] != "-"
        || &s[10..11] != "T"
        || &s[13..14] != ":"
    {
        return None;
    }
    let y = number(&s[..4])?;
    let m = number(&s[5..7])?;
    let d = number(&s[8..10])?;
    let h = number(&s[11..13])?;
    let min = number(&s[14..16])?;
    if !(2000..=2100).contains(&y)
        || !(1..=12).contains(&m)
        || !(1..=31).contains(&d)
        || h > 24
        || min > 59
    {
        return None;
    }
    let mut rest = &s[16..];
    let mut sec = 0;
    let mut ms = 0;
    if let Some(tail) = rest.strip_prefix(':') {
        sec = number(tail.get(..2)?)?;
        rest = &tail[2..];
        if let Some(frac) = rest.strip_prefix('.') {
            let n = frac.bytes().take_while(u8::is_ascii_digit).count();
            if !(1..=3).contains(&n) {
                return None;
            }
            ms = number(&frac[..n])? * 10u32.pow(3 - n as u32);
            rest = &frac[n..];
        }
    }
    if sec > 59 || (h == 24 && min + sec + ms != 0) {
        return None;
    }
    let zone = match rest {
        "" | "Z" => 0,
        _ => offset(rest)?,
    };
    #[cfg(target_arch = "wasm32")]
    {
        let _ = zone;
        let wire = js_schedule_instant(s)?;
        let epoch = js_sys::Date::parse(&wire);
        epoch.is_finite().then_some(epoch)
    }
    // Deterministic UTC clock for native rendering/tests; browser local instants
    // above use Date.parse, including the user's UTC offset and DST transitions.
    #[cfg(not(target_arch = "wasm32"))]
    {
        let leap = |year: u32| year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
        let days = (1970..y)
            .map(|year| if leap(year) { 366 } else { 365 })
            .sum::<u32>()
            + [
                31,
                if leap(y) { 29 } else { 28 },
                31,
                30,
                31,
                30,
                31,
                31,
                30,
                31,
                30,
                31,
            ][..m as usize - 1]
                .iter()
                .sum::<u32>()
            + d
            - 1;
        Some(
            (((days as i64 * 1440 + (h * 60 + min) as i64 - zone) * 60 + sec as i64) * 1000
                + ms as i64) as f64,
        )
    }
}
