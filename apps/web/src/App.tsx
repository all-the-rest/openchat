import { Navigate, Route, Routes, useLocation } from "react-router-dom"
import { lazy } from "react"
import { ArtifactsAlias, ImagesPage, LibraryPage } from "./artifacts/LibraryRoutes"
import { LazyRoute } from "./components/LazyRoute"
import { runeDevRoutes } from "./rune/devRoutes"
import {
  AccountsSettings,
  SettingsIndex,
  SettingsLayout,
} from "./settings/SettingsRoutes"
import { AuthProvider, useAuth } from "./auth/provider"
import { CompletionProvider } from "./chat/completion"
import { AppShell } from "./components/AppShell"
import { EventStreamProvider } from "./api/events"
import { SessionsProvider } from "./chat/sessions"
import { SurfaceProvider } from "./surface/SurfaceProvider"
import { AppsRoute, ArtifactsRoute } from "./surface/SurfaceRoutes"
import { I18nProvider, useT } from "./i18n/provider"
import { LandingPage } from "./pages/LandingPage"
import { AcceptInvitePage } from "./pages/AcceptInvitePage"
import { HeaderSignInPage, LoginPage, LoginReturnRedirect } from "./pages/LoginPage"
import { NotFoundPage } from "./pages/NotFoundPage"
import { SharePage } from "./pages/SharePage"
import { MotionProvider } from "./theme/motion"
import { ThemeProvider } from "./theme/provider"

// The surface-gated route elements live in `surface/SurfaceRoutes` (line
// ceiling); re-exported here because tests and pages import them from `App`.
export { AppsRoute, ArtifactsRoute }

/**
 * Route-level split (issue #26). Login and the landing page stay in the entry
 * chunk: they are the first paint. Everything else — above all chat with its
 * markdown/Katex/highlight renderer — loads on navigation, so an anonymous
 * visit never downloads transcript code and the chat never blocks boot.
 */
const ChatPage = lazy(() => import("./pages/ChatPage").then((m) => ({ default: m.ChatPage })))
const CompanionPage = lazy(() => import("./companion/CompanionPage").then((m) => ({ default: m.CompanionPage })))
const SearchPage = lazy(() =>
  import("./search/SearchPage").then((m) => ({ default: m.SearchPage })),
)
const ArtifactViewer = lazy(() =>
  import("./artifacts/ArtifactViewer").then((m) => ({ default: m.ArtifactViewer })),
)
const ApprovalsPage = lazy(() =>
  import("./approvals/ApprovalsPage").then((m) => ({ default: m.ApprovalsPage })),
)
const MemoryPage = lazy(() => import("./pages/MemoryPage").then((m) => ({ default: m.MemoryPage })))
// The /settings flip (#165): the notifications sub-view is the first real
// route served by a Rune island inside the production layout.
const RuneNotificationsPage = lazy(() =>
  import("./pages/RuneNotificationsPage").then((m) => ({ default: m.RuneNotificationsPage })),
)
const RuneAppearancePage = lazy(() =>
  import("./pages/RuneAppearancePage").then((m) => ({ default: m.RuneAppearancePage })),
)
const RuneConnectorsPage = lazy(() =>
  import("./pages/RuneConnectorsPage").then((m) => ({ default: m.RuneConnectorsPage })),
)
const RuneModelsPage = lazy(() =>
  import("./pages/RuneModelsPage").then((m) => ({ default: m.RuneModelsPage })),
)
const RuneDataPage = lazy(() =>
  import("./pages/RuneDataPage").then((m) => ({ default: m.RuneDataPage })),
)
const RuneAgentsPage = lazy(() =>
  import("./pages/RuneAgentsPage").then((m) => ({ default: m.RuneAgentsPage })),
)
const RunePetsPage = lazy(() =>
  import("./pages/RunePetsPage").then((m) => ({ default: m.RunePetsPage })),
)
const TasksPage = lazy(() => import("./tasks/TasksPage").then((m) => ({ default: m.TasksPage })))
const WorktreesPage = lazy(() =>
  import("./worktrees/WorktreesPage").then((m) => ({ default: m.WorktreesPage })),
)
const SharedChatPage = lazy(() =>
  import("./pages/SharedChatPage").then((m) => ({ default: m.SharedChatPage })),
)

