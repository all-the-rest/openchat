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
  "settings.hostDefaultHint": msg({ id: "settings.hostDefaultHint", message: "The backend defines this default. OpenChat currently displays it without changing it." }),
  "settings.modelRulesCount": msg({ id: "settings.modelRulesCount", message: "Preview contains {count} models." }),
  "settings.modelRulesTitle": msg({ id: "settings.modelRulesTitle", message: "Model-rule sandbox" }),
  "settings.modelRulesHint": msg({ id: "settings.modelRulesHint", message: "Local preview of the visible catalogue only. Rules are not saved or enforced and do not determine actual access. Exact rules require a provider; globs use * and ? as wildcards." }),
  "settings.modelRulesDefault": msg({ id: "settings.modelRulesDefault", message: "Enable unmatched models in preview" }),
  "settings.modelRulesProvider": msg({ id: "settings.modelRulesProvider", message: "Provider" }),
  "settings.modelRulesAllProviders": msg({ id: "settings.modelRulesAllProviders", message: "All providers" }),
  "settings.modelRulesMatch": msg({ id: "settings.modelRulesMatch", message: "Match type" }),
  "settings.modelRulesExact": msg({ id: "settings.modelRulesExact", message: "Exact model ID" }),
  "settings.modelRulesGlob": msg({ id: "settings.modelRulesGlob", message: "Glob" }),
  "settings.modelRulesSubstring": msg({ id: "settings.modelRulesSubstring", message: "Substring" }),
  "settings.modelRulesPattern": msg({ id: "settings.modelRulesPattern", message: "Model ID or pattern" }),
  "settings.modelRulesAction": msg({ id: "settings.modelRulesAction", message: "Preview action" }),
  "settings.modelRulesEnable": msg({ id: "settings.modelRulesEnable", message: "Enable" }),
  "settings.modelRulesDisable": msg({ id: "settings.modelRulesDisable", message: "Disable" }),
  "settings.modelRulesAdd": msg({ id: "settings.modelRulesAdd", message: "Add preview rule" }),
  "settings.modelRulesRemove": msg({ id: "settings.modelRulesRemove", message: "Remove rule" }),
  "settings.modelRulesPreview": msg({ id: "settings.modelRulesPreview", message: "Calculate preview" }),
  "settings.modelRulesTooLarge": msg({ id: "settings.modelRulesTooLarge", message: "The preview exceeds its limits. Remove or narrow rules." }),
  "settings.modelRulesEnabled": msg({ id: "settings.modelRulesEnabled", message: "Would be enabled" }),
  "settings.modelRulesDisabled": msg({ id: "settings.modelRulesDisabled", message: "Would be disabled" }),
  "settings.hostDefaultAdminSelect": msg({ id: "settings.hostDefaultAdminSelect", message: "Installation default model for new chats" }),
  "settings.hostDefaultAdminHint": msg({ id: "settings.hostDefaultAdminHint", message: "Changes apply to new chats without a personal model choice. Existing explicit chat and browser selections are unchanged." }),
  "settings.hostDefaultAdminSave": msg({ id: "settings.hostDefaultAdminSave", message: "Save installation default" }),
  "settings.hostDefaultAdminSaved": msg({ id: "settings.hostDefaultAdminSaved", message: "Installation default saved." }),
  "settings.hostDefaultAdminFailed": msg({ id: "settings.hostDefaultAdminFailed", message: "The installation default could not be changed." }),
  "settings.hostDefaultAdminUnavailable": msg({ id: "settings.hostDefaultAdminUnavailable", message: "The backend does not currently offer installation default management." }),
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

  // Settings sub-views (#78, MV-01).
  "settings.navOverview": msg({ id: "settings.navOverview", message: "Overview" }),
  "settings.navModels": msg({ id: "settings.navModels", message: "Models" }),
  "settings.navAgents": msg({ id: "settings.navAgents", message: "Agents" }),
  "settings.navAppearance": msg({ id: "settings.navAppearance", message: "Appearance" }),
  "settings.navData": msg({ id: "settings.navData", message: "Data" }),
  "settings.navConnectors": msg({ id: "settings.navConnectors", message: "Connectors" }),
  "settings.backToSettings": msg({ id: "settings.backToSettings", message: "Back to settings" }),
  "settings.modelsDescription": msg({
    id: "settings.modelsDescription",
    message: "Models reported by the host. Provider credentials are configured on the host and never shown here.",
  }),
  "settings.modelsLoadFailed": msg({
    id: "settings.modelsLoadFailed",
    message: "The models could not be loaded.",
  }),
  "settings.modelsEmpty": msg({
    id: "settings.modelsEmpty",
    message: "No models are reported by the host. Configure a model on the host.",
  }),
  "settings.modelsHostDefault": msg({ id: "settings.modelsHostDefault", message: "Host default" }),
  "settings.modelsUseDefault": msg({
    id: "settings.modelsUseDefault",
    message: "Use as default for new chats on this browser",
  }),
  "settings.modelsBrowserDefault": msg({
    id: "settings.modelsBrowserDefault",
    message: "Default on this browser",
  }),
  "settings.modelsDefaultSet": msg({
    id: "settings.modelsDefaultSet",
    message: "{model} is now the default for new chats on this browser.",
  }),
  "settings.modelsDefaultCleared": msg({
    id: "settings.modelsDefaultCleared",
    message: "New chats on this browser use the host default again.",
  }),
  "settings.modelsBrowserDefaultHint": msg({
    id: "settings.modelsBrowserDefaultHint",
    message: "This choice applies only in this browser; the host default below is unchanged.",
  }),
  "settings.modelsClearDefault": msg({
    id: "settings.modelsClearDefault",
    message: "Use the host default instead",
  }),
  "settings.modelStatusAlpha": msg({ id: "settings.modelStatusAlpha", message: "Alpha" }),
  "settings.modelStatusBeta": msg({ id: "settings.modelStatusBeta", message: "Beta" }),
  "settings.agentsDescription": msg({
    id: "settings.agentsDescription",
    message: "Agents reported by the host, plus your personalization for them.",
  }),
  "settings.agentsLoadFailed": msg({
    id: "settings.agentsLoadFailed",
    message: "The agents could not be loaded.",
  }),
  "settings.agentsUseDefault": msg({
    id: "settings.agentsUseDefault",
    message: "Use as default agent on this browser",
  }),
  "settings.agentsBrowserDefault": msg({
    id: "settings.agentsBrowserDefault",
    message: "Default agent on this browser",
  }),
  "settings.agentsDefaultSet": msg({
    id: "settings.agentsDefaultSet",
    message: "Default agent on this browser set to {agent}.",
  }),
  "settings.agentsDefaultCleared": msg({
    id: "settings.agentsDefaultCleared",
    message: "Default agent on this browser cleared.",
  }),
  "settings.agentsBrowserDefaultHint": msg({
    id: "settings.agentsBrowserDefaultHint",
    message: "This choice applies only in this browser; the host keeps its own default agent.",
  }),
  "settings.agentsClearDefault": msg({
    id: "settings.agentsClearDefault",
    message: "Use the host default instead",
  }),
  "settings.agentsApprovalsLink": msg({
    id: "settings.agentsApprovalsLink",
    message: "Pending approvals are reviewed in Approvals.",
  }),
  "settings.appearanceDescription": msg({
    id: "settings.appearanceDescription",
    message: "Theme, language and motion for this browser.",
  }),
  "settings.themeSystem": msg({ id: "settings.themeSystem", message: "System" }),
  "settings.themeLight": msg({ id: "settings.themeLight", message: "Light" }),
  "settings.themeDark": msg({ id: "settings.themeDark", message: "Dark" }),
  "settings.themeDescription": msg({
    id: "settings.themeDescription",
    message: "A fixed theme, or follow the system setting.",
  }),
  "settings.languageDescription": msg({
    id: "settings.languageDescription",
    message: "Language of the interface in this browser.",
  }),
  "settings.motionLabel": msg({ id: "settings.motionLabel", message: "Motion" }),
  "settings.motionDescription": msg({
    id: "settings.motionDescription",
    message: "How transitions and animations run.",
  }),
  "settings.currentValue": msg({
    id: "settings.currentValue",
    message: "Current: {value}",
  }),
  "settings.previewLabel": msg({ id: "settings.previewLabel", message: "Preview" }),
  "settings.previewTitle": msg({ id: "settings.previewTitle", message: "Sample card" }),
  "settings.previewBody": msg({
    id: "settings.previewBody",
    message: "Text, surfaces and the accent in the chosen theme.",
  }),
  "settings.previewBubble": msg({ id: "settings.previewBubble", message: "Hello" }),
  "settings.previewReply": msg({ id: "settings.previewReply", message: "How can I help?" }),
  "settings.previewTheme": msg({ id: "settings.previewTheme", message: "Theme" }),
  "settings.previewMotion": msg({ id: "settings.previewMotion", message: "Motion" }),
  "settings.previewMotionReduced": msg({
    id: "settings.previewMotionReduced",
    message: "Reduced: the sample stays still.",
  }),
  "settings.previewMotionFull": msg({
    id: "settings.previewMotionFull",
    message: "Full: the sample pulses.",
  }),
  "settings.motionAuto": msg({ id: "settings.motionAuto", message: "Auto (follow system)" }),
  "settings.motionReduce": msg({ id: "settings.motionReduce", message: "Reduced motion" }),
  "settings.motionFull": msg({ id: "settings.motionFull", message: "Full motion" }),
  "settings.motionReducedOn": msg({
    id: "settings.motionReducedOn",
    message: "Reduced motion is on: transitions are shortened across the app.",
  }),
  "settings.motionReducedOff": msg({
    id: "settings.motionReducedOff",
    message: "Reduced motion is off: transitions run at full length.",
  }),
  "settings.dataDescription": msg({
    id: "settings.dataDescription",
    message: "Export your chats as Markdown files.",
  }),
  "settings.dataExportAll": msg({ id: "settings.dataExportAll", message: "Export all listed chats" }),
  "settings.dataExportDone": msg({ id: "settings.dataExportDone", message: "Export downloaded." }),
  "settings.dataExportPreparing": msg({
    id: "settings.dataExportPreparing",
    message: "Preparing export…",
  }),
  "settings.dataExportFailed": msg({
    id: "settings.dataExportFailed",
    message: "The export could not be created.",
  }),
  "settings.dataLoadFailed": msg({
    id: "settings.dataLoadFailed",
    message: "The chats could not be loaded.",
  }),
  "settings.dataEmpty": msg({ id: "settings.dataEmpty", message: "No chats to export yet." }),
  "settings.dataNote": msg({
    id: "settings.dataNote",
    message: "Exports contain message text plus tool and artifact names with their status — no tool bodies.",
  }),
  "settings.agentsEmpty": msg({
    id: "settings.agentsEmpty",
    message: "The host reports no agents.",
  }),
  "settings.connectorsUnknownStatus": msg({
    id: "settings.connectorsUnknownStatus",
    message: "Unknown status",
  }),
  "settings.connectorsDescription": msg({
    id: "settings.connectorsDescription",
    message: "Connected apps of this workspace. Connect or disconnect them in Apps.",
  }),
  "settings.connectorsOpenApps": msg({
    id: "settings.connectorsOpenApps",
    message: "Open Apps to connect or disconnect servers",
  }),
  "settings.memoryHeading": msg({
    id: "settings.memoryHeading",
    message: "Memory",
  }),
  "settings.memoryDescription": msg({
    id: "settings.memoryDescription",
    message: "Saved facts can be shared with agents across chats. These switches never change the facts themselves.",
  }),
  "settings.memorySharedLabel": msg({
    id: "settings.memorySharedLabel",
    message: "Share memory with agents",
  }),
  "settings.memorySharedHint": msg({
    id: "settings.memorySharedHint",
    message: "When off, agents no longer receive shared facts in new chats or memory lookups. Facts that are already saved are not changed or deleted, and the agent's own notes are not affected. Own notes are removed by deleting all data; there is no delete-agent path yet.",
  }),
  "settings.memoryArchiveLink": msg({
    id: "settings.memoryArchiveLink",
    message: "Open the memory archive",
  }),
  "settings.memoryLoadFailed": msg({
    id: "settings.memoryLoadFailed",
    message: "The memory settings could not be loaded.",
  }),
  "settings.memoryUnsupported": msg({
    id: "settings.memoryUnsupported",
    message: "Memory settings are not available on this server.",
  }),
  "settings.memorySaved": msg({
    id: "settings.memorySaved",
    message: "Memory setting saved.",
  }),
  "settings.memorySaveFailed": msg({
    id: "settings.memorySaveFailed",
    message: "The memory setting could not be saved.",
  }),
} as const
