import { useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useLocation, useNavigate } from "react-router-dom"
import type { InviteAcceptRequest, LoginResponse } from "@openchat/contracts"
import { ApiError, api } from "../api/client"
import { useAuthOrNull } from "../auth/provider"
import { LocaleSelect, ThemeToggle } from "../components/controls"
import { useT } from "../i18n/provider"

/** Injectable so component tests exercise the flow without a network. */
export interface AcceptInviteApi {
  acceptInvite(body: InviteAcceptRequest): Promise<LoginResponse>
}

type ErrorKind =
  | "missing"
  | "invalid"
  | "rateLimited"
  | "unavailable"
  | "failed"
  | "passwordTooShort"

const ERROR_KEY = {
  missing: "invites.missingToken",
  invalid: "invites.invalid",
  rateLimited: "invites.rateLimited",
  unavailable: "invites.unavailable",
  failed: "invites.failed",
  passwordTooShort: "invites.passwordTooShort",
} as const

/** Maps BFF failures to stable keys; upstream text is never rendered. */
function errorKind(failure: unknown): ErrorKind {
  if (!(failure instanceof ApiError)) return "failed"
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
  const refresh = onAccepted ?? (async () => { await auth?.retry() })
  const navigate = useNavigate()
  const location = useLocation()
  const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? ""
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<ErrorKind | null>(token ? null : "missing")
  const [pending, setPending] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (token) emailRef.current?.focus()
  }, [token])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!token || email.length === 0 || pending) return
    if (password.length < 8) {
      setError("passwordTooShort")
      return
    }
    setPending(true)
    setError(null)
    try {
      await client.acceptInvite({ token, email: email.trim(), password })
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
            <p className="mt-1 text-sm text-muted">{t("invites.acceptDescription")}</p>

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
              className="input field-input mt-1 w-full"
            />

            <label htmlFor="accept-password" className="mt-4 block text-sm font-medium">
              {t("invites.passwordLabel")}
            </label>
            <p id="accept-password-hint" className="mt-1 text-xs text-muted">
              {t("invites.passwordHint")}
            </p>
            <input
              id="accept-password"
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

            {error ? (
              <p
                id="accept-invite-error"
                role={error === "missing" ? "status" : "alert"}
                data-testid="accept-invite-error"
                className="mt-2 text-sm text-error"
              >
                {t(ERROR_KEY[error])}
              </p>
            ) : null}

            <button
              type="submit"
              data-testid="accept-invite-submit"
              disabled={!token || email.length === 0 || password.length === 0 || pending}
              aria-busy={pending}
              className="btn btn-primary mt-5 w-full pointer-coarse:min-h-11"
            >
              {pending ? t("invites.accepting") : t("invites.accept")}
            </button>

            <Link to="/login" className="btn btn-link mt-3 w-full" data-testid="accept-invite-back">
              {t("invites.backToLogin")}
            </Link>
          </form>
        </div>
      </div>
    </main>
  )
}
