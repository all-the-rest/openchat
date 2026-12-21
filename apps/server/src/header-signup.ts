/**
 * Just-in-time account creation from the Authentik group claim (#204).
 *
 * Header mode normally maps a trusted identity to an existing account. When
 * the owner configures `AUTH_SIGNUP_GROUP`, an unknown identity that belongs
 * to one of those groups gets exactly one `user` account on its first request
 * instead: the group is the project's access list. Everything here reads the
 * headers through `header-auth`, so the same trust boundary applies - only
 * the direct gate peer, one bounded value, never a client header.
 *
 * Deliberate limits:
 *   - an identity that already has an account (even a DISABLED one) is never
 *     provisioned again: disabling is an admin decision, not a signup race;
 *   - the created account always has role `user`; an admin promotes it;
 *   - the password digest hashes a random unknown value, so no login can ever
 *     supply it (header mode has no password form);
 *   - creation is charged to the per-address login throttle, so a
 *     misconfigured proxy cannot mint accounts without a bound;
 *   - the Authentik email is only a preferred login name: when it is absent,
 *     invalid or already taken, a deterministic synthetic address under a
 *     reserved domain is used instead, never another account's address.
 */
import { createHash, randomBytes } from "node:crypto"
import { hashAccountPassword } from "./account-bootstrap"
import { isValidEmail, normalizeEmail } from "./account-email"
import { AccountStoreError } from "./account-store-error"
import type { AccountStore, AccountUser } from "./account-store"
import type { ReconcileAccounts } from "./account-reconcile"
import type { AuthSettings } from "./auth"
import type { EnvConfig } from "./env"
import {
  matchedSignupGroup,
  readTrustedEmail,
  readTrustedGroups,
  readTrustedIdentity,
  signupGroupNames,
} from "./header-auth"
import type { ProvisionAccount } from "./invite-routes"
import { SHARED_IDENTITY_MESSAGE, sharesOneHansIdentity } from "./principal-isolation"
import type { FixedWindowThrottle, VerificationGate } from "./throttle"

/**
 * Reserved TLD (RFC 2606): a synthetic signup address can never receive mail
 * or collide with a real mailbox.
 */
export const SYNTHETIC_SIGNUP_DOMAIN = "authentik.invalid"

/**
 * Deterministic address for an identity that has no usable Authentik email.
 * It is one-way (the uid is hashed), so the login list never reveals the gate
 * identity, and stable across restarts for the same uid.
 */
export function syntheticSignupEmail(identity: string, hexLength = 16): string {
  const digest = createHash("sha256")
    .update(`openchat-header-signup\u0000${identity}`)
    .digest("hex")
  return `authentik-${digest.slice(0, hexLength)}@${SYNTHETIC_SIGNUP_DOMAIN}`
}

export interface SignupCandidate {
  identity: string
  group: string
}

/**
 * Whether this request COULD be provisioned, without doing any async work.
 * The node adapter uses it to let such a request reach the app instead of
 * refusing it before the body is read; the app then provisions in the
 * middleware. Null for every case that must not create an account.
 */
export function headerSignupCandidate(
  request: Request,
  settings: AuthSettings,
  signupGroup: string,
  accounts: AccountStore | undefined,
  remoteAddress?: string,
): SignupCandidate | null {
  if (settings.mode !== "header" || !accounts) return null
  const groups = signupGroupNames(signupGroup)
  if (groups.length === 0) return null
  const identity = readTrustedIdentity(request, settings, remoteAddress)
  if (!identity) return null
  // Any existing account - enabled or disabled - owns this identity.
  if (accounts.findByExternalId(identity)) return null
  const group = matchedSignupGroup(
    readTrustedGroups(request, settings, remoteAddress),
    groups,
  )
  return group ? { identity, group } : null
}

export type SignupAttempt =
  /** The account now exists (created here or by a concurrent request). */
  | { outcome: "retry" }
  | { outcome: "throttled"; retryAfterSeconds: number }
  /** A second account would share one Hans identity (no SSO header). */
  | { outcome: "refused"; message: string }
  | { outcome: "skipped" }

export interface HeaderSignupOptions {
  accounts: AccountStore
  settings: AuthSettings
  /** Signup group plus the backend identity mode the guard reads. */
  config: Pick<EnvConfig, "AUTH_SIGNUP_GROUP" | "BACKEND_MODE" | "HANS_SSO_HEADER">
  /** Shared per-address login budget; every creation attempt is charged. */
  loginThrottle: FixedWindowThrottle
  /** Caps concurrent bcrypt rounds, like login and invite acceptance. */
  verificationGate: VerificationGate
  provisionAccount?: ProvisionAccount
  reconcileAccounts?: ReconcileAccounts
  /** Audit sink; defaults to `console.log` with the server prefix. */
  log?: (message: string) => void
}

export interface HeaderSignup {
  provision(
    request: Request,
    remoteAddress: string | undefined,
    address: string,
  ): Promise<SignupAttempt>
}

