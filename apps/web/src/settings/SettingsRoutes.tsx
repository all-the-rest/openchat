import { lazy } from "react"

/**
 * Lazy settings components (#78): the layout and every sub-view arrive as
 * their own dynamic chunks, so no settings editor rides the entry or
 * another sub-view's chunk. The `<Route>` table itself stays in `App.tsx`
 * (React Router only recognizes literal `Route` elements as route config);
 * this module keeps `App.tsx` inside the file-length gate.
 */
export const SettingsLayout = lazy(() =>
  import("./SettingsLayout").then((m) => ({ default: m.SettingsLayout })),
)
export const SettingsIndex = lazy(() =>
  import("./SettingsIndex").then((m) => ({ default: m.SettingsIndex })),
)
export const ModelsSettings = lazy(() =>
  import("./ModelsSettings").then((m) => ({ default: m.ModelsSettings })),
)
export const AgentsSettings = lazy(() =>
  import("./AgentsSettings").then((m) => ({ default: m.AgentsSettings })),
)
export const AppearanceSettings = lazy(() =>
  import("./AppearanceSettings").then((m) => ({ default: m.AppearanceSettings })),
)
export const DataSettings = lazy(() =>
  import("./DataSettings").then((m) => ({ default: m.DataSettings })),
)
export const ConnectorsSettings = lazy(() =>
  import("./ConnectorsSettings").then((m) => ({ default: m.ConnectorsSettings })),
)
export const PetsSettings = lazy(() =>
  import("./PetsSettings").then((m) => ({ default: m.PetsSettings })),
)
export const NotificationsSettings = lazy(() =>
  import("./NotificationsSettings").then((m) => ({ default: m.NotificationsSettings })),
)
export const AccountsSettings = lazy(() =>
  import("./AccountsSettings").then((m) => ({ default: m.AccountsSettings })),
)
