/**
 * Settings index messages (#214): the search field, the mobile drawer trigger
 * and the concern groups of the navigation. Split from `settings.ts` only to
 * keep each catalogue module under the file-length ceiling.
 */
import { msg } from "@lingui/core/macro"

export const settingsIndex = {
  "settings.indexOpen": msg({ id: "settings.indexOpen", message: "Open settings index" }),
  "settings.indexClose": msg({ id: "settings.indexClose", message: "Close settings index" }),
  "settings.searchLabel": msg({ id: "settings.searchLabel", message: "Search settings" }),
  "settings.searchPlaceholder": msg({
    id: "settings.searchPlaceholder",
    message: "Search settings",
  }),
  "settings.searchEmpty": msg({
    id: "settings.searchEmpty",
    message: "No settings match “{query}”.",
  }),
  "settings.group.identity": msg({ id: "settings.group.identity", message: "Identity" }),
  "settings.group.appBehaviour": msg({
    id: "settings.group.appBehaviour",
    message: "App behaviour",
  }),
  "settings.group.dataPrivacy": msg({
    id: "settings.group.dataPrivacy",
    message: "Data & privacy",
  }),
  "settings.group.integrations": msg({
    id: "settings.group.integrations",
    message: "Integrations",
  }),
  "settings.group.companion": msg({ id: "settings.group.companion", message: "Companion" }),
  "settings.group.administration": msg({
    id: "settings.group.administration",
    message: "Administration",
  }),
}
