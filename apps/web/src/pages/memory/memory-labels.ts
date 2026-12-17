import type { MemoryScope } from "@openchat/contracts"
import { useT } from "../../i18n/provider"
import { boundRawText } from "./memory-view"

/**
 * Localized labels for the `/memory` archive's fixed backend vocabularies
 * (status, trust, kind, prune reasons). Split out of `MemoryFactRow.tsx` /
 * `MemoryPage.tsx` for the file-length ratchet. Unknown values render raw
 * and bounded, never reclassified.
 */
type T = ReturnType<typeof useT>

export function statusLabel(t: T, value: string): string {
  switch (value) {
    case "active":
      return t("memory.status.active")
    case "superseded":
      return t("memory.status.superseded")
    case "expired":
      return t("memory.status.expired")
    case "deleted":
      return t("memory.status.deleted")
    default:
      return boundRawText(value)
  }
}

export function trustLabel(t: T, value: string): string {
  switch (value) {
    case "explicit":
      return t("memory.trust.explicit")
    case "observed":
      return t("memory.trust.observed")
    case "inferred":
      return t("memory.trust.inferred")
    default:
      return boundRawText(value)
  }
}

export function kindLabel(t: T, value: string): string {
  switch (value) {
    case "preference":
      return t("memory.kind.preference")
    case "profile":
      return t("memory.kind.profile")
    case "project":
      return t("memory.kind.project")
    case "decision":
      return t("memory.kind.decision")
    case "episode":
      return t("memory.kind.episode")
    case "snippet":
      return t("memory.kind.snippet")
    default:
      return boundRawText(value)
  }
}

/** Owner (`shared`) and agent (`own`) scope labels (#101). */
export function scopeLabel(t: T, scope: MemoryScope): string {
  return scope === "own" ? t("memory.scope.own") : t("memory.scope.shared")
}

/** Prune candidate reasons are a fixed backend vocabulary; a missing reason reads localized "Unknown". */
export function pruneReasonLabel(t: T, reason: string | undefined): string {
  switch (reason) {
    case "expired":
      return t("memory.prune.reason.expired")
    case "superseded":
      return t("memory.prune.reason.superseded")
    case "already deleted":
      return t("memory.prune.reason.alreadyDeleted")
    case "aged":
      return t("memory.prune.reason.aged")
    case "over-budget":
      return t("memory.prune.reason.overBudget")
    case undefined:
      return t("memory.prune.reason.unknown")
    default:
      return boundRawText(reason)
  }
}
