import { useCallback, useEffect, useRef, useState } from "react"
import { shareApi, type ShareApi } from "../api/share"
import { useT } from "../i18n/provider"

type Client = Pick<ShareApi, "shareStatus" | "createShare" | "revokeShare">

type Phase = "loading" | "idle" | "active" | "failed"

const ACTION = "btn btn-ghost btn-sm min-h-11 lg:min-h-0 pointer-coarse:min-h-11"
const PRIMARY = "btn btn-primary btn-sm min-h-11 lg:min-h-0 pointer-coarse:min-h-11"

/** A share glyph kept local: the shared icon file is at its length budget. */
function ShareIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  )
}

/**
 * Share-link control of one chat (#58): mints an expiring public link, shows
 * it once, and revokes or rotates it. The BFF owns expiry and revocation; the
 * panel only mirrors the answer.
 */
export function ShareChatButton({
  sessionID,
  client = shareApi,
}: {
  sessionID: string
  client?: Client
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<Phase>("loading")
  const [active, setActive] = useState<{ id: string; expiresAt: number } | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setPhase("loading")
    try {
      const status = await client.shareStatus(sessionID)
      setActive(status.share ? { id: status.share.id, expiresAt: status.share.expiresAt } : null)
      setPhase(status.share ? "active" : "idle")
    } catch {
      setPhase("failed")
    }
  }, [client, sessionID])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  const create = async () => {
    setBusy(true)
    setCopied(false)
    try {
      const link = await client.createShare(sessionID)
      setActive({ id: link.id, expiresAt: link.expiresAt })
      setUrl(`${window.location.origin}${link.url}`)
      setPhase("active")
    } catch {
      setPhase("failed")
    } finally {
      setBusy(false)
    }
  }

  const revoke = async () => {
    if (!active) return
    setBusy(true)
    try {
      await client.revokeShare(active.id)
      setActive(null)
      setUrl(null)
      setPhase("idle")
    } catch {
      setPhase("failed")
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const date = (epoch: number) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(epoch)

  return (
    <div className="relative">
      <button
        type="button"
        ref={triggerRef}
        data-testid="share-chat"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("share.trigger")}
        title={t("share.trigger")}
        onClick={() => setOpen((value) => !value)}
        className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        <ShareIcon className="size-4" />
      </button>

      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t("share.panelLabel")}
          data-testid="share-chat-panel"
          className="absolute end-0 top-full z-50 mt-1 w-80 rounded-row border border-subtle bg-elevated p-3 shadow-lg"
        >
          {phase === "loading" ? (
            <p className="text-sm text-secondary">{t("share.loading")}</p>
          ) : phase === "failed" ? (
            <div className="flex flex-col gap-2" data-testid="share-chat-failed">
              <p className="text-sm text-error">{t("share.actionFailed")}</p>
              <button type="button" className={ACTION} onClick={() => void load()}>
                {t("share.retry")}
              </button>
            </div>
          ) : phase === "idle" ? (
            <div className="flex flex-col gap-2" data-testid="share-chat-idle">
              <p className="text-sm text-secondary">{t("share.noLink")}</p>
              <button
                type="button"
                className={PRIMARY}
                disabled={busy}
                aria-busy={busy}
                onClick={() => void create()}
              >
                {t("share.create")}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2" data-testid="share-chat-active">
              <p className="text-sm text-secondary">
                {t("share.activeUntil", { date: date(active?.expiresAt ?? 0) })}
              </p>
              {url ? (
                <>
                  <label className="text-xs text-secondary" htmlFor="share-chat-url">
                    {t("share.urlLabel")}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="share-chat-url"
                      data-testid="share-chat-url"
                      readOnly
                      value={url}
                      className="input input-bordered input-sm min-h-11 w-full lg:min-h-0"
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <button type="button" className={ACTION} onClick={() => void copy()}>
                      {t(copied ? "share.copied" : "share.copy")}
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-secondary">{t("share.urlOnce")}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ACTION} disabled={busy} onClick={() => void create()}>
                  {t("share.rotate")}
                </button>
                <button
                  type="button"
                  className={ACTION}
                  disabled={busy}
                  aria-busy={busy}
                  data-testid="share-chat-revoke"
                  onClick={() => void revoke()}
                >
                  {t("share.revoke")}
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
