import { useEffect, useRef, useState, type FormEvent } from "react"
import { Navigate, useLocation, useNavigate } from "react-router-dom"
import { ApiError } from "../api/client"
import { reloadForGate, useAuth } from "../auth/provider"
import { LocaleSelect, ThemeToggle } from "../components/controls"
import { useT } from "../i18n/provider"

/**
 * Returns the requested same-origin path from a redirect state, or `null`.
 * Only absolute single-slash paths are accepted: `//evil.example`, a path with
 * a backslash (some URL parsers read `/\evil.example` as `//evil.example`),
 * any space/control character (WHATWG URL parsing strips tabs/newlines, so
 * `/\t/evil.example` would otherwise collapse cross-origin — defense in
 * depth, Step-4 security review) and any non-string are treated as hostile
 * and fall back to the landing page.
 */
function isSafeSameOriginPath(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return false
  if (/[\u0000-\u0020\\]/.test(value)) return false
  return true
}

export function safeRedirectPath(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null
  const from = (state as { from?: unknown }).from
  return isSafeSameOriginPath(from) ? from : null
}

/**
 * Post-login return target: the router-state `from` first, then the
 * `from` query parameter. The query form is the server-side bounce used
 * when an unauthenticated top-level navigation (the Google OAuth
 * callback after a session expiry) is redirected to `/login?from=…` —
 * an HTTP redirect cannot carry router state. The query value gets
 * exactly the same same-origin validation as the state.
 */
export function safeLoginReturnPath(state: unknown, search: string): string | null {
  const fromState = safeRedirectPath(state)
  if (fromState !== null) return fromState
  const fromQuery = new URLSearchParams(search).get("from")
  return isSafeSameOriginPath(fromQuery) ? fromQuery : null
}

/**
 * The one return target that must NOT go through the SPA router: the
 * Google OAuth callback is a BFF endpoint, not an SPA route, so a
 * client-side navigate to it would land on the catch-all not-found view
 * at the callback URL and the code+state would never reach the server
 * (F1 re-review: the post-login re-hit never fired). When — and only
 * when — an already-validated return target's pathname is exactly this
 * path, the return is a full document navigation (`location.assign`),
 * which reaches the BFF handler that exchanges the pair and
 * fixed-redirects to `/apps`. Every other validated target keeps the
 * router navigate, so a crafted `from` gains no full-navigation surface
 * beyond this endpoint.
 */
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback"

