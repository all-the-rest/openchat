import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { AccountRole, AuthMode } from "@openchat/contracts"
import { api, ApiError } from "../api/client"
import {
  clearGateReloadMarker,
  reloadForGate,
  setAuthMode as setModuleAuthMode,
} from "./header-mode"
import { clearLastUser, readLastUser, writeLastUser } from "./last-user"
import { getOfflineSnapshot } from "../pwa/offline"
import { clearPushSubscription } from "../push/client"
import { broadcastSignOut, onRemoteSignOut } from "./session-events"
import { migrateLegacyStorage, setStorageScope } from "../storage/scope"

export { reloadForGate } from "./header-mode"

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error"

/**
 * The BFF uses one stable code for every header-mode denial. The SPA reads it
 * as "the gate must run again", never as "show the password form".
 */
export const HEADER_AUTH_RELOAD_CODES = new Set(["no_account_for_identity", "identity_required"])

export interface AuthValue {
  status: AuthStatus
  user: string | null
  /** Authentik name for display only (header mode); never an identity key. */
  displayName: string | null
  /** The account's role; null while signed out or in Basic mode. */
  role: AccountRole | null
  /** `header` means the IdP gate owns login; null until `/api/auth/me` answers. */
  authMode: AuthMode | null
  signIn(user: string, password: string): Promise<void>
  signOut(): Promise<void>
  retry(): Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading")
  const [user, setUser] = useState<string | null>(null)
  const [displayName, setDisplayName] = useState<string | null>(null)
  const [role, setRole] = useState<AccountRole | null>(null)
  const [authMode, setAuthMode] = useState<AuthMode | null>(null)
  const authModeRef = useRef<AuthMode | null>(null)
  // Bumped by every state-changing auth action; a slower, older request must
  // not apply its answer over a newer one (e.g. the mount-time /me 401 landing
  // after a successful sign-in would bounce the user back to /login).
  const generation = useRef(0)

  const rememberMode = useCallback((mode: AuthMode | null) => {
    authModeRef.current = mode
    setModuleAuthMode(mode)
    setAuthMode(mode)
  }, [])

  const bootstrap = useCallback(async () => {
    const run = ++generation.current
    // The public share page needs no session, and `/me` runs behind the gate:
    // an anonymous visitor's call would get the gate's redirect/HTML and land
    // on BootError. Render the share route signed out instead; every other
    // path keeps the normal boot.
    if (window.location.pathname.startsWith("/shared/")) {
      // Not a sign-out: leave the stored session and last-user alone.
      setStatus("unauthenticated")
      return
    }
    setStatus("loading")
    try {
      const me = await api.me()
      if (generation.current !== run) return
      clearGateReloadMarker()
      rememberMode(me.authMode ?? null)
      writeLastUser(me.user)
      setStorageScope(me.user)
      if (me.role === "super-admin") migrateLegacyStorage()
      setUser(me.user)
      setDisplayName(me.displayName ?? null)
      setRole(me.role ?? null)
      setStatus("authenticated")
    } catch (error) {
      if (generation.current !== run) return
      if (
        error instanceof ApiError &&
        error.isUnauthorized &&
        error.code !== undefined &&
        HEADER_AUTH_RELOAD_CODES.has(error.code)
      ) {
        // Header mode has no local login: send the document through the gate so
        // Authentik can re-authenticate. The marker keeps a dead gate from
        // causing an endless reload loop.
        rememberMode("header")
        clearLastUser()
        setStorageScope(null)
        setUser(null)
        setDisplayName(null)
        setRole(null)
        setStatus("unauthenticated")
        // Public routes have their own flow: an invite link carries its token
        // in the fragment and a share link its own bearer, so reloading `/`
        // here would throw the token away.
        if (
          window.location.pathname !== "/accept-invite" &&
          !window.location.pathname.startsWith("/shared/")
        ) {
          reloadForGate()
        }
        return
      }
      if (error instanceof ApiError && error.isUnauthorized) {
        clearLastUser()
        setStorageScope(null)
        setUser(null)
        setDisplayName(null)
        setRole(null)
        setStatus("unauthenticated")
        return
      }
      if (authModeRef.current === "header") {
        // The gate owns login, but a dead gate must not leave the app on
        // "loading": when the one automatic reload already ran, show the
        // retryable error state instead.
        if (!reloadForGate()) setStatus("error")
        return
      }
      // Offline with a remembered name: render the read-only shell so the
      // offline banner and disabled composer explain the state. The cookie
      // still gates every API call when the connection returns.
      const remembered = getOfflineSnapshot() ? readLastUser() : null
      if (remembered) {
        setUser(remembered)
        setStatus("authenticated")
        return
      }
      setStatus("error")
    }
  }, [rememberMode])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const signIn = useCallback(async (user: string, password: string) => {
    const result = await api.login(user, password)
    generation.current += 1
    rememberMode(result.authMode ?? null)
    writeLastUser(result.user)
    setStorageScope(result.user)
    if (result.role === "super-admin") migrateLegacyStorage()
    setUser(result.user)
    setDisplayName(result.displayName ?? null)
    setRole(result.role ?? null)
    setStatus("authenticated")
  }, [rememberMode])

  const clearLocalSession = useCallback(() => {
    generation.current += 1
    clearLastUser()
    setStorageScope(null)
    setUser(null)
    setDisplayName(null)
    setRole(null)
    setStatus("unauthenticated")
  }, [])

  // Another tab signed out: the shared cookie is gone, so drop this tab's
  // authenticated shell too (unmounting it closes its SSE stream) (#190).
  useEffect(() => {
    return onRemoteSignOut(() => {
      rememberMode(authModeRef.current === "header" ? "header" : null)
      clearLocalSession()
    })
  }, [clearLocalSession, rememberMode])

  const signOut = useCallback(async () => {
    const mode = authModeRef.current
    let endSessionUrl: string | undefined
    // Before the cookie is cleared: the server delete is authenticated.
    await clearPushSubscription()
    try {
      const result = await api.logout()
      if (result && typeof result === "object" && "url" in result) {
        endSessionUrl = (result as { url?: string }).url
      }
    } catch {
      // The client state is cleared regardless; the cookie may already be gone
      // and the next request re-checks it.
    } finally {
      clearLocalSession()
      // Header mode has no local password form to fall back to: keep the mode
      // so the UI shows the gate notice ("Sign in again"), not a login form
      // that can never succeed.
      rememberMode(mode === "header" ? "header" : null)
      broadcastSignOut()
    }
    // Header mode has no local cookie: ending the IdP session is the sign-out.
    // `mode` is captured before the state reset above.
    if (mode === "header" && endSessionUrl) window.location.assign(endSessionUrl)
  }, [clearLocalSession, rememberMode])

  const value = useMemo<AuthValue>(
    () => ({ status, user, displayName, role, authMode, signIn, signOut, retry: bootstrap }),
    [status, user, displayName, role, authMode, signIn, signOut, bootstrap],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error("useAuth must be used inside AuthProvider")
  return value
}

/** For optional consumers (the settings nav) that also render outside a provider. */
export function useAuthOrNull(): AuthValue | null {
  return useContext(AuthContext)
}
