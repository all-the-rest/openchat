import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { Navigate, useLocation, useNavigate } from "react-router-dom"
import type { ServerInfo } from "@openchat/contracts"
import { api } from "../api/client"
import {
  readSurface,
  surfaceForPath,
  surfacePath,
  writeSurface,
  type Surface,
} from "./surface"

export interface SurfaceValue {
  /** `null` until `/api/info` answered; false hides the switch entirely. */
  configured: boolean | null
  /**
   * `apps.available` from the same `/api/info` response; `null` until it
   * answered. False hides the `/apps` entry and redirects the route home.
   */
  appsAvailable: boolean | null
  /**
   * `artifacts.available` from `/api/info`; `null` until it answered. False
   * hides the `/library` entry and redirects the library routes home.
   */
  artifactsAvailable: boolean | null
  /**
   * `artifacts.origin` from the same `/api/info` response (#104): the
   * configured artifact-host origin every signed URL is minted on. `null`
   * until it answered, when the surface is unavailable, or when an older
   * BFF does not carry the field. Artifact seats pass this pin to the
   * trust predicate, so `null` fails closed there — including outside any
   * provider, where `useArtifactOriginPin` also returns `null`.
   */
  artifactOrigin: string | null
  /**
   * `host.models.length > 0` from the same `/api/info` response; `null` until
   * it answered. False with an empty catalogue is the first-run state.
   */
  modelsAvailable: boolean | null
  /**
   * `host.reachable` from `/api/info`; `null` until it answered. False means
   * the app is up but the OpenCode host behind it did not answer.
   */
  hostReachable: boolean | null
  /**
   * `server.mode` (`fake` | `live` | `hans`) from the same `/api/info`
   * response; `null` until it answered. Capability honesty reads it: the live
   * host has no pin flag, so the pin item is omitted there.
   */
  serverMode: ServerInfo["mode"] | null
  /** The surface the current route belongs to. */
  surface: Surface
  /** The persisted choice, used only to restore `/` on a fresh load. */
  stored: Surface
  /** Persists a choice without navigating (sidebar links use this). */
  setSurface(surface: Surface): void
  /** Persists a choice and navigates to its surface. */
  choose(surface: Surface): void
  toggle(): void
  /** Re-reads `/api/info`; the host banner's retry action. */
  refresh(): Promise<void>
}

const SurfaceContext = createContext<SurfaceValue | null>(null)

/**
 * Normalizes the `/api/info` artifact origin to a parsed `URL.origin`, or
 * `null` for anything absent, empty, non-http(s) or unparseable. The server
 * derives the same value from `ARTIFACT_HOST_URL`; re-parsing here keeps a
 * malformed value from ever becoming a half-trusted pin.
 */
function normalizeArtifactOrigin(origin: string | null | undefined): string | null {
  if (typeof origin !== "string" || origin.length === 0) return null
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    return parsed.origin
  } catch {
    return null
  }
}

/**
 * Reads the host state plus `code.configured`, `apps.available` and
 * `artifacts.available` from the single `/api/info` response and owns the
 * Chat | Code shortcut. A failed info call means "host unreachable": the switch
 * keeps whatever it last reported (a configured Code frame must survive the
 * failure), while the apps and artifacts entries stay hidden and their routes
 * redirect home. It also counts as an unreachable host, because the banner's
 * retry is the only useful action left.
 */
