import type { GoogleApiClient } from "./client"

/**
 * Account label for the connect card (#106, decision 10): Gmail
 * `users.getProfile` → `emailAddress`, else the Calendar primary id. No
 * `openid`/`email`/`userinfo` scope is added for this; both calls use the
 * three granted scopes. The label is display data, so both probes are
 * best-effort: a failure returns `null` and never breaks status.
 */
const MAX_ACCOUNT_LENGTH = 320

function readString(raw: unknown, key: string): string | null {
  if (typeof raw !== "object" || raw === null) return null
  const value = (raw as Record<string, unknown>)[key]
  if (typeof value !== "string") return null
  const clean = value.trim()
  return clean.length === 0 ? null : clean.slice(0, MAX_ACCOUNT_LENGTH)
}

export async function fetchAccountLabel(
  client: GoogleApiClient,
  accessToken: string,
): Promise<string | null> {
  try {
    const profile = await client.getJson(client.gmailProfileUrl(), accessToken)
    const email = readString(profile, "emailAddress")
    if (email !== null) return email
  } catch {
    // Fall through to the Calendar primary id.
  }
  try {
    const primary = await client.getJson(client.calendarPrimaryUrl(), accessToken)
    return readString(primary, "id")
  } catch {
    return null
  }
}
