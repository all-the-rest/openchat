//! Client-side mirror of the BFF create rules (`apps/validation.ts`), so
//! the add dialog can mark the field at fault inline. The server stays
//! authoritative. Lengths count UTF-16 code units, like JS `.length`.
use super::*;
use rune::rune_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum AuthMode {
    #[default]
    None,
    Bearer,
    Header,
}
impl AuthMode {
    pub(super) fn word(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Bearer => "bearer",
            Self::Header => "header",
        }
    }
    pub(super) fn parse(word: &str) -> Self {
        match word {
            "bearer" => Self::Bearer,
            "header" => Self::Header,
            _ => Self::None,
        }
    }
}

/// Field error keys in React's insertion order:
/// name, description, url, headerName, authValue.
pub(super) type AddErrors = [Option<&'static str>; 5];
pub(super) const FIELDS: [&str; 5] = ["name", "description", "url", "headerName", "authValue"];

fn ulen(text: &str) -> usize {
    text.encode_utf16().count()
}

/// WHATWG IPv4 number parser: `0x` hex, leading-`0` octal, else decimal.
/// `None` is a parse failure. Values saturate above `u32` so range checks
/// reject them.
fn ipv4_number(part: &str) -> Option<u64> {
    // An empty component (`127..1`) is a parse failure, never 0: the
    // WHATWG parser rejects it. Only an empty remainder AFTER a radix
    // prefix (`0x` alone) still reads as 0.
    if part.is_empty() {
        return None;
    }
    let (radix, digits) =
        if let Some(rest) = part.strip_prefix("0x").or_else(|| part.strip_prefix("0X")) {
            (16, rest)
        } else if part.len() > 1 && part.starts_with('0') {
            (8, &part[1..])
        } else {
            (10, part)
        };
    let mut value: u64 = 0;
    for byte in digits.bytes() {
        let digit = (byte as char).to_digit(radix)? as u64;
        value = value.saturating_mul(radix as u64).saturating_add(digit);
    }
    Some(value)
}

fn ends_in_number(host: &str) -> bool {
    let mut parts: Vec<&str> = host.split('.').collect();
    if parts.last() == Some(&"") {
        if parts.len() == 1 {
            return false;
        }
        parts.pop();
    }
    let Some(last) = parts.last() else {
        return false;
    };
    if !last.is_empty() && last.bytes().all(|b| b.is_ascii_digit()) {
        return true;
    }
    ipv4_number(last).is_some()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum HostKind {
    Name,
    Ipv4([u8; 4]),
    /// Ends-in-number but unparseable: `new URL` throws for the whole URL.
    Invalid,
}

/// Mirrors the WHATWG host parse behind React's `new URL(value)`:
/// numeric spellings (single integer, hex, octal, short quads) normalize
/// to an IPv4 address BEFORE the loopback/LAN classification sees them,
/// so `134744072` classifies as public `8.8.8.8`, never as a LAN label.
fn host_kind(host: &str) -> HostKind {
    if !ends_in_number(host) {
        return HostKind::Name;
    }
    let mut parts: Vec<&str> = host.split('.').collect();
    if parts.last() == Some(&"") {
        parts.pop();
    }
    if parts.len() > 4 {
        return HostKind::Invalid;
    }
    let mut nums: Vec<u64> = Vec::with_capacity(parts.len());
    for part in &parts {
        match ipv4_number(part) {
            Some(n) => nums.push(n),
            None => return HostKind::Invalid,
        }
    }
    let last_index = nums.len() - 1;
    if nums[..last_index].iter().any(|n| *n > 255) {
        return HostKind::Invalid;
    }
    if nums[last_index] >= 256u64.pow((5 - nums.len()) as u32) {
        return HostKind::Invalid;
    }
    let mut addr: u64 = nums[last_index];
    for (i, n) in nums[..last_index].iter().enumerate() {
        addr += n * 256u64.pow((3 - i) as u32);
    }
    HostKind::Ipv4((addr as u32).to_be_bytes())
}

fn ipv4_is_loopback_or_lan([a, b, _, _]: [u8; 4]) -> bool {
    a == 127
        || a == 10
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b))
}

fn is_loopback_or_lan(hostname: &str) -> bool {
    let host = hostname.to_lowercase();
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return true;
    }
    match host_kind(&host) {
        HostKind::Ipv4(addr) => ipv4_is_loopback_or_lan(addr),
        // Callers reject `Invalid` before classification (both schemes);
        // an ambiguous numeric spelling is never a LAN name.
        HostKind::Invalid => false,
        HostKind::Name => !host.contains('.'),
    }
}

