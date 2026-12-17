import type { MemoryAuditEntry, MemoryFact } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { useT } from "../../i18n/provider"
import { statusLabel } from "./memory-labels"
import { boundRawText, effectiveStatus } from "./memory-view"

/**
 * Static sections of `/memory` (issue #74): the three distinction cards and
 * the audit trail, split out of `MemoryPage.tsx` for the file-length ratchet.
 */

export function Th({ label }: { label: string }) {
  return <th scope="col" className="px-2 py-1 text-start">{label}</th>
}

/** Audit trail: every mutation with its actor, time and reason. */
export function AuditView({ entries }: { entries: MemoryAuditEntry[] }) {
  const t = useT()
  return (
    <section data-testid="memory-audit" className="mt-8">
      <h2 className="text-sm font-semibold text-secondary">{t("memory.auditHeading")}</h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t("memory.audit.empty")}</p>
      ) : (
        <div
          role="region"
          tabIndex={0}
          aria-label={t("memory.auditHeading")}
          className="mt-2 overflow-x-auto"
        >
          <table className="w-full border-collapse text-start text-sm">
            <caption className="sr-only">{t("memory.auditHeading")}</caption>
            <thead>
              <tr className="border-b border-subtle text-start text-xs uppercase text-muted">
                <Th label={t("memory.audit.time")} />
                <Th label={t("memory.audit.actor")} />
                <Th label={t("memory.audit.action")} />
                <Th label={t("memory.audit.fact")} />
                <Th label={t("memory.audit.reason")} />
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={`${entry.at}-${index}`} className="border-b border-subtle">
                  <td className="px-2 py-1 text-xs text-muted">{entry.at}</td>
                  <td className="px-2 py-1">{boundRawText(entry.actor)}</td>
                  <td className="px-2 py-1">{entry.action}</td>
                  <td className="break-words px-2 py-1 font-mono text-xs">{entry.ids.join(", ")}</td>
                  <td className="px-2 py-1">{entry.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function MemoryDistinctionCards() {
  const t = useT()
  return (
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <section
          data-testid="memory-shared-card"
          aria-label={t("memory.shared.heading")}
          className="rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.shared.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.shared.body")}</p>
          <p className="mt-2 text-sm text-muted">{t("memory.shared.window")}</p>
          <p className="mt-2 text-sm text-muted">{t("memory.shared.externally")}</p>
        </section>
        <section
          data-testid="memory-own-notes-card"
          aria-label={t("memory.ownNotes.heading")}
          className="rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.ownNotes.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.ownNotes.body")}</p>
          <p className="mt-2 text-sm text-muted">{t("memory.ownNotes.deleteAgent")}</p>
        </section>
        <section
          data-testid="memory-context-card"
          aria-label={t("memory.context.heading")}
          className="rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.context.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.context.body")}</p>
          <Link
            to="/search?scope=all"
            data-testid="memory-context-search"
            className="mt-2 inline-block text-sm underline"
          >
            {t("memory.context.searchLink")}
          </Link>
        </section>
      </div>
  )
}

/**
 * The always-on agent's own notes (#101). Only rendered when own-scoped rows
 * are loaded; legacy rows with no scope are unknown and never guessed into it.
 */
export function OwnNotesSection({ facts, nowMs }: { facts: MemoryFact[]; nowMs: number }) {
  const t = useT()
  return (
    <section data-testid="memory-own-notes" className="mt-8">
      <h2 className="text-sm font-semibold text-secondary">{t("memory.ownNotes.heading")}</h2>
      <p className="mt-1 text-sm text-muted">{t("memory.ownNotes.body")}</p>
      <div role="region" tabIndex={0} aria-label={t("memory.ownNotes.heading")} className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse text-start text-sm">
          <caption className="sr-only">{t("memory.ownNotes.heading")}</caption>
          <thead>
            <tr className="border-b border-subtle text-xs uppercase text-muted">
              <Th label={t("memory.col.id")} />
              <Th label={t("memory.col.topic")} />
              <Th label={t("memory.col.text")} />
              <Th label={t("memory.col.status")} />
            </tr>
          </thead>
          <tbody>
            {facts.map((fact) => (
              <tr key={fact.id} className="border-b border-subtle">
                <td className="break-words px-2 py-1 font-mono text-xs">{fact.id}</td>
                <td className="px-2 py-1">{fact.topic}</td>
                <td className="max-w-md px-2 py-1">{boundRawText(fact.text, 120)}</td>
                <td className="px-2 py-1">{statusLabel(t, effectiveStatus(fact, nowMs))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
