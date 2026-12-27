import type { MessageKey } from "../i18n"

/**
 * Human-readable labels for the locked Google scopes (#87 decision 7). Both
 * the contract short names and full Google URLs map to the same copy.
 */
const SCOPE_KEYS: Record<string, MessageKey> = {
  "gmail.modify": "apps.google.scope.gmailModify",
  "https://www.googleapis.com/auth/gmail.modify": "apps.google.scope.gmailModify",
  "calendar.events": "apps.google.scope.calendarEvents",
  "https://www.googleapis.com/auth/calendar.events": "apps.google.scope.calendarEvents",
  "calendar.calendarlist.readonly": "apps.google.scope.calendarList",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly":
    "apps.google.scope.calendarList",
}

export function googleScopeMessageKey(scope: string): MessageKey | undefined {
  return SCOPE_KEYS[scope]
}
