import { useEffect, useState, type CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
import { scopedStorage } from "../storage/scope"

/** The Chromium install prompt; absent on browsers that cannot install. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

const DISMISS_KEY = "openchat.installDismissed"
const STANDALONE_QUERY = "(display-mode: standalone)"

function readDismissed(): boolean {
  try {
    return scopedStorage.getItem(DISMISS_KEY) === "1"
  } catch {
    return false
  }
}

function rememberDismissed(): void {
  try {
    scopedStorage.setItem(DISMISS_KEY, "1")
  } catch {
    // Best effort: the hint stays dismissed for this page view regardless.
  }
}

/**
 * Exact island canvas height in points: 36 pt fine pointer (text-xs-line 16 pt +
 * 16 pt row padding + 4 pt slack) and 44 pt coarse pointer (matching the 44 pt
 * touch target). The island has no focusable nodes, so no focus-ring slack.
 */
export function installHintSeat(coarse: boolean): number {
  return coarse ? 44 : 36
}

/**
 * A dismissible hint shown only after a real `beforeinstallprompt` event. There
 * is no synthetic install button: unsupported browsers and standalone windows
 * render nothing. The browser owns the actual install UI via `event.prompt()`.
 *
 * The `sr-only` span keeps `t("install.hint")` as the sole accessible text and
 * the existing text queries; `openchat-install-hint` paints the visible hint in
 * an opaque, a11y-hidden mirror over that span.
 */
export function InstallHint() {
  const t = useT()
  const standalone =
    useMediaQuery(STANDALONE_QUERY) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  const coarse = useMediaQuery("(pointer: coarse)")
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null)
  const [dismissed, setDismissed] = useState(readDismissed)

  useEffect(() => {
    if (standalone) return
    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      // A deliberate dismissal is sticky; a later prompt event must not bring
      // the hint back unless the browser itself starts a new install flow.
      setPrompt(event as InstallPromptEvent)
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstall)
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall)
  }, [standalone])

  if (standalone || dismissed || !prompt) return null

  const dismiss = () => {
    rememberDismissed()
    setDismissed(true)
  }
  const install = () => {
    const current = prompt
    setPrompt(null)
    setDismissed(true)
    rememberDismissed()
    void current.prompt().then(() => current.userChoice).catch(() => {})
  }

  const hintText = t("install.hint")
  const seat = installHintSeat(coarse)
  const seatStyle = { "--install-hint-seat": `${seat}px` } as CSSProperties

  return (
    <div
      role="status"
      data-testid="install-hint"
      className="flex shrink-0 items-center gap-2 border-b border-subtle bg-elevated ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-xs"
    >
      <div className="relative min-w-0 flex-1" style={seatStyle}>
        <span className="sr-only">{hintText}</span>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-y-2 inset-x-0 flex items-center"
        >
          <RuneSurface
            island="openchat-install-hint"
            props={{ hintText, seat }}
            className="h-[var(--install-hint-seat)] w-full"
          />
        </div>
      </div>
      <button type="button" onClick={install} className="btn btn-primary btn-xs shrink-0 pointer-coarse:min-h-11">
        {t("install.install")}
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("install.dismiss")}
        data-testid="install-dismiss"
        className="btn btn-ghost btn-xs shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        ×
      </button>
    </div>
  )
}
