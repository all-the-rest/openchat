import { msg } from "@lingui/core/macro"

export const modelRules = {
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
} as const
