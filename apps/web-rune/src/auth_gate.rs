//! Shared header-mode (IdP gate) detection for the login and invite
//! screens, mirroring React's auth provider: a 2xx `/api/auth/me` body
//! reports `authMode: "header"` (the field is omitted in session/basic
//! modes), while a logged-out gated request never reaches the handler and
//! instead carries one of header mode's 401 codes
//! (`no_account_for_identity` from the auth guard, `identity_required`
//! from the invite route) — React's `HEADER_AUTH_RELOAD_CODES`.

const ME_ENDPOINT: &str = "/api/auth/me";

/// Header mode iff `/api/auth/me` reports it, per the module docs.
pub fn header_mode_from_me(status: u16, body: &str) -> bool {
    let Ok(value) = rune::rune_json::parse_owned(body) else {
        return false;
    };
    if (200..300).contains(&status) {
        return value.get("authMode").and_then(|v| v.as_str()) == Some("header");
    }
    if status == 401 {
        let code = value
            .get("error")
            .and_then(|error| error.get("code"))
            .and_then(|v| v.as_str());
        return matches!(code, Some("no_account_for_identity" | "identity_required"));
    }
    false
}

/// Best-effort auth-mode probe for the header-mode gates; any transport or
/// parse failure leaves the local password forms in place.
#[cfg(target_arch = "wasm32")]
pub(crate) async fn fetch_header_mode() -> bool {
    match fetch_me().await {
        Ok(response) => header_mode_from_me(response.status, &response.body),
        Err(_) => false,
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) async fn fetch_me() -> Result<crate::bridge::FetchResponse, String> {
    let request = crate::bridge::FetchRequest {
        method: "GET".to_owned(),
        url: ME_ENDPOINT.to_owned(),
        body: None,
    };
    crate::bridge::fetch(&request).await
}
