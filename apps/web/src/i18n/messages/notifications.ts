/**
 * Notification settings and the generic service-worker titles (#76).
 *
 * The `push.title.*` ids are also the source for the titles injected into the
 * service worker at build time; no chat, automation or permission detail is
 * ever sent in a push payload.
 */
import { msg } from "@lingui/core/macro"

export const notifications = {
  "notifications.title": msg({ id: "notifications.title", message: "Notifications" }),
  "notifications.description": msg({
    id: "notifications.description",
    message: "Choose which finished events reach this device.",
  }),
  "notifications.master": msg({ id: "notifications.master", message: "Push notifications" }),
  "notifications.masterDescription": msg({
    id: "notifications.masterDescription",
    message: "Finished or failed turns, automation results and permission requests.",
  }),
  "notifications.turns": msg({ id: "notifications.turns", message: "Finished turns" }),
  "notifications.turnsDescription": msg({
    id: "notifications.turnsDescription",
    message: "A chat turn finishes or fails, even with the page closed.",
  }),
  "notifications.automations": msg({ id: "notifications.automations", message: "Automations" }),
  "notifications.automationsDescription": msg({
    id: "notifications.automationsDescription",
    message: "A scheduled automation run finishes or fails.",
  }),
  "notifications.permissions": msg({ id: "notifications.permissions", message: "Permission requests" }),
  "notifications.permissionsDescription": msg({
    id: "notifications.permissionsDescription",
    message: "An agent asks you to approve an action.",
  }),
  "notifications.backgroundHint": msg({
    id: "notifications.backgroundHint",
    message: "Notifications arrive in the installed PWA or a backgrounded tab. Message content never appears in a notification.",
  }),
  "notifications.on": msg({ id: "notifications.on", message: "On" }),
  "notifications.off": msg({ id: "notifications.off", message: "Off" }),
  "notifications.pending": msg({ id: "notifications.pending", message: "Updating…" }),
  "notifications.denied": msg({
    id: "notifications.denied",
    message: "Your browser blocks notifications for this site. Allow them in the browser's site settings, then turn this back on.",
  }),
  "notifications.error": msg({
    id: "notifications.error",
    message: "Notifications could not be updated. Nothing was changed.",
  }),
  "notifications.retry": msg({ id: "notifications.retry", message: "Retry" }),
  "notifications.unsupported": msg({
    id: "notifications.unsupported",
    message: "This browser or connection cannot receive push notifications (a secure context, service worker and Push API are required).",
  }),
  "notifications.notConfigured": msg({
    id: "notifications.notConfigured",
    message: "This host has no push configuration. Ask the operator to set up VAPID keys.",
  }),
  "notifications.loadFailed": msg({
    id: "notifications.loadFailed",
    message: "Notification settings could not be loaded.",
  }),
  "push.title.turn.finished": msg({ id: "push.title.turn.finished", message: "Chat turn finished" }),
  "push.title.turn.failed": msg({ id: "push.title.turn.failed", message: "Chat turn failed" }),
  "push.title.automation.finished": msg({ id: "push.title.automation.finished", message: "Automation finished" }),
  "push.title.automation.failed": msg({ id: "push.title.automation.failed", message: "Automation failed" }),
  "push.title.permission.requested": msg({
    id: "push.title.permission.requested",
    message: "Approval requested",
  }),
} as const
