import type { MemoryFindRow } from "@openchat/contracts"
import { useEffect, useRef, useState, type CSSProperties } from "react"
import { request } from "../../api/transport"
import { useT } from "../../i18n/provider"
import { RuneSurface } from "../../rune/RuneSurface"
import { pruneReasonLabel } from "./memory-labels"
import { Th } from "./MemorySections"
import { scopedStorage } from "../../storage/scope"

/**
 * Prune preview, owner-confirmed apply and the weekly dry-run reminder
 * (#74/#102). The preview stays dry-run only; applying requires a second
 * inline confirmation, sends literal `confirm: true` (the server also
 * rejects anything else), never fakes success, and refreshes the facts on
 * completion. The reminder timestamp is browser-local state only.
 */
export const PRUNE_REMINDER_KEY = "openchat.memory.prunePreviewAt"
export const PRUNE_REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000

interface PrunePreviewResponse {
  candidates: MemoryFindRow[]
  candidatesTotal?: number
  truncated?: boolean
}

interface PruneApplyResponse {
  ok: boolean
  removed?: string[]
}

type PruneStatus = "idle" | "loading" | "ready" | "error"

export function pruneReminderDue(now = Date.now()): boolean {
  try {
    const raw = scopedStorage.getItem(PRUNE_REMINDER_KEY)
    if (raw === null) return true
    const savedAt = Number(raw)
    if (!Number.isFinite(savedAt)) return true
    return now - savedAt >= PRUNE_REMINDER_INTERVAL_MS
  } catch {
    return true
  }
}

export function rememberPrunePreview(now = Date.now()): void {
  try {
    scopedStorage.setItem(PRUNE_REMINDER_KEY, String(now))
  } catch { /* local browser state only */ }
}

// Conservative code-point columns for the narrowest 262 pt copy column
// (320 px viewport − 32 pt `MemoryPage` `px-4` − 2 pt section border − 24 pt
// `p-3`). Mirrored in `memory_prune_copy.rs`: 18 cols = 14.56 pt, wider than
// one 10.5 pt em at 14 px `text-sm`, leaving margin for wide CJK and emoji.
const COPY_COLUMNS = 18
const COPY_LINE = 20 // --text-sm--line-height: 1.25rem
const NOTE_MARGIN = 4 // mt-1
const REMINDER_MARGIN = 8 // mt-2
export const MEMORY_PRUNE_COPY_MIN_SEAT = 24
export const MEMORY_PRUNE_COPY_MAX_SEAT = 460