/** Exact pathname check on a validated target: segment before `?`/`#`. */
export function isGoogleCallbackReturnTarget(target: string): boolean {
  const queryStart = target.search(/[?#]/)
  const pathname = queryStart === -1 ? target : target.slice(0, queryStart)
  return pathname === GOOGLE_CALLBACK_PATH
}

/**
 * Full-navigation targets already started in this page realm. The login
 * submit and the `LoginReturnRedirect` effect can both fire for one
 * sign-in (the auth status flips during submit), and a duplicate
 * `assign` races the exchange — the second handler hit answers
 * `invalid` after the first consumed the pair. The realm dies on the
 * full navigation itself, so this set only ever dedupes that one
 * handshake (it also makes the effect StrictMode-safe).
 */
const startedCallbackNavigations = new Set<string>()

/**
 * Hands a validated Google-callback return target to a full document
 * navigation. Returns `false` for every other target (and for `null`),
 * leaving the caller to router-navigate as before.
 */
export function assignGoogleCallbackReturn(target: string | null): boolean {
  if (target === null || !isGoogleCallbackReturnTarget(target)) return false
  if (!startedCallbackNavigations.has(target)) {
    startedCallbackNavigations.add(target)
    window.location.assign(target)
  }
  return true
}

/**
 * The already-authenticated `/login` return (`App.tsx`): the same
 * validated target the login submit consumes, with the same scoped
 * full-navigation exception for the Google callback. Rendered instead
 * of a router `<Navigate>` only in that one case; the brief `null`
 * render is the full navigation leaving the page.
 */
export function LoginReturnRedirect() {
  const location = useLocation()
  const target = safeLoginReturnPath(location.state, location.search)
  useEffect(() => {
    assignGoogleCallbackReturn(target)
  }, [target])
  if (target !== null && isGoogleCallbackReturnTarget(target)) return null
  return <Navigate to={target ?? "/"} replace />
}

/**
 * Header mode has no password screen. Reaching /login means the SPA lost its
 * identity; a document reload of the current URL re-runs the edge gate instead. Exported
 * so the shell's "sign in again" affordance can reuse the same view.
 */
export function HeaderSignInPage() {
  const t = useT()
  return (
    <main className="flex min-h-dvh flex-col bg-app text-base-content">
      <div className="flex justify-end gap-2 p-4">
        <LocaleSelect />
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-20">
        <div className="w-full max-w-sm rounded-card border border-subtle bg-surface p-6 text-center shadow-md">
          <p className="mb-6 text-2xl font-semibold">{t("app.name")}</p>
          <h1 className="text-xl font-semibold">{t("auth.headerTitle")}</h1>
          <p className="mt-1 text-sm text-muted">{t("auth.headerDescription")}</p>
          <button
            type="button"
            data-testid="login-header-sign-in"
            onClick={() => reloadForGate("manual")}
            className="btn btn-primary mt-5 w-full pointer-coarse:min-h-11"
          >
            {t("auth.headerSignIn")}
          </button>
        </div>
      </div>
    </main>
  )
}

export function LoginPage() {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<"invalid" | "failed" | null>(null)
  const [pending, setPending] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  // First empty field on mount, read from the DOM so a browser-autofilled
  // email skips the first control. Mount only; later keystrokes must not
  // move the caret.
  useEffect(() => {
    const filled = (emailRef.current?.value ?? "").length > 0
    const target = filled ? passwordRef.current : emailRef.current
    target?.focus()
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (email.length === 0 || password.length === 0 || pending) return

    setPending(true)
    setError(null)
    try {
      await auth.signIn(email.trim(), password)
      const target = safeLoginReturnPath(location.state, location.search)
      // F1: an exact Google-callback target full-navigates to the BFF
      // handler (no SPA route exists for it); all other targets keep
      // the router navigate below.
      if (!assignGoogleCallbackReturn(target)) {
        navigate(target ?? "/", { replace: true })
      }
    } catch (failure) {
      const unauthorized =
        failure instanceof ApiError &&
        (failure.status === 401 ||
          failure.code === "invalid_credentials" ||
          failure.code === "invalid_password")
      setError(unauthorized ? "invalid" : "failed")
    } finally {
      setPending(false)
    }
  }

  // Header mode never shows a password form: the IdP gate owns login.
  if (auth.authMode === "header") return <HeaderSignInPage />

  return (
    <main className="flex min-h-dvh flex-col bg-app text-base-content">
      <div className="flex justify-end gap-2 p-4">
        <LocaleSelect />
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center px-4 pb-20">
        <div className="w-full max-w-sm">
          <p data-testid="login-wordmark" className="mb-6 text-center text-2xl font-semibold">
            {t("app.name")}
          </p>
          <form
            onSubmit={(event) => void submit(event)}
            noValidate
            className="w-full rounded-card border border-subtle bg-surface p-6 shadow-md"
          >
            <h1 className="text-xl font-semibold">{t("auth.loginTitle")}</h1>
            <p className="mt-1 text-sm text-muted">{t("auth.loginDescription")}</p>

            <label htmlFor="login-email" className="mt-5 block text-sm font-medium">
              {t("auth.emailLabel")}
            </label>
            <input
              id="login-email"
              data-testid="login-email"
              ref={emailRef}
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
              className="input field-input mt-1 w-full"
            />

            <label htmlFor="login-password" className="mt-4 block text-sm font-medium">
              {t("auth.passwordLabel")}
            </label>
            <input
              id="login-password"
              data-testid="login-password"
              ref={passwordRef}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("auth.passwordPlaceholder")}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
              className="input field-input mt-1 w-full"
            />

            {error ? (
              <p id="login-error" role="alert" className="mt-2 text-sm text-error">
                {t(error === "invalid" ? "auth.invalidCredentials" : "auth.loginFailed")}
              </p>
            ) : null}

            {/* `pending` is aria-only: a disabled submit drops keyboard focus
                to <body> when sign-in fails. The submit guard re-checks it. */}
            <button
              type="submit"
              data-testid="login-submit"
              disabled={email.length === 0 || password.length === 0}
              aria-disabled={pending || undefined}
              aria-busy={pending}
              className="btn btn-primary mt-5 w-full pointer-coarse:min-h-11"
            >
              {pending ? t("auth.signingIn") : t("auth.signIn")}
            </button>
          </form>
        </div>
      </div>
    </main>
  )
}
