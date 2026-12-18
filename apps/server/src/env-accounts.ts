/**
 * Account configuration (#94, slice A).
 *
 * `OPENCHAT_ADMIN_EMAIL` names the bootstrap super-admin's login identity.
 * It is optional: when unset it derives from `OPENCHAT_USER` as
 * `<user>@localhost`, so an existing single-user deployment needs no new
 * value and the documented default keeps working. Kept out of `env.ts` so the
 * loader stays within the file-length budget.
 */
import { isValidEmail, normalizeEmail } from "./account-email"
import { read, type EnvSource } from "./env-parse"

export interface AccountEnv {
  /** Normalized email of the first super-admin; never empty. */
  OPENCHAT_ADMIN_EMAIL: string
}

export function loadAccountEnv(source: EnvSource): AccountEnv {
  const user = read(source, "OPENCHAT_USER") ?? "owner"
  const configured = read(source, "OPENCHAT_ADMIN_EMAIL")
  const email = normalizeEmail(configured ?? `${user}@localhost`)
  if (!isValidEmail(email)) {
    // Names the variable only; the supplied value is never echoed.
    throw new Error(
      "OPENCHAT_ADMIN_EMAIL must be one email address " +
        "(set it explicitly when OPENCHAT_USER cannot form one)",
    )
  }
  return { OPENCHAT_ADMIN_EMAIL: email }
}