/** Exact canvas height mirrored by `host_seat` in `memory_prune_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function memoryPruneCopySeat(
  headingText: string,
  noteText: string,
  reminderText: string | null,
): number | null {
  const lines = (text: string) => Math.max(1, Math.ceil([...text].length / COPY_COLUMNS))
  let required = COPY_LINE * lines(headingText) + NOTE_MARGIN + COPY_LINE * lines(noteText)
  if (reminderText !== null) required += REMINDER_MARGIN + COPY_LINE * lines(reminderText)
  return required > MEMORY_PRUNE_COPY_MAX_SEAT ? null : Math.max(MEMORY_PRUNE_COPY_MIN_SEAT, required)
}

export function MemoryPruneSection({ onApplied }: { onApplied: () => void }) {
  const t = useT()
  const [pruneStatus, setPruneStatus] = useState<PruneStatus>("idle")
  const [candidates, setCandidates] = useState<MemoryFindRow[]>([])
  const [pruneTotal, setPruneTotal] = useState(0)
  const [pruneTruncated, setPruneTruncated] = useState(false)
  const [pruneMessage, setPruneMessage] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [applyBusy, setApplyBusy] = useState(false)
  const [applyError, setApplyError] = useState("")
  const [appliedCount, setAppliedCount] = useState<number | null>(null)
  const [reminderDue, setReminderDue] = useState(() => pruneReminderDue())
  const previewButtonRef = useRef<HTMLButtonElement | null>(null)
  const pruneStatusRef = useRef<HTMLParagraphElement | null>(null)
  const applyButtonRef = useRef<HTMLButtonElement | null>(null)
  const applyConfirmRef = useRef<HTMLButtonElement | null>(null)
  const pruneParked = useRef(false)
  const applyDone = useRef(false)
  const restoreApplyFocus = useRef(false)

  // Prune settle: announce the outcome in the always-mounted status region
  // and restore focus to the Preview button when it was parked/displaced.
  useEffect(() => {
    if (!pruneParked.current) return
    if (pruneStatus !== "ready" && pruneStatus !== "error") return
    pruneParked.current = false
    setPruneMessage(
      pruneStatus === "error"
        ? t("memory.prune.failed")
        : pruneTotal === 0
          ? t("memory.prune.empty")
          : t("memory.prune.announced", { count: pruneTotal }),
    )
    const active = document.activeElement
    if (active === pruneStatusRef.current || active === document.body || active === null) {
      previewButtonRef.current?.focus()
    }
  }, [pruneStatus, pruneTotal, t])

  useEffect(() => {
    if (!confirming) return
    applyConfirmRef.current?.focus()
  }, [confirming])

  useEffect(() => {
    if (!applyDone.current || applyBusy) return
    applyDone.current = false
    const active = document.activeElement
    if (active === document.body || active === null) previewButtonRef.current?.focus()
  }, [applyBusy, confirming])

  useEffect(() => {
    if (confirming || !restoreApplyFocus.current) return
    restoreApplyFocus.current = false
    applyButtonRef.current?.focus()
  }, [confirming])

  const previewPrune = async () => {
    if (pruneStatus === "loading" || applyBusy) return
    setPruneStatus("loading")
    setConfirming(false)
    setApplyError("")
    setAppliedCount(null)
    pruneParked.current = true
    pruneStatusRef.current?.focus()
    try {
      const response = await request<PrunePreviewResponse>("/api/memory/prune-preview", {
        method: "POST",
        body: JSON.stringify({ superseded: true }),
      })
      setCandidates(response.candidates ?? [])
      setPruneTotal(response.candidatesTotal ?? (response.candidates?.length ?? 0))
      setPruneTruncated(response.truncated ?? false)
      rememberPrunePreview()
      setReminderDue(false)
      setPruneStatus("ready")
    } catch {
      setPruneStatus("error")
    }
  }

  const cancelApply = () => {
    if (applyBusy) return
    restoreApplyFocus.current = true
    setConfirming(false)
    setApplyError("")
  }

  const applyPrune = async () => {
    if (applyBusy) return
    setApplyBusy(true)
    setApplyError("")
    try {
      const response = await request<PruneApplyResponse>("/api/memory/prune", {
        method: "POST",
        body: JSON.stringify({ confirm: true, superseded: true }),
      })
      const removed = response.removed?.length ?? 0
      setAppliedCount(removed)
      setCandidates([])
      setPruneTotal(0)
      setPruneTruncated(false)
      setPruneStatus("ready")
      setConfirming(false)
      setPruneMessage(t("memory.prune.applied", { count: removed }))
      applyDone.current = true
      onApplied()
    } catch {
      const failure = t("memory.prune.applyFailed")
      setApplyError(failure)
      setPruneMessage(failure)
    } finally {
      setApplyBusy(false)
    }
  }

  const showApplyButton = pruneStatus === "ready" && candidates.length > 0 && !confirming
  const headingText = t("memory.prune.heading")
  const noteText = t("memory.prune.note")
  const reminderText = reminderDue ? t("memory.prune.reminder") : null
  const seat = memoryPruneCopySeat(headingText, noteText, reminderText)
  const seatStyle = { "--memory-prune-copy-seat": `${seat ?? 0}px` } as CSSProperties
  return (
    <section data-testid="memory-prune" className="mt-8 rounded-row border border-subtle p-3">
      <div
        className={seat === null ? "" : "relative min-h-[var(--memory-prune-copy-seat)]"}
        style={seatStyle}
      >
        <h2 className="break-words text-sm font-semibold text-secondary">{headingText}</h2>
        <p className="mt-1 break-words text-sm text-muted">{noteText}</p>
        {reminderText === null ? null : (
          <p data-testid="memory-prune-reminder" className="mt-2 break-words text-sm text-secondary">
            {reminderText}
          </p>
        )}
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--memory-prune-copy-seat)]"
          >
            <RuneSurface
              island="openchat-memory-prune-copy"
              props={{ headingText, noteText, reminderText, seat }}
              className="h-[var(--memory-prune-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
      <p
        ref={pruneStatusRef}
        role="status"
        aria-live="polite"
        tabIndex={-1}
        data-testid="memory-prune-status"
        className="sr-only"
      >
        {pruneMessage}
      </p>
      <button
        ref={previewButtonRef}
        type="button"
        data-testid="memory-prune-preview"
        onClick={() => void previewPrune()}
        disabled={pruneStatus === "loading" || applyBusy}
        className="btn btn-outline btn-sm pointer-coarse:min-h-11 mt-2"
      >
        {t("memory.prune.preview")}
      </button>
      {showApplyButton ? (
        <button
          ref={applyButtonRef}
          type="button"
          data-testid="memory-prune-apply"
          onClick={() => { setConfirming(true); setApplyError("") }}
          disabled={applyBusy}
          className="btn btn-outline btn-sm pointer-coarse:min-h-11 mt-2 ms-2"
        >
          {t("memory.prune.apply")}
        </button>
      ) : null}
      {confirming ? (
        <div
          data-testid="memory-prune-apply-panel"
          className="mt-3 rounded-row border border-subtle p-2"
        >
          <p className="text-sm text-secondary">
            {t("memory.prune.applyWarning", { count: pruneTotal })}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              ref={applyConfirmRef}
              type="button"
              data-testid="memory-prune-apply-confirm"
              onClick={() => void applyPrune()}
              disabled={applyBusy}
              className="btn btn-error btn-sm pointer-coarse:min-h-11"
            >
              {t("memory.prune.applyConfirm")}
            </button>
            <button
              type="button"
              data-testid="memory-prune-apply-cancel"
              onClick={cancelApply}
              disabled={applyBusy}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("memory.prune.applyCancel")}
            </button>
          </div>
          {applyError ? (
            <p className="mt-2 text-sm text-error">{applyError}</p>
          ) : null}
        </div>
      ) : null}
      {pruneStatus === "error" ? (
        // Visible text only: the sr-only status region above already carries
        // the same message as the single live announcement.
        <p className="mt-2 text-sm text-error">{t("memory.prune.failed")}</p>
      ) : pruneStatus === "ready" ? (
        appliedCount !== null ? (
          <p data-testid="memory-prune-result" className="mt-2 text-sm text-secondary">
            {t("memory.prune.applied", { count: appliedCount })}
          </p>
        ) : candidates.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t("memory.prune.empty")}</p>
        ) : (
          <>
            {pruneTruncated ? (
              <p data-testid="memory-prune-showing" className="mt-2 text-xs text-muted">
                {t("memory.prune.showing", { shown: candidates.length, total: pruneTotal })}
              </p>
            ) : null}
            <div
              role="region"
              tabIndex={0}
              aria-label={t("memory.prune.heading")}
              className="mt-3 overflow-x-auto"
            >
              <table className="w-full border-collapse text-start text-sm">
                <caption className="sr-only">{t("memory.prune.heading")}</caption>
                <thead>
                  <tr className="border-b border-subtle text-start text-xs uppercase text-muted">
                    <Th label={t("memory.col.id")} />
                    <Th label={t("memory.col.topic")} />
                    <Th label={t("memory.audit.reason")} />
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((candidate) => (
                    <tr
                      key={candidate.id}
                      data-testid="memory-prune-candidate"
                      className="border-b border-subtle"
                    >
                      <td className="break-words px-2 py-1 font-mono text-xs">{candidate.id}</td>
                      <td className="px-2 py-1">{candidate.topic}</td>
                      <td className="px-2 py-1">{pruneReasonLabel(t, candidate.reason)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}
    </section>
  )
}
