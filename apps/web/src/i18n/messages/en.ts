/**
 * English catalogue and the source of the `MessageKey` union.
 *
 * The descriptors are split by feature only to keep each file small; ids stay
 * flat and stable. `lingui extract` reads this module (and the feature modules
 * it imports) into the PO catalogs under `src/locales`. Never edit the compiled
 * `messages.ts` output by hand.
 */
import { accounts } from "./accounts"
import { approvals } from "./approvals"
import { apps } from "./apps"
import { artifacts } from "./artifacts"
import { browser } from "./browser"
import { chat } from "./chat"
import { companion } from "./companion"
import { connectors } from "./connectors"
import { dataDeletion } from "./dataDeletion"
import { dictation } from "./dictation"
import { files } from "./files"
import { invites } from "./invites"
import { memory } from "./memory"
import { notifications } from "./notifications"
import { onboarding } from "./onboarding"
import { palette } from "./palette"
import { pets } from "./pets"
import { pwa } from "./pwa"
import { rune } from "./rune"
import { render } from "./render"
import { search } from "./search"
import { share } from "./share"
import { settings } from "./settings"
import { settingsIndex } from "./settingsIndex"
import { shell } from "./shell"
import { shortcuts } from "./shortcuts"
import { tasks } from "./tasks"
import { worktrees } from "./worktrees"

export const messages = {
  ...accounts,
  ...shell,
  ...shortcuts,
  ...companion,
  ...connectors,
  ...dataDeletion,
  ...search,
  ...share,
  ...apps,
  ...approvals,
  ...artifacts,
  ...browser,
  ...chat,
  ...dictation,
  ...files,
  ...invites,
  ...memory,
  ...notifications,
  ...onboarding,
  ...palette,
  ...pets,
  ...pwa,
  ...rune,
  ...render,
  ...settings,
  ...settingsIndex,
  ...tasks,
  ...worktrees,
} as const

export type MessageKey = keyof typeof messages
export type MessageVars = Record<string, string | number>