/**
 * The post-login return target (#78): pathname + search + hash, so a deep
 * link to `/settings/models` (or `/settings#custom-rules`) survives the
 * login round trip instead of collapsing to the bare pathname.
 */
export function protectedFrom(pathname: string, search: string, hash: string): string {
  return `${pathname}${search}${hash}`
}

function ProtectedShell() {
  const auth = useAuth()
  const location = useLocation()

  if (auth.status !== "authenticated") {
    // Header mode has no local login: show the gate re-entry view instead of a
    // password form. The provider also full-reloads `/` once so the edge gate
    // can re-authenticate; this view is the visible fallback while that runs.
    if (auth.authMode === "header") return <HeaderSignInPage />
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: protectedFrom(location.pathname, location.search, location.hash) }}
      />
    )
  }

  return (
    <SurfaceProvider>
      <CompletionProvider>
        <SessionsProvider>
          <EventStreamProvider>
            <AppShell />
          </EventStreamProvider>
        </SessionsProvider>
      </CompletionProvider>
    </SurfaceProvider>
  )
}

function BootScreen() {
  const t = useT()
  return (
    <main className="flex h-dvh items-center justify-center bg-app text-base-content">
      <span className="loading loading-spinner loading-md" aria-hidden="true" />
      <span className="ms-3 text-sm text-muted">{t("app.loading")}</span>
    </main>
  )
}

function BootError({ onRetry }: { onRetry(): Promise<void> }) {
  const t = useT()
  return (
    <main className="flex h-dvh items-center justify-center bg-app px-4 text-base-content">
      <div className="w-full max-w-sm rounded-card border border-subtle bg-surface p-6 text-center">
        <p role="alert" className="text-sm text-error">
          {t("auth.bootFailed")}
        </p>
        <button
          type="button"
          onClick={() => void onRetry()}
          className="btn btn-primary btn-sm mt-4 pointer-coarse:min-h-11"
        >
          {t("auth.retry")}
        </button>
      </div>
    </main>
  )
}

