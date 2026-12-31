import type { RefObject } from "react"
import { MEMORY_KINDS, MEMORY_SCOPES, MEMORY_STATUS, MEMORY_TRUST } from "@openchat/contracts"
import { useT } from "../../i18n/provider"
import { kindLabel, scopeLabel, statusLabel, trustLabel } from "./memory-labels"
import type { MemoryFilters } from "./memory-view"

/** Archive filter controls for `/memory` (issue #74), split out of `MemoryPage.tsx`. */
export function MemoryFilterControls({ filters, onPatch, anyActive, onClear, searchRef }: {
  filters: MemoryFilters
  onPatch: (patch: Partial<MemoryFilters>) => void
  anyActive: boolean
  onClear: () => void
  searchRef: RefObject<HTMLInputElement | null>
}) {
  const t = useT()
  const setFilter = onPatch
  return (
          <section aria-label={t("memory.filter.legend")} className="mt-6">
            <h2 className="sr-only">{t("memory.filter.legend")}</h2>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-search" className="text-xs text-secondary">
                  {t("memory.filter.searchLabel")}
                </label>
                <input
                  ref={searchRef}
                  id="memory-filter-search"
                  data-testid="memory-filter-search"
                  type="search"
                  value={filters.search}
                  onChange={(event) => setFilter({ search: event.target.value })}
                  placeholder={t("memory.filter.searchPlaceholder")}
                  className="w-56 rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-kind" className="text-xs text-secondary">
                  {t("memory.filter.kindLabel")}
                </label>
                <select
                  id="memory-filter-kind"
                  data-testid="memory-filter-kind"
                  value={filters.kind}
                  onChange={(event) => setFilter({ kind: event.target.value })}
                  className="rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                >
                  <option value="">{t("memory.filter.all")}</option>
                  {MEMORY_KINDS.map((kind) => (
                    <option key={kind} value={kind}>{kindLabel(t, kind)}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-trust" className="text-xs text-secondary">
                  {t("memory.filter.trustLabel")}
                </label>
                <select
                  id="memory-filter-trust"
                  data-testid="memory-filter-trust"
                  value={filters.trust}
                  onChange={(event) => setFilter({ trust: event.target.value })}
                  className="rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                >
                  <option value="">{t("memory.filter.all")}</option>
                  {MEMORY_TRUST.map((trust) => (
                    <option key={trust} value={trust}>{trustLabel(t, trust)}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-status" className="text-xs text-secondary">
                  {t("memory.filter.statusLabel")}
                </label>
                <select
                  id="memory-filter-status"
                  data-testid="memory-filter-status"
                  value={filters.status}
                  onChange={(event) => setFilter({ status: event.target.value })}
                  className="rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                >
                  <option value="">{t("memory.filter.all")}</option>
                  {MEMORY_STATUS.map((value) => (
                    <option key={value} value={value}>{statusLabel(t, value)}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-scope" className="text-xs text-secondary">
                  {t("memory.filter.scopeLabel")}
                </label>
                <select
                  id="memory-filter-scope"
                  data-testid="memory-filter-scope"
                  value={filters.scope}
                  onChange={(event) => setFilter({ scope: event.target.value })}
                  className="rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                >
                  <option value="">{t("memory.filter.all")}</option>
                  {MEMORY_SCOPES.map((value) => (
                    <option key={value} value={value}>{scopeLabel(t, value)}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="memory-filter-topic" className="text-xs text-secondary">
                  {t("memory.filter.topicLabel")}
                </label>
                <input
                  id="memory-filter-topic"
                  data-testid="memory-filter-topic"
                  type="text"
                  value={filters.topicTag}
                  onChange={(event) => setFilter({ topicTag: event.target.value })}
                  className="w-44 rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
                />
              </div>
              {anyActive ? (
                <button
                  type="button"
                  data-testid="memory-filter-clear"
                  onClick={onClear}
                  className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
                >
                  {t("memory.filter.clear")}
                </button>
              ) : null}
            </div>
          </section>
  )
}
