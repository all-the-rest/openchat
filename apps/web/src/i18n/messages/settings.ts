/**
 * Theme and interface language.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const settings = {
  "theme.label": msg({ id: "theme.label", message: "Theme" }),
  "theme.toggleToLight": msg({ id: "theme.toggleToLight", message: "Switch to light theme" }),
  "theme.toggleToDark": msg({ id: "theme.toggleToDark", message: "Switch to dark theme" }),

  "language.label": msg({ id: "language.label", message: "Interface language" }),
  "language.en": msg({ id: "language.en", message: "English" }),
  "language.de": msg({ id: "language.de", message: "Deutsch" }),

  "settings.title": msg({ id: "settings.title", message: "Settings" }),
  "settings.defaults": msg({ id: "settings.defaults", message: "Defaults for new chats" }),
  "settings.serverStatus": msg({ id: "settings.serverStatus", message: "Server status" }),
  "settings.version": msg({ id: "settings.version", message: "Version" }),
  "settings.hostReachable": msg({ id: "settings.hostReachable", message: "Host reachable" }),
  "settings.hostUnreachable": msg({ id: "settings.hostUnreachable", message: "Host not reachable" }),
  "settings.dictation": msg({ id: "settings.dictation", message: "Dictation" }),
  "settings.documents": msg({ id: "settings.documents", message: "Documents" }),
  "settings.available": msg({ id: "settings.available", message: "Available" }),
  "settings.unavailable": msg({ id: "settings.unavailable", message: "Unavailable" }),
  "settings.loading": msg({ id: "settings.loading", message: "Loading…" }),
  "settings.loadFailed": msg({ id: "settings.loadFailed", message: "Server status could not be loaded." }),
  "settings.fallback": msg({ id: "settings.fallback", message: "Model fallback" }),
  "settings.fallbackUnconfigured": msg({ id: "settings.fallbackUnconfigured", message: "No fallback chain is configured." }),
  "settings.fallbackInvalid": msg({ id: "settings.fallbackInvalid", message: "The configured fallback chain is invalid; fallback is off." }),
  "settings.fallbackInvalidChainJson": msg({ id: "settings.fallbackInvalidChainJson", message: "The chain setting is not valid JSON." }),
  "settings.fallbackInvalidChainShape": msg({ id: "settings.fallbackInvalidChainShape", message: "The chain must be a JSON array with at most 5 entries." }),
  "settings.fallbackInvalidEntry": msg({ id: "settings.fallbackInvalidEntry", message: "One chain entry is invalid or duplicated." }),
  "settings.fallbackLedgerError": msg({ id: "settings.fallbackLedgerError", message: "Turn accounting could not be written; today's usage may be incomplete." }),
  "settings.fallbackLoadFailed": msg({ id: "settings.fallbackLoadFailed", message: "Fallback settings could not be loaded." }),
  "settings.fallbackRetry": msg({ id: "settings.fallbackRetry", message: "Retry" }),
  "settings.fallbackPaidCap": msg({ id: "settings.fallbackPaidCap", message: "Paid-turn cap" }),
  "settings.fallbackCapValue": msg({ id: "settings.fallbackCapValue", message: "{cap, plural, one {# paid turn per day} other {# paid turns per day}}" }),
  "settings.fallbackCapOff": msg({ id: "settings.fallbackCapOff", message: "Off" }),
  "settings.fallbackPaidTurnsToday": msg({ id: "settings.fallbackPaidTurnsToday", message: "Paid turns today" }),
  "settings.fallbackTurnsToday": msg({ id: "settings.fallbackTurnsToday", message: "Turns today" }),
  "settings.fallbackVariant": msg({ id: "settings.fallbackVariant", message: "Variant: {variant}" }),
  "settings.fallbackFree": msg({ id: "settings.fallbackFree", message: "Free" }),
  "settings.fallbackReadOnly": msg({ id: "settings.fallbackReadOnly", message: "Configured on the server. This page only reads the effective settings." }),
  "settings.hostDefault": msg({ id: "settings.hostDefault", message: "Host default model" }),
  "settings.hostDefaultUnset": msg({ id: "settings.hostDefaultUnset", message: "Not set" }),
  "settings.hostDefaultUnavailable": msg({ id: "settings.hostDefaultUnavailable", message: "The host default could not be read." }),
  "settings.hostDefaultHint": msg({ id: "settings.hostDefaultHint", message: "OpenCode chooses this on the host. Change it in the OpenCode configuration; OpenChat only reads it." }),
  "settings.personalization": msg({ id: "settings.personalization", message: "Personalization" }),
  "settings.instructionsAgent": msg({ id: "settings.instructionsAgent", message: "Agent" }),
  "settings.instructionsLabel": msg({ id: "settings.instructionsLabel", message: "Custom instructions for {agent}" }),
  "settings.instructionsHint": msg({
    id: "settings.instructionsHint",
    message:
      "Standing preferences for this agent, applied across chats. They never override the host's safety rules.",
  }),
  "settings.instructionsPlaceholder": msg({
    id: "settings.instructionsPlaceholder",
    message: "For example: answer concisely and show file paths.",
  }),
  "settings.instructionsSave": msg({ id: "settings.instructionsSave", message: "Save instructions" }),
  "settings.instructionsCancel": msg({ id: "settings.instructionsCancel", message: "Cancel" }),
  "settings.instructionsSaved": msg({ id: "settings.instructionsSaved", message: "Saved." }),
  "settings.instructionsFailed": msg({ id: "settings.instructionsFailed", message: "The instructions could not be saved." }),
  "settings.instructionsLoadFailed": msg({ id: "settings.instructionsLoadFailed", message: "The instructions could not be loaded." }),
  "settings.instructionsTooLong": msg({ id: "settings.instructionsTooLong", message: "Instructions are too long (max 8000 characters)." }),
  "settings.instructionsUnsupported": msg({
    id: "settings.instructionsUnsupported",
    message: "Custom instructions are not available on this host.",
  }),
  "settings.rules": msg({ id: "settings.rules", message: "Custom rules" }),
  "settings.rulesHint": msg({
    id: "settings.rulesHint",
    message:
      "Rules decide how matching actions are handled. They never grant app or computer access, never override safety rules, and you can still make mistakes — review each rule before saving.",
  }),
  "settings.rulesEmpty": msg({ id: "settings.rulesEmpty", message: "No custom rules yet." }),
  "settings.rulesLoadFailed": msg({ id: "settings.rulesLoadFailed", message: "The rules could not be loaded." }),
  "settings.rulesUnsupported": msg({
    id: "settings.rulesUnsupported",
    message: "Custom rules are not available on this host.",
  }),
  "settings.ruleTool": msg({ id: "settings.ruleTool", message: "Tool" }),
  "settings.ruleToolRequired": msg({ id: "settings.ruleToolRequired", message: "Enter a tool name." }),
  "settings.ruleServer": msg({ id: "settings.ruleServer", message: "Server (optional)" }),
  "settings.ruleServerNeedsTool": msg({ id: "settings.ruleServerNeedsTool", message: "A server pattern needs a tool." }),
  "settings.ruleResource": msg({ id: "settings.ruleResource", message: "Resource (optional)" }),
  "settings.ruleResourceHint": msg({
    id: "settings.ruleResourceHint",
    message: "Exact resource or pattern, for example a path glob. Empty means any resource.",
  }),
  "settings.rulePatternPreview": msg({
    id: "settings.rulePatternPreview",
    message: "Pattern: {pattern}",
  }),
  "settings.ruleAutoAnyResource": msg({
    id: "settings.ruleAutoAnyResource",
    message: "With no resource, this auto rule matches any resource for the tool.",
  }),
  "settings.ruleRequired": msg({
    id: "settings.ruleRequired",
    message: "(required)",
  }),
  "settings.ruleToolInvalid": msg({
    id: "settings.ruleToolInvalid",
    message: "Tool must not contain spaces.",
  }),
  "settings.ruleServerInvalid": msg({
    id: "settings.ruleServerInvalid",
    message: "Server must not contain spaces.",
  }),
  "settings.rulesSavedStale": msg({
    id: "settings.rulesSavedStale",
    message: "Saved, but the list couldn't be refreshed.",
  }),
  "settings.instructionsSavedStale": msg({
    id: "settings.instructionsSavedStale",
    message: "Saved, but the current instructions couldn't be reloaded.",
  }),
  "settings.instructionsNoAgents": msg({
    id: "settings.instructionsNoAgents",
    message: "No agents are available on this host.",
  }),
  "settings.ruleMode": msg({ id: "settings.ruleMode", message: "Mode" }),
  "settings.ruleModeAuto": msg({
    id: "settings.ruleModeAuto",
    message: "Act freely (auto)",
  }),
  "settings.ruleModeExplicitOnly": msg({
    id: "settings.ruleModeExplicitOnly",
    message: "Only when told (explicit-only)",
  }),
  "settings.ruleModeAsk": msg({ id: "settings.ruleModeAsk", message: "Ask first (ask)" }),
  "settings.ruleModeHandoff": msg({
    id: "settings.ruleModeHandoff",
    message: "Hand off to me (handoff)",
  }),
  "settings.ruleModeAutoHint": msg({
    id: "settings.ruleModeAutoHint",
    message: "Matching actions run without asking.",
  }),
  "settings.ruleModeExplicitOnlyHint": msg({
    id: "settings.ruleModeExplicitOnlyHint",
    message: "Matching actions run only when your message explicitly asks for them; otherwise you are asked.",
  }),
  "settings.ruleModeAskHint": msg({
    id: "settings.ruleModeAskHint",
    message: "Matching actions always ask first.",
  }),
  "settings.ruleModeHandoffHint": msg({
    id: "settings.ruleModeHandoffHint",
    message: "Matching actions are handed off to you and not executed.",
  }),
  "settings.ruleNote": msg({ id: "settings.ruleNote", message: "Note (optional)" }),
  "settings.ruleAdd": msg({ id: "settings.ruleAdd", message: "Add rule" }),
  "settings.ruleEdit": msg({ id: "settings.ruleEdit", message: "Edit" }),
  "settings.ruleSave": msg({ id: "settings.ruleSave", message: "Save rule" }),
  "settings.ruleCancel": msg({ id: "settings.ruleCancel", message: "Cancel" }),
  "settings.ruleDelete": msg({ id: "settings.ruleDelete", message: "Delete" }),
  "settings.ruleDeleteConfirm": msg({ id: "settings.ruleDeleteConfirm", message: "Delete this rule?" }),
  "settings.ruleDeleteBody": msg({
    id: "settings.ruleDeleteBody",
    message: "Matching actions will no longer follow this rule. This cannot be undone.",
  }),
  "settings.rulesFailed": msg({ id: "settings.rulesFailed", message: "The rule could not be saved." }),
  "settings.rulesDeleteFailed": msg({ id: "settings.rulesDeleteFailed", message: "The rule could not be deleted." }),
  "settings.appsLink": msg({
    id: "settings.appsLink",
    message: "Tool permissions per server live in Apps.",
  }),
} as const
