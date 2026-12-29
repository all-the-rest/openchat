pub(super) fn is_artifact_id(value: &str) -> bool {
    is_lower_hex(value, 64)
}

fn is_lower_hex(value: &str, expected_length: usize) -> bool {
    value.len() == expected_length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(super) fn signed_artifact_parts(value: &str) -> Option<(&str, &str)> {
    let scheme_end = value.find("://")?;
    let authority_start = scheme_end + 3;
    let suffix_start = value[authority_start..].find(['/', '?', '#'])? + authority_start;
    let suffix = &value[suffix_start..];
    if !suffix.starts_with('/') {
        return None;
    }

    let query_start = suffix.find('?');
    let fragment_start = suffix.find('#');
    let path_end = [query_start, fragment_start]
        .into_iter()
        .flatten()
        .min()
        .unwrap_or(suffix.len());
    let path = &suffix[..path_end];
    let query = match query_start {
        Some(query) if fragment_start.map_or(true, |fragment| query < fragment) => {
            &suffix[query + 1..fragment_start.unwrap_or(suffix.len())]
        }
        None => "",
        _ => "",
    };
    Some((path, query))
}

pub(super) fn is_signed_artifact_path(path: &str, artifact_id: &str) -> bool {
    // buildUrl appends the signed suffix to the entire configured base.
    // Like media.ts, ignore terminal slashes and allow any deployment prefix,
    // including earlier /a/ segments. Never skip segments inside the suffix.
    let Some((_, rest)) = path.trim_end_matches('/').rsplit_once("/a/") else {
        return false;
    };
    if rest == artifact_id {
        return true;
    }
    let Some(namespaced) = rest.strip_prefix("o/") else {
        return false;
    };
    let Some((namespace, id)) = namespaced.split_once('/') else {
        return false;
    };
    is_lower_hex(namespace, 32) && id == artifact_id
}

#[test]
fn trusted_artifact_urls_match_only_a_complete_path_suffix() {
    let pin = "https://files.example";
    let id = "a".repeat(64);
    let ns = "b".repeat(32);
    let sig = "S".repeat(43);
    let trusted = |url: &str| super::is_trusted_artifact_url(url, &id, pin);
    let query = format!("?exp=123&sig={sig}");
    for path in [
        format!("/prefix/a/{id}"),
        format!("/prefix/a/o/{ns}/{id}"),
        format!("/a/b/c/a/{id}"),
        format!("/prefix//nested/a/{id}///"),
    ] {
        assert!(trusted(&format!("{pin}{path}{query}")));
    }
    for path in [
        format!("/prefix/a/{id}/extra"),
        format!("/a/b/c/junk/{id}"),
        format!("/prefix/a//{id}"),
        format!("/prefix/a/./{id}"),
        format!("/prefix/a/o/{ns}//{id}"),
        format!("/prefix/a/o/{ns}/../{id}"),
        format!("/prefix/a/o/short/{id}"),
        format!("/prefix/a/{id}0"),
    ] {
        assert!(!trusted(&format!("{pin}{path}{query}")));
    }
    for url in [
        format!("https://other.example/prefix/a/{id}{query}"),
        format!("{pin}/prefix/a/{id}?exp=123"),
        format!("{pin}/prefix/a/{id}?sig={sig}"),
        format!("{pin}/other/a/junk{query}&next=/a/{id}"),
    ] {
        assert!(!trusted(&url));
    }
}

pub(super) fn has_valid_signed_query(query: &str) -> bool {
    let mut expiry = None;
    let mut signature = None;
    for parameter in query.split('&') {
        let (key, value) = parameter.split_once('=').unwrap_or((parameter, ""));
        match key {
            "exp" if expiry.is_none() => expiry = Some(value),
            "sig" if signature.is_none() => signature = Some(value),
            "exp" | "sig" => return false,
            _ => {}
        }
    }

    expiry.is_some_and(|value| {
        (1..=15).contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_digit())
    }) && signature.is_some_and(|value| {
        value.len() == 43
            && value.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
            })
    })
}