function AppRoutes() {
  const auth = useAuth()

  if (auth.status === "loading") return <BootScreen />
  if (auth.status === "error") return <BootError onRetry={auth.retry} />

  return (
    <Routes>
      <Route
        path="/login"
        element={
          // Same safe target the login submit navigates to (#78): whichever
          // of the two navigations commits first, the destination is the
          // originally requested route — never a race to `/`. The `from`
          // query form covers the server bounce (expired-session Google
          // callback), which cannot carry router state. `LoginReturnRedirect`
          // owns the one scoped exception (F1): an exact callback pathname
          // full-navigates to the BFF instead of router-navigating onto the
          // not-found catch-all (the SPA has no callback route).
          auth.status === "authenticated" ? <LoginReturnRedirect /> : <LoginPage />
        }
      />
      {/* Invitation-only onboarding: public, but no free signup path. */}
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      {/* Public chat share link (#58): outside the shell, no login ask. */}
      <Route
        path="/shared/:token"
        element={
          <LazyRoute>
            <SharedChatPage />
          </LazyRoute>
        }
      />
      <Route element={<ProtectedShell />}>
        <Route
          path="/"
          element={
            <LandingPage />
          }
        />
        {/* Web Share Target action (#86): composes the GET parameters
            into a landing draft and redirects (replace) to `/`. Inside
            ProtectedShell, so the unauthenticated round trip returns
            here with the query intact. */}
        <Route path="/share" element={<SharePage />} />
        <Route
          path="/search"
          element={
            <LazyRoute>
              <SearchPage />
            </LazyRoute>
          }
        />
        {/* Development-only Rune proof routes (#165); see rune/devRoutes. */}
        {import.meta.env.DEV && runeDevRoutes}
        <Route
          path="/c/:sessionId"
          element={
            <LazyRoute>
              <ChatPage />
            </LazyRoute>
          }
        />
        <Route
          path="/c/:sessionId/:messageId"
          element={
            <LazyRoute>
              <ChatPage />
            </LazyRoute>
          }
        />
        {/* Companion conversation (#69): opaque BFF id, reused ChatPage. */}
        <Route path="/agent/:companionId" element={<LazyRoute><CompanionPage /></LazyRoute>} />
        <Route
          path="/settings"
          element={
            <LazyRoute>
              <SettingsLayout />
            </LazyRoute>
          }
        >
          <Route index element={<LazyRoute><SettingsIndex /></LazyRoute>} />
          <Route
            path="models"
            element={
              <LazyRoute>
                <RuneModelsPage />
              </LazyRoute>
            }
          />
          <Route
            path="agents"
            element={
              <LazyRoute>
                <RuneAgentsPage />
              </LazyRoute>
            }
          />
          <Route
            path="appearance"
            element={
              <LazyRoute>
                <RuneAppearancePage />
              </LazyRoute>
            }
          />
          <Route
            path="data"
            element={
              <LazyRoute>
                <RuneDataPage />
              </LazyRoute>
            }
          />
          <Route
            path="connectors"
            element={
              <LazyRoute>
                <RuneConnectorsPage />
              </LazyRoute>
            }
          />
          <Route
            path="pets"
            element={
              <LazyRoute>
                <RunePetsPage />
              </LazyRoute>
            }
          />
          <Route
            path="notifications"
            element={
              <LazyRoute>
                <RuneNotificationsPage />
              </LazyRoute>
            }
          />
          <Route path="accounts" element={<LazyRoute><AccountsSettings /></LazyRoute>} />
          <Route path="*" element={<Navigate to="/settings" replace />} />
        </Route>
        <Route
          path="/approvals"
          element={
            <LazyRoute>
              <ApprovalsPage />
            </LazyRoute>
          }
        />
        <Route
          path="/memory"
          element={
            <LazyRoute>
              <MemoryPage />
            </LazyRoute>
          }
        />
        <Route
          path="/tasks"
          element={
            <LazyRoute>
              <TasksPage />
            </LazyRoute>
          }
        />
        <Route
          path="/worktrees"
          element={
            <LazyRoute>
              <WorktreesPage />
            </LazyRoute>
          }
        />
        <Route
          path="/apps"
          element={
            <LazyRoute>
              <AppsRoute />
            </LazyRoute>
          }
        />
        <Route
          path="/library"
          element={
            <ArtifactsRoute>
              <LazyRoute>
                <LibraryPage />
              </LazyRoute>
            </ArtifactsRoute>
          }
        />
        <Route
          path="/images"
          element={
            <ArtifactsRoute>
              <LazyRoute>
                <ImagesPage />
              </LazyRoute>
            </ArtifactsRoute>
          }
        />
        {/* Pre-#83 vocabulary: existing `/artifacts` bookmarks and links
            redirect (replace, query preserved) to the canonical `/library`
            instead of breaking. The viewer route below keeps its
            `/artifacts/:id` address, so document links never change. */}
        <Route
          path="/artifacts"
          element={
            <ArtifactsRoute>
              <ArtifactsAlias />
            </ArtifactsRoute>
          }
        />
        <Route
          path="/artifacts/:id"
          element={
            <ArtifactsRoute>
              <LazyRoute>
                <ArtifactViewer />
              </LazyRoute>
            </ArtifactsRoute>
          }
        />
        {/* Unknown in-shell paths render the not-found view at their own URL
            (MV-06, #82) instead of silently redirecting to `/`. An
            unauthenticated visit never reaches it: ProtectedShell above
            diverts to /login with the requested path in `from`, so after
            login the owner lands here. The nested `/settings/*` catch-all
            is more specific and keeps redirecting to the settings
            overview. */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <MotionProvider>
        <I18nProvider>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>
  )
}
