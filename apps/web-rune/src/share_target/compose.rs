use crate::app_router::{Route, percent_decode, route_for_path};
const SHARE_TITLE_LIMIT: usize = 200;
const SHARE_TEXT_LIMIT: usize = 4000;
const SHARE_URL_LIMIT: usize = 2048;
const SHARE_TOTAL_LIMIT: usize = 6000;

// ECMAScript trim differs from Rust on BOM and NEXT LINE.
fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == '\u{feff}' || c != '\u{85}' && c.is_whitespace())
}

#[derive(Default)]
pub(crate) struct Input {
    pub draft: Option<String>,
    pub token: Option<String>,
    pub error: Option<&'static str>,
}
pub(crate) fn parse(url: &str) -> Option<Input> {
    let path = url.split('#').next()?;
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    (route_for_path(path) == Route::Share).then(|| search(query))
}
fn search(query: &str) -> Input {
    let mut fields = std::collections::HashMap::new();
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        fields
            .entry(percent_decode(key))
            .or_insert_with(|| percent_decode(value));
    }
    let get = |k: &str| fields.get(k).map(String::as_str).unwrap_or_default();
    let token = trim(get("stash"));
    if (20..=128).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Input {
            token: Some(token.into()),
            ..Default::default()
        };
    }
    let error = match get("shareError") {
        "too_large" => Some("pwa.shareErrorTooLarge"),
        "too_many" => Some("pwa.shareErrorTooMany"),
        "busy" => Some("pwa.shareErrorBusy"),
        "invalid" => Some("pwa.shareErrorInvalid"),
        _ => None,
    };
    let draft = if error.is_none() {
        compose(get("title"), get("text"), get("url"))
    } else {
        None
    };
    Input {
        draft,
        error,
        token: None,
    }
}
pub(super) fn compose(title: &str, text: &str, href: &str) -> Option<String> {
    let (title, text, href) = (trim(title), trim(text), trim(href));
    let mut truncated = false;
    let cap = |value: &str, limit: usize, truncated: &mut bool| -> String {
        if value.chars().count() > limit {
            *truncated = true;
        }
        value.chars().take(limit).collect()
    };
    let mut parts = Vec::new();
    let capped_title = if !title.is_empty() && title != text {
        let capped = cap(title, SHARE_TITLE_LIMIT, &mut truncated);
        parts.push(capped.clone());
        capped
    } else {
        String::new()
    };
    let capped_text = if !text.is_empty() {
        cap(text, SHARE_TEXT_LIMIT, &mut truncated)
    } else {
        String::new()
    };
    if !capped_text.is_empty() {
        parts.push(capped_text.clone());
    }
    if !href.is_empty() && !capped_title.contains(href) && !capped_text.contains(href) {
        parts.push(cap(href, SHARE_URL_LIMIT, &mut truncated));
    }
    let joined = parts.join("\n\n");
    let points: Vec<char> = joined.chars().collect();
    let draft =
        if points.len() > SHARE_TOTAL_LIMIT || (truncated && points.len() == SHARE_TOTAL_LIMIT) {
            truncated = true;
            points[..SHARE_TOTAL_LIMIT - 1].iter().collect()
        } else {
            joined
        };
    if !truncated {
        return (!draft.is_empty()).then_some(draft);
    }
    Some(format!("{draft}…"))
}
