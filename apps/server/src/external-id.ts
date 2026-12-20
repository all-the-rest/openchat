/**
 * The one alphabet for an external identity (#112).
 *
 * Two namespaces carry an `externalId`: an OpenChat account stores the stable
 * hashed Authentik uid (`X-Authentik-Uid`), and Hans stores the OpenChat
 * account id (`u_…`). Both are single opaque tokens, and both are read back
 * from headers or admin APIs, so one validator decides what a token is.
 *
 * Printable ASCII only: control bytes could smuggle a second line into a log
 * or a config, and a comma is refused because a comma-joined header value
 * would look like several identities to a naive reader (the header reader
 * refuses them too). The 256-byte bound matches the header reader's ceiling.
 */

export const MAX_EXTERNAL_ID_LENGTH = 256

export function isValidExternalId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_EXTERNAL_ID_LENGTH &&
    /^[\x21-\x7e]+$/.test(value) &&
    !value.includes(",")
  )
}
