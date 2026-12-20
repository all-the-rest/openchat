/**
 * Code surface configuration: host origin, ticket secret and lifetime, and
 * the status-probe timeout. Split from `env.ts` to keep that file under the
 * repository's file-length ceiling.
 */
import { randomBytes } from "node:crypto"
import { MIN_SECRET_LENGTH } from "./env-browser-auth"
import { read, readNumber, readSecret } from "./env-parse"
import { readCodeHostOrigin } from "./env-urls"

const DEFAULT_CODE_TICKET_TTL_SECONDS = 60
const DEFAULT_CODE_STATUS_TIMEOUT_MS = 2_000
/** Matches the Code host's probe bound: a status probe must not hold a socket. */
const MIN_CODE_STATUS_TIMEOUT_MS = 100
const MAX_CODE_STATUS_TIMEOUT_MS = 10_000
/** Matches `MAX_TICKET_TTL_SECONDS` in `@openchat/code-ticket`. */
const MAX_CODE_TICKET_TTL_SECONDS = 60

export interface CodeEnv {
  /** Whether the deployment offers the Code surface at all (`CODE_SURFACE_ENABLED`). */
  codeSurfaceEnabled: boolean
  codeHostOrigin: string
  codeTicketSecret: string | undefined
  codeTicketTtl: number
  codeStatusTimeoutMs: number
}

/** Reads and validates the code surface; warnings never contain the secret. */
export function loadCodeEnv(
  source: Record<string, string | undefined>,
  options: { production: boolean; warn: (message: string) => void },
): CodeEnv {
  const { production, warn } = options
  // Opt-out flag: the surface is offered unless the deployment turns it off,
  // so an existing stack that never sets the variable keeps working.
  const surfaceValue = read(source, "CODE_SURFACE_ENABLED")?.toLowerCase()
  const offValues = ["0", "false", "off", "no"]
  const onValues = ["1", "true", "on", "yes"]
  if (surfaceValue !== undefined && !onValues.includes(surfaceValue) && !offValues.includes(surfaceValue)) {
    warn("CODE_SURFACE_ENABLED has an unknown value; offering the Code surface")
  }
  const codeSurfaceEnabled = surfaceValue === undefined || !offValues.includes(surfaceValue)
  const codeHostOrigin = readCodeHostOrigin(source)
  let codeTicketSecret = readSecret(source, "CODE_TICKET_SECRET")
  let codeTicketTtl = readNumber(
    source,
    "CODE_TICKET_TTL_SECONDS",
    DEFAULT_CODE_TICKET_TTL_SECONDS,
    warn,
  )
  if (codeTicketTtl > MAX_CODE_TICKET_TTL_SECONDS) {
    if (production) {
      throw new Error(
        `CODE_TICKET_TTL_SECONDS must not exceed ${MAX_CODE_TICKET_TTL_SECONDS} seconds ` +
          "when NODE_ENV=production",
      )
    }
    warn(
      `CODE_TICKET_TTL_SECONDS is above the ${MAX_CODE_TICKET_TTL_SECONDS} s ceiling; ` +
        "using the ceiling",
    )
    codeTicketTtl = MAX_CODE_TICKET_TTL_SECONDS
  }
  if (codeHostOrigin) {
    if (production && new URL(codeHostOrigin).protocol !== "https:") {
      throw new Error("CODE_HOST_ORIGIN must use https when NODE_ENV=production")
    }
    if (!codeTicketSecret) {
      if (production) {
        throw new Error(
          "CODE_TICKET_SECRET must be set when CODE_HOST_ORIGIN is configured " +
            "and NODE_ENV=production",
        )
      }
      codeTicketSecret = randomBytes(32).toString("base64url")
      warn("CODE_TICKET_SECRET is unset; generated an ephemeral secret for this boot")
    } else if (production && codeTicketSecret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `CODE_TICKET_SECRET must be at least ${MIN_SECRET_LENGTH} characters when ` +
          "NODE_ENV=production",
      )
    }
  }

  let codeStatusTimeoutMs = readNumber(
    source,
    "CODE_STATUS_TIMEOUT_MS",
    DEFAULT_CODE_STATUS_TIMEOUT_MS,
    warn,
  )
  if (codeStatusTimeoutMs < MIN_CODE_STATUS_TIMEOUT_MS) {
    warn(
      `CODE_STATUS_TIMEOUT_MS is below the ${MIN_CODE_STATUS_TIMEOUT_MS} ms floor; ` +
        "using the floor",
    )
    codeStatusTimeoutMs = MIN_CODE_STATUS_TIMEOUT_MS
  } else if (codeStatusTimeoutMs > MAX_CODE_STATUS_TIMEOUT_MS) {
    warn(
      `CODE_STATUS_TIMEOUT_MS is above the ${MAX_CODE_STATUS_TIMEOUT_MS} ms ceiling; ` +
        "using the ceiling",
    )
    codeStatusTimeoutMs = MAX_CODE_STATUS_TIMEOUT_MS
  }

  return { codeSurfaceEnabled, codeHostOrigin, codeTicketSecret, codeTicketTtl, codeStatusTimeoutMs }
}
