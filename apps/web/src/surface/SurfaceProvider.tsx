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
import { api } from "../api/client"

export interface SurfaceValue {
  /**
   * `apps.available` from `/api/info`; `null` until it answered. False hides
   * the `/apps` entry and redirects the route home.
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
 * Reads the host state plus `apps.available`, `artifacts.available` and the
 * artifact origin from the single `/api/info` response. A failed info call
 * means "host unreachable": the apps and artifacts entries stay hidden and
 * their routes redirect home. It also counts as an unreachable host, because
 * the banner's retry is the only useful action left.
 */
export function SurfaceProvider({ children }: { children: ReactNode }) {
  const [appsAvailable, setAppsAvailable] = useState<boolean | null>(null)
  const [artifactsAvailable, setArtifactsAvailable] = useState<boolean | null>(null)
  const [artifactOrigin, setArtifactOrigin] = useState<string | null>(null)
  const [modelsAvailable, setModelsAvailable] = useState<boolean | null>(null)
  const [hostReachable, setHostReachable] = useState<boolean | null>(null)
  // StrictMode runs the mount effect twice and retries can overlap; only the
  // newest answer may update the state.
  const request = useRef(0)

  const refresh = useCallback(async () => {
    const current = (request.current += 1)
    try {
      const info = await api.info()
      if (current !== request.current) return
      setAppsAvailable(info?.apps?.available === true)
      setArtifactsAvailable(info?.artifacts?.available === true)
      setArtifactOrigin(normalizeArtifactOrigin(info?.artifacts?.origin))
      setModelsAvailable(Array.isArray(info?.models) && info.models.length > 0)
      setHostReachable(info?.host?.reachable !== false)
    } catch {
      if (current !== request.current) return
      setAppsAvailable(false)
      setArtifactsAvailable(false)
      setArtifactOrigin(null)
      setModelsAvailable(false)
      setHostReachable(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const value = useMemo<SurfaceValue>(
    () => ({
      appsAvailable,
      artifactsAvailable,
      artifactOrigin,
      modelsAvailable,
      hostReachable,
      refresh,
    }),
    [appsAvailable, artifactsAvailable, artifactOrigin, modelsAvailable, hostReachable, refresh],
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