export function SurfaceProvider({ children }: { children: ReactNode }) {
  const location = useLocation()
  const navigate = useNavigate()
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [appsAvailable, setAppsAvailable] = useState<boolean | null>(null)
  const [artifactsAvailable, setArtifactsAvailable] = useState<boolean | null>(null)
  const [artifactOrigin, setArtifactOrigin] = useState<string | null>(null)
  const [modelsAvailable, setModelsAvailable] = useState<boolean | null>(null)
  const [hostReachable, setHostReachable] = useState<boolean | null>(null)
  const [serverMode, setServerMode] = useState<ServerInfo["mode"] | null>(null)
  const [stored, setStored] = useState<Surface>(() => readSurface())
  // StrictMode runs the mount effect twice and retries can overlap; only the
  // newest answer may update the state.
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const current = (request.current += 1)
    try {
      const info = await api.info()
      if (current !== request.current) return
      setConfigured(info?.code?.configured === true)
      setAppsAvailable(info?.apps?.available === true)
      setArtifactsAvailable(info?.artifacts?.available === true)
      setArtifactOrigin(normalizeArtifactOrigin(info?.artifacts?.origin))
      setModelsAvailable(Array.isArray(info?.models) && info.models.length > 0)
      setHostReachable(info?.host?.reachable !== false)
      setServerMode(info?.server?.mode ?? null)
    } catch {
      if (current !== request.current) return
      // A failed read proves nothing about the deployment, so it must not hide
      // a Code host that was already reported configured: unmounting the host
      // would destroy the frame and any unsent prompt inside it. Only a
      // successful answer that says `configured: false` may switch it off.
      // The other flags have no mounted surface to protect and keep the
      // existing "unreachable host" reading.
      setConfigured((known) => known === true)
      setAppsAvailable(false)
      setArtifactsAvailable(false)
      setArtifactOrigin(null)
      setModelsAvailable(false)
      setHostReachable(false)
      setServerMode(null)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const surface = surfaceForPath(location.pathname)
  const previousPath = useRef(location.pathname)

  // Navigating to a chat route (a session link, search, the switch) makes
  // "chat" the remembered choice, so the next `/` does not bounce to Code.
  // The initial path is skipped: `/` restores the stored surface via
  // `SurfaceHome` instead of overwriting it.
  useEffect(() => {
    if (previousPath.current === location.pathname) return
    previousPath.current = location.pathname
    writeSurface(surface)
    setStored(surface)
  }, [location.pathname, surface])

  const setSurface = useCallback((next: Surface) => {
    writeSurface(next)
    setStored(next)
  }, [])

  const choose = useCallback(
    (next: Surface) => {
      setSurface(next)
      navigate(surfacePath(next))
    },
    [navigate, setSurface],
  )

  const toggle = useCallback(() => {
    choose(surface === "code" ? "chat" : "code")
  }, [choose, surface])

  // Cmd/Ctrl+Shift+M toggles the mode ("M" for mode). Cmd+M minimizes the
  // window and the Shift chord is free; Shift+O belongs to new chat (spec 09).
  // Layout effect, not passive: the listener must be armed in the same commit
  // that reveals the switch, or a chord pressed between commit and effect flush
  // is lost under a loaded runner (the same race the palette's E2E hit).
  useLayoutEffect(() => {
    if (configured !== true) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey) return
      if (event.key.toLowerCase() !== "m") return
      event.preventDefault()
      toggle()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [configured, toggle])

  const value = useMemo<SurfaceValue>(
    () => ({
      configured,
      appsAvailable,
      artifactsAvailable,
      artifactOrigin,
      modelsAvailable,
      hostReachable,
      serverMode,
      surface,
      stored,
      setSurface,
      choose,
      toggle,
      refresh,
    }),
    [
      configured,
      appsAvailable,
      artifactsAvailable,
      artifactOrigin,
      modelsAvailable,
      hostReachable,
      serverMode,
      surface,
      stored,
      setSurface,
      choose,
      toggle,
      refresh,
    ],
  )

  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>
}

export function useSurface(): SurfaceValue {
  const value = useContext(SurfaceContext)
  if (!value) throw new Error("useSurface must be used inside SurfaceProvider")
  return value
}

/**
 * Null outside a `SurfaceProvider`. Leaf controls such as the composer can be
 * rendered on their own (tests, embeds); they then simply have no host state.
 */
export function useSurfaceOrNull(): SurfaceValue | null {
  return useContext(SurfaceContext)
}

/**
 * The artifact-origin pin for trust checks (#104): the configured origin
 * string, or `null` (fail closed) whenever no origin is known — info
 * pending/failed, an older BFF without the field, or no provider at all.
 * There is no fail-open omission path (F17 security round).
 */
export function useArtifactOriginPin(): string | null {
  const surface = useSurfaceOrNull()
  return surface ? surface.artifactOrigin : null
}

/**
 * The pin plus whether it has *settled* (N1): `settled` is false only
 * while a provider's `/api/info` read is still in flight
 * (`artifactsAvailable` starts `null` and becomes boolean on answer —
 * success or failure both settle it). A pending pin is `null` but must
 * not be read as settled-untrusted: seats that degrade on `null` (the
 * viewer) show their loading state instead of the degrade card, so a
 * correct-origin artifact never flashes the card before flipping to its
 * frame. Provider-less seats are settled with a `null` pin (terminal
 * fail-closed) — the same derivation `/images` uses for its empty
 * variant. `useArtifactOriginPin` above is unchanged for seats that
 * only need the pin value.
 */
export function useArtifactOriginPinState(): { pin: string | null; settled: boolean } {
  const surface = useSurfaceOrNull()
  if (!surface) return { pin: null, settled: true }
  return { pin: surface.artifactOrigin, settled: surface.artifactsAvailable !== null }
}

/**
 * `/` restores the last surface on a fresh app boot: after a reload of the app
 * root, a persisted `code` choice reopens Code. Client-side arrivals at `/`
 * (Back, a link) carry their own history key and stay in chat; every
 * navigation that means "chat" persists `chat` first anyway.
 */
export function SurfaceHome({ children }: { children: ReactNode }) {
  const location = useLocation()
  const { configured, stored } = useSurface()
  const boot = location.key === "default"
  if (boot && configured === true && stored === "code") {
    return <Navigate to="/code" replace />
  }
  return <>{children}</>
}
