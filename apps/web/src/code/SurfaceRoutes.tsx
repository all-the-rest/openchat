/**
 * Surface-gated route elements, split out of `App.tsx` to keep it under the
 * 400-line ratchet ceiling. `App` re-exports them, so tests and routes keep
 * importing from one place.
 */
import { lazy, useEffect, useState, type ReactNode } from "react"
import { Navigate } from "react-router-dom"
import { useT } from "../i18n/provider"
import { useSurface } from "./SurfaceProvider"

const AppsPage = lazy(() => import("../apps/AppsPage").then((m) => ({ default: m.AppsPage })))

function SurfacePending() {
  const t = useT()
  const [announced, setAnnounced] = useState(false)
  // The status container mounts empty first: a live region inserted together
  // with its text is not announced reliably.
  useEffect(() => setAnnounced(true), [])
  return (
    <div
      role="status"
      className="flex min-h-0 flex-1 items-center justify-center gap-2"
    >
      <span className="loading loading-spinner loading-md" aria-hidden="true" />
      {announced ? <span className="text-sm text-muted">{t("app.loading")}</span> : null}
    </div>
  )
}

/**
 * `/code` is unavailable unless `/api/info` reports a configured Code host;
 * a direct visit falls back to chat, exactly like the hidden switch. The page
 * itself is hosted by `CodeSurfaceHost` outside the route switch, so this
 * element only gates the route and renders nothing once the surface is ready;
 * that is what keeps the frame mounted across a Chat round trip.
 */
export function CodeRoute() {
  const { configured } = useSurface()

  if (configured === false) return <Navigate to="/" replace />
  if (configured !== true) return <SurfacePending />
  return null
}

/**
 * `/apps` is unavailable unless `/api/info` reports an app surface; a direct
 * visit falls back to chat, exactly like an unconfigured `/code`.
 */
export function AppsRoute() {
  const { appsAvailable } = useSurface()

  if (appsAvailable === false) return <Navigate to="/" replace />
  if (appsAvailable !== true) return <SurfacePending />
  return <AppsPage />
}

/**
 * `/library`, `/images`, the `/artifacts` alias and `/artifacts/:id` exist
 * only when `/api/info` reports the artifact surface. An unconfigured
 * deployment has no entry and no route: a direct visit falls back to chat,
 * exactly like `/apps`.
 */
export function ArtifactsRoute({ children }: { children: ReactNode }) {
  const { artifactsAvailable } = useSurface()

  if (artifactsAvailable === false) return <Navigate to="/" replace />
  if (artifactsAvailable !== true) return <SurfacePending />
  return <>{children}</>
}
