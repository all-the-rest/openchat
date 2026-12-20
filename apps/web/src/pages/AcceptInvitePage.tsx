import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useLocation, useNavigate } from "react-router-dom"
import type {
  InviteAcceptHeaderRequest,
  InviteAcceptRequest,
  LoginResponse,
} from "@openchat/contracts"
import { ApiError, api } from "../api/client"
import { reloadForGate, useAuthOrNull } from "../auth/provider"
import { LocaleSelect, ThemeToggle } from "../components/controls"
import { useT } from "../i18n/provider"

/** Injectable so component tests exercise the flow without a network. */
export interface AcceptInviteApi {
  acceptInvite(body: InviteAcceptRequest | InviteAcceptHeaderRequest): Promise<LoginResponse>
}

type ErrorKind =
  | "missing"
  | "invalid"
  | "identity"
  | "rateLimited"
  | "unavailable"
  | "failed"
  | "passwordTooShort"

const ERROR_KEY = {
  missing: "invites.missingToken",
  invalid: "invites.invalid",
  identity: "invites.identityRequired",
  rateLimited: "invites.rateLimited",
  unavailable: "invites.unavailable",
  failed: "invites.failed",
  passwordTooShort: "invites.passwordTooShort",
} as const

/** Maps BFF failures to stable keys; upstream text is never rendered. */
function errorKind(failure: unknown): ErrorKind {
  if (!(failure instanceof ApiError)) return "failed"
  if (failure.status === 401 || failure.code === "identity_required") return "identity"
  if (failure.status === 429) return "rateLimited"
  if (failure.status === 503 || failure.code === "provisioning_unavailable") return "unavailable"
  // Schema failures (e.g. a too-short password) are not token failures.
  if (failure.code === "invalid_request") return "failed"
  if (failure.code === "invite_invalid" || failure.status === 400) return "invalid"
  return "failed"
}

/**
 * Public registration screen. There is no free signup: the token comes from
 * the invite link and stays in component state (never storage or logs). The
 * BFF sets the session cookie only after downstream provisioning succeeds, so
 * this page refreshes auth from `/api/auth/me` before navigating into the app.
 */
export interface AcceptInvitePageProps {
  client?: AcceptInviteApi
  /** Auth refresh after acceptance; defaults to the context's `retry()`. */
  onAccepted?: () => Promise<void>
}

export function AcceptInvitePage({ client = api, onAccepted }: AcceptInvitePageProps = {}) {
  const t = useT()
  const auth = useAuthOrNull()
  const headerMode = auth?.authMode === "header"
  const refresh = onAccepted ?? (async () => { await auth?.retry() })
  const navigate = useNavigate()
  const location = useLocation()
  const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? ""
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<ErrorKind | null>(token ? null : "missing")
  const [pending, setPending] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (token) emailRef.current?.focus()
  }, [token])

  // A failure must be reachable: move focus to the error (or to the field
  // that caused it) instead of leaving it on a button that may have vanished.
  useEffect(() => {
    if (!error || error === "missing") return
    if (error === "passwordTooShort") passwordRef.current?.focus()
    else errorRef.current?.focus()
  }, [error])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!token || email.length === 0 || pending) return
    if (!headerMode && password.length < 8) {
      setError("passwordTooShort")
      return
    }
    setPending(true)
    setError(null)
    try {
      // Header mode has no password; the BFF binds the gate's trusted identity
      // to the account. The token still gates onboarding in both modes.
      await client.acceptInvite(
        headerMode
          ? { token, email: email.trim() }
          : { token, email: email.trim(), password },
      )
      await refresh()
      navigate("/", { replace: true })
    } catch (failure) {
      setError(errorKind(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col bg-app text-base-content">
      <div className="flex justify-end gap-2 p-4">
        <LocaleSelect />
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center px-4 pb-20">
        <div className="w-full max-w-sm">
          <p className="mb-6 text-center text-2xl font-semibold">{t("app.name")}</p>
          <form
            onSubmit={(event) => void submit(event)}
            noValidate
            className="w-full rounded-card border border-subtle bg-surface p-6 shadow-md"
          >
            <h1 className="text-xl font-semibold">{t("invites.acceptTitle")}</h1>
            <p className="mt-1 text-sm text-muted">
              {t(headerMode ? "invites.headerAcceptDescription" : "invites.acceptDescription")}
            </p>

            <label htmlFor="accept-email" className="mt-5 block text-sm font-medium">
              {t("invites.emailLabel")}
            </label>
            <input
              id="accept-email"
              ref={emailRef}
              disabled={!token}
              data-testid="accept-invite-email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-describedby={error ? "accept-invite-error" : undefined}
              aria-invalid={error === "invalid" || error === "failed" ? true : undefined}
              className="input field-input mt-1 w-full"
            />

            {headerMode ? (
              <p className="mt-4 text-xs text-muted" data-testid="accept-invite-identity-hint">
                {t("invites.headerIdentityHint")}
              </p>
            ) : (
              <>
                <label htmlFor="accept-password" className="mt-4 block text-sm font-medium">
                  {t("invites.passwordLabel")}
                </label>
                <p id="accept-password-hint" className="mt-1 text-xs text-muted">
                  {t("invites.passwordHint")}
                </p>
                <input
                  id="accept-password"
                  ref={passwordRef}
                  disabled={!token}
                  minLength={8}
                  data-testid="accept-invite-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  aria-describedby={
                    error ? "accept-password-hint accept-invite-error" : "accept-password-hint"
                  }
                  aria-invalid={error === "passwordTooShort" || error === "failed" ? true : undefined}
                  className="input field-input mt-1 w-full"
                />
              </>
            )}

            {error ? (
              <p
                id="accept-invite-error"
                ref={errorRef}
                tabIndex={-1}
                role={error === "missing" ? "status" : "alert"}
                data-testid="accept-invite-error"
                className="mt-2 text-sm text-error outline-none"
              >
                {t(ERROR_KEY[error])}
              </p>
            ) : null}

            <button
              type="submit"
              data-testid="accept-invite-submit"
              disabled={
                !token || email.length === 0 || (!headerMode && password.length === 0)
              }
              aria-disabled={pending || undefined}
              aria-busy={pending}
              className="btn btn-primary mt-5 w-full pointer-coarse:min-h-11"
            >
              {pending
                ? t(headerMode ? "invites.headerAccepting" : "invites.accepting")
                : t(headerMode ? "invites.headerAccept" : "invites.accept")}
            </button>

            {headerMode ? (
              <button
                type="button"
                onClick={() => reloadForGate("manual")}
                className="btn btn-link mt-3 w-full"
                data-testid="accept-invite-back"
              >
                {t("auth.headerSignIn")}
              </button>
            ) : (
              <Link to="/login" className="btn btn-link mt-3 w-full" data-testid="accept-invite-back">
                {t("invites.backToLogin")}
              </Link>
            )}
          </form>
        </div>
      </div>
    </main>
  )
}
