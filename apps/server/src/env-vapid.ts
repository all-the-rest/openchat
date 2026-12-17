/**
 * VAPID configuration (#76). Keys are operator-owned and env-only: a partial
 * trio is a typo, not a deployment mode, so it refuses boot in every mode.
 * Nothing here generates a key or writes a value to a log — error messages name
 * variables only.
 */
import type { EnvSource } from "./env-parse"
import { read, readSecret } from "./env-parse"

export interface VapidEnv {
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY: string
  VAPID_SUBJECT: string
}

/** web-push VAPID keys are unpadded base64url and at least 65/32 bytes. */
const KEY_RE = /^[A-Za-z0-9_-]+$/

function readKey(source: EnvSource, name: string): string | undefined {
  const value = readSecret(source, name)
  if (value === undefined) return undefined
  if (!KEY_RE.test(value) || Buffer.byteLength(value, "utf8") < 40) {
    throw new Error(`${name} must be an unpadded base64url value`)
  }
  return value
}

function readSubject(source: EnvSource): string | undefined {
  const value = read(source, "VAPID_SUBJECT")
  if (value === undefined) return undefined
  try {
    if (value.startsWith("mailto:")) {
      if (!/^mailto:[^\s@]+@[^\s@]+$/i.test(value)) throw new Error()
    } else if (value.startsWith("https:")) {
      const url = new URL(value)
      if (url.username || url.password || url.search || url.hash) throw new Error()
    } else {
      throw new Error()
    }
  } catch {
    throw new Error("VAPID_SUBJECT must be a mailto: address or an https: URL")
  }
  return value
}

/**
 * All three values or none. A fully unconfigured host disables push honestly;
 * a half-configured one is rejected instead of silently dropping notifications.
 */
export function loadVapidEnv(source: EnvSource): VapidEnv {
  const publicKey = readKey(source, "VAPID_PUBLIC_KEY")
  const privateKey = readKey(source, "VAPID_PRIVATE_KEY")
  const subject = readSubject(source)
  const present = [publicKey, privateKey, subject].filter((value) => value !== undefined).length
  if (present > 0 && present < 3) {
    throw new Error(
      "VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT must all be set together",
    )
  }
  return {
    VAPID_PUBLIC_KEY: publicKey ?? "",
    VAPID_PRIVATE_KEY: privateKey ?? "",
    VAPID_SUBJECT: subject ?? "",
  }
}
