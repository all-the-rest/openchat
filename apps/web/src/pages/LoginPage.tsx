import { useEffect, useRef, useState, type FormEvent } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { ApiError } from "../api/client"
import { useAuth } from "../auth/provider"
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

export function LoginPage() {
  const t = useT()
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [user, setUser] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<"invalid" | "failed" | null>(null)
  const [pending, setPending] = useState(false)
  const userRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  // First empty field on mount, read from the DOM so a browser-autofilled
  // username skips the first control. Mount only; later keystrokes must not
  // move the caret.
  useEffect(() => {
    const filled = (userRef.current?.value ?? "").length > 0
    const target = filled ? passwordRef.current : userRef.current
    target?.focus()
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (user.length === 0 || password.length === 0 || pending) return

    setPending(true)
    setError(null)
    try {
      await auth.signIn(user, password)
      navigate(safeLoginReturnPath(location.state, location.search) ?? "/", { replace: true })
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
            className="w-full rounded-card border border-subtle bg-surface p-6 shadow-md"
          >
            <h1 className="text-xl font-semibold">{t("auth.loginTitle")}</h1>
            <p className="mt-1 text-sm text-muted">{t("auth.loginDescription")}</p>

            <label htmlFor="login-user" className="mt-5 block text-sm font-medium">
              {t("auth.userLabel")}
            </label>
            <input
              id="login-user"
              data-testid="login-user"
              ref={userRef}
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={user}
              onChange={(event) => setUser(event.target.value)}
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

            <button
              type="submit"
              data-testid="login-submit"
              disabled={user.length === 0 || password.length === 0 || pending}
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
