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
import type { AccountRole } from "@openchat/contracts"
import { api, ApiError } from "../api/client"
import { clearLastUser, readLastUser, writeLastUser } from "./last-user"
import { getOfflineSnapshot } from "../pwa/offline"
import { migrateLegacyStorage, setStorageScope } from "../storage/scope"

export type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error"

export interface AuthValue {
  status: AuthStatus
  user: string | null
  /** The account's role; null while signed out or in Basic mode. */
  role: AccountRole | null
  signIn(user: string, password: string): Promise<void>
  signOut(): Promise<void>
  retry(): Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading")
  const [user, setUser] = useState<string | null>(null)
  const [role, setRole] = useState<AccountRole | null>(null)
  // Bumped by every state-changing auth action; a slower, older request must
  // not apply its answer over a newer one (e.g. the mount-time /me 401 landing
  // after a successful sign-in would bounce the user back to /login).
  const generation = useRef(0)

  const bootstrap = useCallback(async () => {
    const run = ++generation.current
    setStatus("loading")
    try {
      const me = await api.me()
      if (generation.current !== run) return
      writeLastUser(me.user)
      setStorageScope(me.user)
      if (me.role === "super-admin") migrateLegacyStorage()
      setUser(me.user)
      setRole(me.role ?? null)
      setStatus("authenticated")
    } catch (error) {
      if (generation.current !== run) return
      if (error instanceof ApiError && error.isUnauthorized) {
        clearLastUser()
        setStorageScope(null)
        setUser(null)
        setRole(null)
        setStatus("unauthenticated")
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
  }, [])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const signIn = useCallback(async (user: string, password: string) => {
    const result = await api.login(user, password)
    generation.current += 1
    writeLastUser(result.user)
    setStorageScope(result.user)
    if (result.role === "super-admin") migrateLegacyStorage()
    setUser(result.user)
    setRole(result.role ?? null)
    setStatus("authenticated")
  }, [])

  const signOut = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // The client state is cleared regardless; the cookie may already be gone.
    } finally {
      generation.current += 1
      clearLastUser()
      setStorageScope(null)
      setUser(null)
      setRole(null)
      setStatus("unauthenticated")
    }
  }, [])

  const value = useMemo<AuthValue>(
    () => ({ status, user, role, signIn, signOut, retry: bootstrap }),
    [status, user, role, signIn, signOut, bootstrap],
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
