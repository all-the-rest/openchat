/**
 * Delete-all-data messages (#109). Kept in its own feature module so each
 * descriptor file stays under the 400-line ceiling; ids stay flat and stable.
 * The confirmation token is a protocol constant rendered as a message var,
 * never a literal in a component.
 */
import { msg } from "@lingui/core/macro"

export const dataDeletion = {
  "settings.dataDeleteTitle": msg({ id: "settings.dataDeleteTitle", message: "Delete all data" }),
  "settings.dataDeleteWarning": msg({
    id: "settings.dataDeleteWarning",
    message:
      "This permanently deletes all chats and their schedules, working files, artifacts, memory facts with their audit log and index, push subscriptions and preferences, and Companion records. It cannot be undone. Browser-local settings and host configuration are not affected.",
  }),
  "settings.dataDeleteReminder": msg({
    id: "settings.dataDeleteReminder",
    message:
      "Back up anything you want to keep first: download the memory export and save artifacts one by one in the Library.",
  }),
  "settings.dataDeleteMemoryLink": msg({
    id: "settings.dataDeleteMemoryLink",
    message: "Download memory export",
  }),
  "settings.dataDeleteArtifactsLink": msg({
    id: "settings.dataDeleteArtifactsLink",
    message: "Open Library to save artifacts",
  }),
  "settings.dataDeleteLabel": msg({
    id: "settings.dataDeleteLabel",
    message: "Type {token} to confirm",
  }),
  "settings.dataDeletePlaceholder": msg({
    id: "settings.dataDeletePlaceholder",
    message: "DELETE",
  }),
  "settings.dataDeleteButton": msg({
    id: "settings.dataDeleteButton",
    message: "Delete all data permanently",
  }),
  "settings.dataDeletePending": msg({
    id: "settings.dataDeletePending",
    message: "Deleting data…",
  }),
  "settings.dataDeleteSuccess": msg({
    id: "settings.dataDeleteSuccess",
    message: "All server-side data was deleted. Reload this page to start fresh.",
  }),
  "settings.dataDeleteReload": msg({ id: "settings.dataDeleteReload", message: "Reload now" }),
  "settings.dataDeletePartial": msg({
    id: "settings.dataDeletePartial",
    message:
      "Some areas could not be deleted: {areas}. The rest was deleted; retry after the cause is resolved.",
  }),
  "settings.dataDeleteSkipped": msg({
    id: "settings.dataDeleteSkipped",
    message:
      "Your own data was deleted. Deployment-wide areas were left for the administrator: {areas}.",
  }),
  "settings.dataDeleteFailed": msg({
    id: "settings.dataDeleteFailed",
    message: "Deletion could not be completed. Your instance is still usable; you can retry.",
  }),
  "settings.dataDeleteUnknownArea": msg({
    id: "settings.dataDeleteUnknownArea",
    message: "Unknown area",
  }),
  "settings.dataDeleteArea.sessions": msg({
    id: "settings.dataDeleteArea.sessions",
    message: "chats",
  }),
  "settings.dataDeleteArea.schedules": msg({
    id: "settings.dataDeleteArea.schedules",
    message: "schedules",
  }),
  "settings.dataDeleteArea.companions": msg({
    id: "settings.dataDeleteArea.companions",
    message: "Companion records",
  }),
  "settings.dataDeleteArea.chatFiles": msg({
    id: "settings.dataDeleteArea.chatFiles",
    message: "chat working files",
  }),
  "settings.dataDeleteArea.artifacts": msg({
    id: "settings.dataDeleteArea.artifacts",
    message: "artifacts",
  }),
  "settings.dataDeleteArea.memory": msg({
    id: "settings.dataDeleteArea.memory",
    message: "memory",
  }),
  "settings.dataDeleteArea.push": msg({
    id: "settings.dataDeleteArea.push",
    message: "push subscriptions and preferences",
  }),
} as const