export function createHeaderSignup(options: HeaderSignupOptions): HeaderSignup {
  const { accounts, settings, loginThrottle, verificationGate } = options
  const configuredGroups = signupGroupNames(options.config.AUTH_SIGNUP_GROUP)
  const log = options.log ?? ((message: string) => console.log(`[openchat] ${message}`))
  /** One in-flight creation per identity: concurrent gate requests share it. */
  const pending = new Map<string, Promise<AccountUser | null>>()

  /** The preferred Authentik address or a free deterministic fallback. */
  function chooseEmail(identity: string, trustedEmail: string | undefined): string {
    const normalized = trustedEmail ? normalizeEmail(trustedEmail) : ""
    const candidates = [
      ...(normalized && isValidEmail(normalized) ? [normalized] : []),
      syntheticSignupEmail(identity, 16),
      syntheticSignupEmail(identity, 64),
    ]
    for (const email of candidates) {
      if (!accounts.findByEmail(email)) return email
    }
    throw new AccountStoreError("email_taken", "no free signup address")
  }

  /** Best effort, like the post-accept mirror: signup never fails on Hans. */
  async function provisionDownstream(account: AccountUser): Promise<void> {
    const actorId = accounts
      .users()
      .find((user) => user.role === "super-admin" && !user.disabledAt)?.id
    if (options.provisionAccount && actorId) {
      const { passwordHash: _passwordHash, ...safeAccount } = account
      try {
        await options.provisionAccount(safeAccount, actorId)
      } catch {
        // Never echo the upstream error; the id is not a secret.
        log(`header signup: downstream provisioning failed for account ${account.id}`)
      }
    }
    const run = options.reconcileAccounts
    if (run) void run().catch(() => undefined)
  }

  async function create(
    candidate: SignupCandidate,
    request: Request,
    remoteAddress?: string,
  ): Promise<AccountUser | null> {
    if (!verificationGate.tryAcquire()) return null
    let passwordHash: string
    try {
      // A random value nobody knows: the store needs a digest, but no login
      // can ever supply this one, and the gate replaces it on every request.
      passwordHash = await hashAccountPassword(randomBytes(32).toString("base64url"))
    } finally {
      verificationGate.release()
    }
    const email = chooseEmail(
      candidate.identity,
      readTrustedEmail(request, settings, remoteAddress),
    )
    let account: AccountUser
    try {
      account = accounts.createUser({
        email,
        passwordHash,
        role: "user",
        externalId: candidate.identity,
      })
    } catch (error) {
      // The preferred address may have been taken between the check and the
      // write by another identity: the synthetic address is derived from THIS
      // uid, so fall back to it instead of refusing the signup.
      if (!(error instanceof AccountStoreError) || error.code !== "email_taken") throw error
      account = accounts.createUser({
        email: syntheticSignupEmail(candidate.identity, 64),
        passwordHash,
        role: "user",
        externalId: candidate.identity,
      })
    }
    // Audit line: the account id and the matched group only. Never the uid
    // header value, the email or the password digest.
    log(`header signup: created account ${account.id} for Authentik group ${candidate.group}`)
    await provisionDownstream(account)
    return account
  }

  /** Deduplicates concurrent requests for the same identity. */
  function createOnce(
    candidate: SignupCandidate,
    request: Request,
    remoteAddress?: string,
  ): Promise<AccountUser | null> {
    const running = pending.get(candidate.identity)
    if (running) return running
    const run = create(candidate, request, remoteAddress)
      .catch(() => null)
      .finally(() => pending.delete(candidate.identity))
    pending.set(candidate.identity, run)
    return run
  }

  return {
    async provision(request, remoteAddress, address) {
      if (settings.mode !== "header" || configuredGroups.length === 0) {
        return { outcome: "skipped" }
      }
      const identity = readTrustedIdentity(request, settings, remoteAddress)
      if (!identity) return { outcome: "skipped" }
      const existing = accounts.findByExternalId(identity)
      if (existing) {
        // A disabled account stays disabled: no resurrection by signing in.
        return existing.disabledAt ? { outcome: "skipped" } : { outcome: "retry" }
      }
      const group = matchedSignupGroup(
        readTrustedGroups(request, settings, remoteAddress),
        configuredGroups,
      )
      if (!group) return { outcome: "skipped" }
      // A second enabled account without the forwarded SSO header would
      // authenticate as the same Hans user; invites refuse it too (#187).
      if (
        sharesOneHansIdentity({
          backendMode: options.config.BACKEND_MODE,
          mode: settings.mode,
          ssoHeader: options.config.HANS_SSO_HEADER,
          enabledAccounts: accounts.users().filter((user) => !user.disabledAt).length + 1,
        })
      ) {
        return { outcome: "refused", message: SHARED_IDENTITY_MESSAGE }
      }
      const throttle = loginThrottle.check(address)
      if (throttle.limited) {
        return { outcome: "throttled", retryAfterSeconds: throttle.retryAfterSeconds }
      }
      // Charge before the async hash: a parallel burst cannot all pass the
      // check while the bucket still reads empty.
      loginThrottle.record(address)
      const account = await createOnce({ identity, group }, request, remoteAddress)
      return account ? { outcome: "retry" } : { outcome: "skipped" }
    },
  }
}
