//! Static email source transformation. Nothing here parses into a browser DOM.
use super::*;
use std::ops::Range;
#[derive(Default)]
pub(super) struct Fields {
    pub subject: TextEdit,
    pub body: TextEdit,
    pub recipients: [TextEdit; 3],
    pub readable: bool,
    pub copied: Option<bool>,
}
fn entity(name: &str) -> Option<char> {
    if let Some(decimal) = name.strip_prefix('#') {
        let n = if let Some(hex) = decimal.strip_prefix('x') {
            u32::from_str_radix(hex, 16).ok()?
        } else {
            decimal.parse().ok()?
        };
        return char::from_u32(n).filter(|c| *c != '\0');
    }
    Some(match name.to_ascii_lowercase().as_str() {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{a0}',
        "mdash" => '—',
        "ndash" => '–',
        "hellip" => '…',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "laquo" => '«',
        "raquo" => '»',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        "euro" => '€',
        "pound" => '£',
        _ => return None,
    })
}
fn reference(s: &str) -> Option<(&str, &str)> {
    let end = s.find(|c: char| !c.is_ascii_alphanumeric() && c != '#')?;
    let name = &s[..end];
    let valid = if let Some(hex) = name.strip_prefix("#x") {
        !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit())
    } else if let Some(num) = name.strip_prefix('#') {
        !num.is_empty() && num.bytes().all(|b| b.is_ascii_digit())
    } else {
        name.starts_with(|c: char| c.is_ascii_alphabetic()) && !name.contains('#')
    };
    if !valid {
        return None;
    }
    Some((name, s[end..].strip_prefix(';')?))
}
fn transform(mut input: &str, escape: bool) -> String {
    let mut result = String::new();
    while let Some(c) = input.chars().next() {
        input = &input[c.len_utf8()..];
        if c == '&'
            && let Some((name, rest)) = reference(input)
        {
            input = rest;
            if !escape && let Some(decoded) = entity(name) {
                result.push(decoded)
            } else {
                result.push('&');
                result.push_str(name);
                result.push(';')
            }
        } else if escape {
            match c {
                '&' => result.push_str("&amp;"),
                '<' => result.push_str("&lt;"),
                '>' => result.push_str("&gt;"),
                '"' => result.push_str("&quot;"),
                '\'' => result.push_str("&#39;"),
                _ => result.push(c),
            }
        } else {
            result.push(c)
        }
    }
    result
}
fn opening(lower: &str, name: &str) -> Option<Range<usize>> {
    for (offset, _) in lower.match_indices(&format!("<{name}")) {
        let after = offset + 1 + name.len();
        if lower[after..].starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') {
            continue;
        }
        return Some(offset..after + lower[after..].find('>')? + 1);
    }
    None
}
fn inner(lower: &str, name: &str, last: bool) -> Option<Range<usize>> {
    let start = opening(lower, name)?.end;
    let mut result = None;
    for (offset, _) in lower[start..].match_indices(&format!("</{name}")) {
        let end = start + offset;
        if lower[end + name.len() + 2..].trim_start().starts_with('>') {
            result = Some(start..end);
            if !last {
                break;
            }
        }
    }
    result
}
impl Fields {
    pub fn clear_recipients(&mut self) {
        self.recipients = Default::default();
        self.copied = None;
    }
    pub fn load(&mut self, source: &str) {
        self.copied = None;
        let lower = source.to_ascii_lowercase();
        let body = inner(&lower, "body", true);
        self.readable = body.is_some();
        self.body = TextEdit::new(body.map(|r| &source[r]).unwrap_or_default());
        self.subject = TextEdit::new(
            inner(&lower, "title", false)
                .map(|r| transform(&source[r], false))
                .unwrap_or_default(),
        );
    }
    pub fn rebuild(&self, source: &str) -> Option<String> {
        let mut next = source.to_owned();
        let lower = source.to_ascii_lowercase();
        let subject = transform(&self.subject.text, true);
        if let Some(range) = inner(&lower, "title", false) {
            next.replace_range(range, &subject)
        } else if let Some(head) = opening(&lower, "head") {
            next.insert_str(head.end, &format!("<title>{subject}</title>"))
        } else {
            next.insert_str(
                opening(&lower, "body")?.start,
                &format!("<head><title>{subject}</title></head>"),
            )
        }
        let range = inner(&next.to_ascii_lowercase(), "body", true)?;
        next.replace_range(range, &self.body.text);
        if !lower.trim_start().starts_with("<!doctype") {
            next.insert_str(0, "<!doctype html>")
        }
        Some(next)
    }
    fn addresses(&self, index: usize, sep: &str) -> String {
        self.recipients[index]
            .text
            .split([',', ';'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(sep)
    }
    pub fn copy(&self, source: &str) -> String {
        let mut lines = Vec::new();
        for (i, key) in ["To", "Cc", "Bcc"].iter().enumerate() {
            let value = self.addresses(i, ", ");
            if !value.is_empty() {
                lines.push(format!("{key}: {value}"))
            }
        }
        let subject = self.subject.text.trim();
        if !subject.is_empty() {
            lines.push(format!("Subject: {subject}"))
        }
        if lines.is_empty() {
            source.into()
        } else {
            format!("{}\n\n{source}", lines.join("\n"))
        }
    }
    pub fn mailto(&self) -> String {
        let mut href = format!("mailto:{}", encode(&self.addresses(0, ",")));
        let mut separator = '?';
        for (key, value) in [
            ("cc", self.addresses(1, ",")),
            ("bcc", self.addresses(2, ",")),
            ("subject", self.subject.text.trim().to_owned()),
            ("body", plain(&self.body.text)),
        ] {
            if !value.is_empty() {
                href.push(separator);
                href.push_str(key);
                href.push('=');
                href.push_str(&encode(&value));
                separator = '&'
            }
        }
        href
    }
}
/// Text-only preview and mailto body. Never fetch images, resolve styles, or
/// install scripts, including when tags or references are malformed.
pub(super) fn plain(mut input: &str) -> String {
    let mut text = String::new();
    while let Some((before, rest)) = input.split_once('<') {
        text.push_str(before);
        let Some((tag, after)) = rest.split_once('>') else {
            text.push('<');
            input = rest;
            break;
        };
        let tag = tag
            .trim_start()
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '/')
            .next()
            .unwrap_or("")
            .trim_end_matches('/')
            .to_ascii_lowercase();
        if matches!(
            tag.as_str(),
            "br" | "hr"
                | "/p"
                | "/div"
                | "/h1"
                | "/h2"
                | "/h3"
                | "/h4"
                | "/h5"
                | "/h6"
                | "/li"
                | "/tr"
                | "/table"
        ) {
            text.push('\n')
        }
        input = after;
    }
    text.push_str(input);
    let mut result = String::new();
    for line in transform(&text, false).split('\n') {
        if !result.ends_with("\n\n") {
            result.push('\n')
        }
        result.push_str(line.trim_end_matches([' ', '\t']));
    }
    result.trim().to_owned()
}