/// Mirrors the BFF create-URL rule (`isValidCreateUrl`): the raw authority
/// checks run first, then the WHATWG-parsed host decides — exotic numeric
/// spellings normalize to IPv4 (`134744072` → `8.8.8.8`, `0x7f.1` →
/// `127.0.0.1`) and classify by the normalized address; unparseable
/// numeric or bracketed hosts throw in `new URL` and reject here.
fn valid_create_url(value: &str) -> bool {
    if value.contains('#')
        || value
            .chars()
            .any(|c| c.is_whitespace() || (c as u32) < 0x20 || c as u32 == 0x7f)
    {
        return false;
    }
    let Some(scheme_end) = value.find("://") else {
        return false;
    };
    let scheme = &value[..scheme_end];
    if scheme != "http" && scheme != "https" {
        return false;
    }
    let rest = &value[scheme_end + 3..];
    let authority = rest.split(['/', '?']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let mut bracketed = false;
    let (host, port) = if let Some(stripped) = authority.strip_prefix('[') {
        bracketed = true;
        let Some(close) = stripped.find(']') else {
            return false;
        };
        let tail = &stripped[close + 1..];
        if !tail.is_empty() && !tail.starts_with(':') {
            return false;
        }
        let port = if tail.len() > 1 {
            let digits = &tail[1..];
            if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return false;
            }
            Some(digits)
        } else if tail == ":" {
            return false;
        } else {
            None
        };
        (&stripped[..close], port)
    } else if let Some(colon) = authority.find(':') {
        let digits = &authority[colon + 1..];
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
        (&authority[..colon], Some(digits))
    } else {
        (authority, None)
    };
    if let Some(digits) = port
        && digits.parse::<u32>().map_or(true, |port| port > 65535)
    {
        // `new URL` throws on an out-of-range port.
        return false;
    }
    if host.is_empty()
        || host.starts_with('.')
        || host.ends_with('.')
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    {
        return false;
    }
    // The `new URL` host parse React relies on: bracketed hosts must be
    // real IPv6 addresses (a bracketed IPv4 or junk throws), and an
    // ends-in-number hostname that fails the IPv4 parser throws too.
    let ipv6: Option<std::net::Ipv6Addr> = if bracketed {
        match host.parse() {
            Ok(addr) => Some(addr),
            Err(_) => return false,
        }
    } else if host_kind(&host.to_lowercase()) == HostKind::Invalid {
        return false;
    } else {
        None
    };
    if scheme == "https" {
        return true;
    }
    match ipv6 {
        Some(addr) => {
            let seg = addr.segments();
            seg == [0, 0, 0, 0, 0, 0, 0, 1] || seg[0] & 0xfe00 == 0xfc00
        }
        None => is_loopback_or_lan(host),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn validate(
    name: &str,
    description: &str,
    url: &str,
    auth_mode: AuthMode,
    header_name: &str,
    auth_value: &str,
) -> AddErrors {
    let mut errors: AddErrors = [None; 5];
    let name = name.trim();
    if name.is_empty() {
        errors[0] = Some("apps.add.nameRequired");
    } else if name.contains("__") {
        errors[0] = Some("apps.add.nameDoubleUnderscore");
    } else if is_sidecar(name) {
        // Reserved host-owned sidecar names: a user row so named could
        // never be removed.
        errors[0] = Some("apps.add.nameReserved");
    } else if ulen(name) > 64
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        errors[0] = Some("apps.add.nameInvalid");
    }
    if ulen(description.trim()) > 512 {
        errors[1] = Some("apps.add.descriptionTooLong");
    }
    let url_trimmed = url.trim();
    if url_trimmed.is_empty() {
        errors[2] = Some("apps.add.urlRequired");
    } else if ulen(url_trimmed) > 2048 || !valid_create_url(url_trimmed) {
        errors[2] = Some("apps.add.urlInvalid");
    }
    if auth_mode == AuthMode::Header {
        let header = header_name.trim();
        if header.is_empty() {
            errors[3] = Some("apps.add.headerNameRequired");
        } else if ulen(header) > 128
            || !header
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
        {
            errors[3] = Some("apps.add.headerNameInvalid");
        }
    }
    if auth_mode != AuthMode::None {
        if auth_value.is_empty() {
            errors[4] = Some("apps.add.authValueRequired");
        } else if ulen(auth_value) > 4096 {
            errors[4] = Some("apps.add.authValueTooLong");
        } else if auth_value
            .chars()
            .any(|c| (c as u32) < 0x20 || (0x7f..=0x9f).contains(&(c as u32)))
        {
            errors[4] = Some("apps.add.authValueInvalid");
        }
    }
    errors
}

/// Builds the one create request the BFF accepts from a validated draft,
/// in React's key order. The credential rides this body exactly once.
pub(super) fn create_body(
    name: &str,
    description: &str,
    url: &str,
    auth_mode: AuthMode,
    header_name: &str,
    auth_value: &str,
) -> Option<String> {
    let mut body = vec![("name".into(), Value::String(name.trim().into()))];
    let description = description.trim();
    if !description.is_empty() {
        body.push(("description".into(), Value::String(description.into())));
    }
    body.push(("transport".into(), Value::String("url".into())));
    body.push(("url".into(), Value::String(url.trim().into())));
    let auth = match auth_mode {
        AuthMode::Bearer => vec![
            ("kind".into(), Value::String("bearer".into())),
            ("value".into(), Value::String(auth_value.into())),
        ],
        AuthMode::Header => vec![
            ("kind".into(), Value::String("header".into())),
            ("name".into(), Value::String(header_name.trim().into())),
            ("value".into(), Value::String(auth_value.into())),
        ],
        AuthMode::None => vec![("kind".into(), Value::String("none".into()))],
    };
    body.push(("auth".into(), Value::Object(auth)));
    rune_json::to_string(&Value::Object(body)).ok()
}
