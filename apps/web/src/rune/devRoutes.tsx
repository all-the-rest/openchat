import { lazy, type ReactElement } from "react"
import { Route } from "react-router-dom"
import { LazyRoute } from "../components/LazyRoute"

/**
 * Development-only `/rune` proof routes (#165). The wasm bundle is a local
 * build artifact until the deploy pipeline builds it, so these routes only
 * exist under `import.meta.env.DEV`; each page is a Rune island hosted by the
 * React shell. Removed once real surfaces are flipped.
 */
const RunePreviewPage = lazy(() =>
  import("../pages/RunePreviewPage").then((m) => ({ default: m.RunePreviewPage })),
)
const RuneSettingsPage = lazy(() =>
  import("../pages/RuneSettingsPage").then((m) => ({ default: m.RuneSettingsPage })),
)
const RuneAppearancePage = lazy(() =>
  import("../pages/RuneAppearancePage").then((m) => ({ default: m.RuneAppearancePage })),
)
const RuneConnectorsPage = lazy(() =>
  import("../pages/RuneConnectorsPage").then((m) => ({ default: m.RuneConnectorsPage })),
)
const RuneNotificationsPage = lazy(() =>
  import("../pages/RuneNotificationsPage").then((m) => ({ default: m.RuneNotificationsPage })),
)
const RuneModelsPage = lazy(() =>
  import("../pages/RuneModelsPage").then((m) => ({ default: m.RuneModelsPage })),
)
const RuneDataPage = lazy(() =>
  import("../pages/RuneDataPage").then((m) => ({ default: m.RuneDataPage })),
)
const RunePetCreationPage = lazy(() =>
  import("../pages/RunePetCreationPage").then((m) => ({ default: m.RunePetCreationPage })),
)
const RunePetsPage = lazy(() =>
  import("../pages/RunePetsPage").then((m) => ({ default: m.RunePetsPage })),
)
const RuneAgentsPage = lazy(() =>
  import("../pages/RuneAgentsPage").then((m) => ({ default: m.RuneAgentsPage })),
)
const RuneAccountsPage = lazy(() =>
  import("../pages/RuneAccountsPage").then((m) => ({ default: m.RuneAccountsPage })),
)
const RuneInstructionsPage = lazy(() =>
  import("../pages/RuneInstructionsPage").then((m) => ({ default: m.RuneInstructionsPage })),
)
const RuneMemoryPage = lazy(() =>
  import("../pages/RuneMemoryPage").then((m) => ({ default: m.RuneMemoryPage })),
)
const RuneRulesPage = lazy(() =>
  import("../pages/RuneRulesPage").then((m) => ({ default: m.RuneRulesPage })),
)
const RuneRuleFormPage = lazy(() =>
  import("../pages/RuneRuleFormPage").then((m) => ({ default: m.RuneRuleFormPage })),
)

const pages: Record<string, React.LazyExoticComponent<() => ReactElement>> = {
  "/rune": RunePreviewPage,
  "/rune/settings": RuneSettingsPage,
  "/rune/settings/appearance": RuneAppearancePage,
  "/rune/settings/connectors": RuneConnectorsPage,
  "/rune/settings/notifications": RuneNotificationsPage,
  "/rune/settings/models": RuneModelsPage,
  "/rune/settings/data": RuneDataPage,
  "/rune/settings/pets": RunePetsPage,
  "/rune/settings/pet-creation": RunePetCreationPage,
  "/rune/settings/agents": RuneAgentsPage,
  "/rune/settings/instructions": RuneInstructionsPage,
  "/rune/settings/memory": RuneMemoryPage,
  "/rune/settings/rules": RuneRulesPage,
  "/rune/settings/rule-form": RuneRuleFormPage,
  "/rune/settings/accounts": RuneAccountsPage,
}

/** Route elements for the `/rune` proof surface; spread into `<Routes>`. */
export const runeDevRoutes: ReactElement[] = Object.entries(pages).map(
  ([path, Page]) => (
    <Route
      key={path}
      path={path}
      element={
        <LazyRoute>
          <Page />
        </LazyRoute>
      }
    />
  ),
)
