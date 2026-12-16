import { lazy } from "react"
import { Navigate, useLocation } from "react-router-dom"

/**
 * Lazy library components (#83): `/library` and `/images` arrive as their own
 * dynamic chunks, so no gallery code rides the entry chunk. The `<Route>`
 * table itself stays in `App.tsx` (React Router only recognizes literal
 * `Route` elements as route config); this module keeps `App.tsx` inside the
 * file-length gate, following the settings precedent (`SettingsRoutes`).
 */
export const LibraryPage = lazy(() =>
  import("./LibraryPage").then((m) => ({ default: m.LibraryPage })),
)
export const ImagesPage = lazy(() =>
  import("./ImagesPage").then((m) => ({ default: m.ImagesPage })),
)

/**
 * The pre-#83 `/artifacts` alias: redirect (replace) to `/library`,
 * preserving the query string and dropping the hash — the settings
 * precedent (`SettingsLayout` carries `location.search` across its
 * redirects; its hash is replaced there, dropped here).
 */
export function ArtifactsAlias() {
  const { search } = useLocation()
  return <Navigate to={`/library${search}`} replace />
}
