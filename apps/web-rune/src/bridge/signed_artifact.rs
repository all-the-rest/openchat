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
    let Some(rest) = path.strip_prefix("/a/") else {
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
