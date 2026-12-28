import { api } from "../api/client"
import { isLocale, translate, type Locale, type MessageKey } from "../i18n"

/**
 * JS-owned one-time invite reveal for the Rune bridge (#165): the island only
 * ever sends closed intents (`create`/`copy`/`dismiss` with a generation, plus
 * the locale on `create`) and receives closed outcomes. The revealed invite
 * URL is a credential: it lives only in this closure and in the readonly
 * overlay input — never storage, logs, or island props — and creating never
 * auto-copies. A new create clears the prior invite and its DOM synchronously;
 * generation + epoch guards drop any token that resolves after a newer create
 * or a matching dismiss superseded it.
 */
export type InviteIntent =
  | { action: "create"; generation: number; locale: Locale }
  | { action: "copy"; generation: number }
  | { action: "dismiss"; generation: number }

export type InviteOutcome = "created" | "copied" | "create-failed" | "copy-failed" | "no-invite"

export interface InviteDependencies {
  /** Mints a one-time invite; defaults to the BFF `api.createInvite`. */
  createInvite?: () => Promise<{ token: string }>
  /** Base for the accept URL, without a trailing slash; defaults to `window.location.origin`. */
  origin?: string | (() => string)
  /** Clipboard sink; defaults to `navigator.clipboard`. */
  clipboard?: { writeText(text: string): Promise<void> }
  /**
   * Host-owned element the overlay renders into; defaults to `document.body`.
   * Pass `null` to run headless (state + clipboard only, no DOM).
   */
  root?: HTMLElement | null
  /** Locale-pinned strings; defaults to the app i18n catalogs. */
  translate?: (locale: Locale, key: MessageKey) => string
}

export interface InviteService {
  handle(intent: InviteIntent): Promise<InviteOutcome>
}

interface Overlay {
  live: HTMLElement
  reveal: HTMLElement
  notice: HTMLElement
  input: HTMLInputElement
  copyButton: HTMLButtonElement
  error: HTMLElement
}

interface CreateFlight {
  generation: number
  epoch: number
  promise: Promise<InviteOutcome>
}

interface CopyFlight {
  generation: number
  epoch: number
  promise: Promise<InviteOutcome>
}

const SR_ONLY =
  "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;"
const NOTICE_CSS =
  "background:#fff7e6;border:1px solid #e5a100;color:#7a5200;padding:8px 12px;border-radius:8px;font-size:12px;line-height:1.4;"
const INPUT_CSS =
  "flex:1 1 auto;min-width:0;font-family:monospace;font-size:13px;padding:8px 10px;border:1px solid #c9c9c9;border-right:none;border-radius:8px 0 0 8px;background:#fff;color:#111;"
const BUTTON_CSS =
  "flex:0 0 auto;padding:8px 14px;border:1px solid #c9c9c9;border-radius:0 8px 8px 0;background:#111827;color:#fff;font-size:14px;cursor:pointer;"
const ERROR_CSS = "margin:8px 0 0;color:#b91c1c;font-size:14px;line-height:1.4;"

/** Lenient shape check: unknown actions and unusable generations never touch state. */
function parseIntent(value: unknown): InviteIntent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const { action, generation } = value as { action?: unknown; generation?: unknown }
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) {
    return null
  }
  if (action === "copy") return { action, generation }
  if (action === "dismiss") return { action, generation }
  if (action === "create") {
    const rawLocale = (value as { locale?: unknown }).locale
    return { action, generation, locale: isLocale(rawLocale) ? rawLocale : "en" }
  }
  return null
}

/** Creates the invite service used by one bridge host; injectable for tests. */
export function createInviteService(deps: InviteDependencies = {}): InviteService {
  const createInvite = deps.createInvite ?? api.createInvite
  const writeClipboard: { writeText(text: string): Promise<void> } = deps.clipboard ?? {
    writeText: (text: string) => navigator.clipboard.writeText(text),
  }
  const t = deps.translate ?? translate

  // The invite URL is the only credential this closure ever holds. The raw
  // token exists only as a local while the URL is built, then is dropped.
  let inviteUrl: string | null = null
  let ownedGeneration: number | null = null
  // Bumped on every clear/failure so a pending operation captured under an
  // older epoch is stale even if its generation number is later reused.
  let epoch = 0
  let copied = false
  let locale: Locale = "en"
  let createInFlight: CreateFlight | null = null
  let copyInFlight: CopyFlight | null = null
  let overlay: Overlay | null = null

  function renderRoot(): HTMLElement | null {
    if (deps.root !== undefined) return deps.root
    return typeof document !== "undefined" ? document.body : null
  }

  function resolveOrigin(): string {
    const injected = typeof deps.origin === "function" ? deps.origin() : deps.origin
    const raw = injected ?? (typeof window !== "undefined" ? window.location.origin : "")
    return raw.replace(/\/+$/u, "")
  }

  function ensureOverlay(): Overlay | null {
    if (overlay) return overlay
    const rootEl = renderRoot()
    if (!rootEl) return null
    const doc = rootEl.ownerDocument
    if (!doc) return null

    const live = doc.createElement("span")
    live.setAttribute("role", "status")
    live.setAttribute("aria-live", "polite")
    live.setAttribute("data-testid", "invite-live")
    live.style.cssText = SR_ONLY

    const reveal = doc.createElement("div")
    reveal.setAttribute("data-testid", "invite-reveal")
    reveal.style.cssText = "margin-top:12px;"

    const notice = doc.createElement("div")
    notice.style.cssText = NOTICE_CSS

    const row = doc.createElement("div")
    row.style.cssText = "display:flex;width:100%;margin-top:8px;"

    const input = doc.createElement("input")
    input.type = "text"
    input.readOnly = true
    input.setAttribute("data-testid", "invite-url")
    input.setAttribute("autocomplete", "off")
    input.style.cssText = INPUT_CSS
    input.addEventListener("focus", () => input.select())

    const copyButton = doc.createElement("button")
    copyButton.type = "button"
    copyButton.setAttribute("data-testid", "invite-copy")
    copyButton.style.cssText = BUTTON_CSS
    copyButton.addEventListener("click", () => {
      if (ownedGeneration === null) return
      void handleIntent({ action: "copy", generation: ownedGeneration })
    })

    row.append(input, copyButton)
    reveal.append(notice, row)

    const error = doc.createElement("p")
    error.setAttribute("role", "alert")
    error.setAttribute("data-testid", "invite-error")
    error.style.cssText = ERROR_CSS
    error.style.display = "none"

    // The live region mounts before every other overlay node, ahead of any
    // announcement text, and is never unmounted for the service lifetime.
    // The host also runs alongside React. Mount Rune controls only while revealing.
    rootEl.append(live, error)
    overlay = { live, reveal, notice, input, copyButton, error }
    return overlay
  }

  function showError(message: string): void {
    const els = ensureOverlay()
    if (!els) return
    els.error.textContent = message
    els.error.style.display = ""
  }

  function clearError(): void {
    if (!overlay) return
    overlay.error.textContent = ""
    overlay.error.style.display = "none"
  }

  function clearDom(): void {
    const els = ensureOverlay()
    if (!els) return
    els.reveal.remove()
    els.input.value = ""
    els.live.textContent = ""
    clearError()
  }

  /** Drops the held invite, revokes pending operations, and clears the overlay. */
  function clearInvite(): void {
    inviteUrl = null
    ownedGeneration = null
    copied = false
    epoch += 1
    clearDom()
  }

  function isStale(myEpoch: number, generation: number): boolean {
    return epoch !== myEpoch || ownedGeneration !== generation
  }

  function renderReveal(): void {
    const els = ensureOverlay()
    if (!els || inviteUrl === null) return
    els.notice.textContent = t(locale, "invites.revealNotice")
    els.input.setAttribute("aria-label", t(locale, "invites.revealTitle"))
    els.input.value = inviteUrl
    els.copyButton.textContent = t(locale, copied ? "invites.copied" : "invites.copy")
    els.live.textContent = t(locale, copied ? "invites.copied" : "invites.revealNotice")
    els.error.before(els.reveal)
    clearError()
    els.input.focus()
    els.input.select()
  }

  function renderCopied(): void {
    const els = ensureOverlay()
    if (!els) return
    els.copyButton.textContent = t(locale, "invites.copied")
    els.live.textContent = t(locale, "invites.copied")
    clearError()
  }

  function renderCopyFailed(): void {
    const els = ensureOverlay()
    if (!els) return
    els.copyButton.textContent = t(locale, "invites.copy")
    els.live.textContent = t(locale, "invites.revealNotice")
    showError(t(locale, "invites.copyFailed"))
  }

  function failCreate(): InviteOutcome {
    inviteUrl = null
    ownedGeneration = null
    copied = false
    epoch += 1
    showError(t(locale, "invites.createFailed"))
    return "create-failed"
  }

  function startCreate(
    intent: Extract<InviteIntent, { action: "create" }>,
  ): Promise<InviteOutcome> {
    // Single-flight: a duplicate create for the still-live in-flight
    // generation shares the one request instead of minting a second invite.
    // A flight revoked by dismiss/newer create (epoch mismatch) never joins.
    if (
      createInFlight &&
      createInFlight.generation === intent.generation &&
      createInFlight.epoch === epoch
    ) {
      return createInFlight.promise
    }
    // A new create replaces any revealed invite immediately, before awaiting.
    clearInvite()
    ownedGeneration = intent.generation
    locale = intent.locale
    const myEpoch = epoch

    const promise = (async (): Promise<InviteOutcome> => {
      try {
        const response = await createInvite()
        const token =
          response && typeof response === "object" ? response.token : undefined
        if (typeof token !== "string" || !token) {
          return isStale(myEpoch, intent.generation) ? "no-invite" : failCreate()
        }
        // Superseded by a newer create or revoked by dismiss: drop the token.
        if (isStale(myEpoch, intent.generation)) return "no-invite"
        inviteUrl = `${resolveOrigin()}/accept-invite#token=${encodeURIComponent(token)}`
        copied = false
        renderReveal()
        return "created"
      } catch {
        return isStale(myEpoch, intent.generation) ? "no-invite" : failCreate()
      } finally {
        if (
          createInFlight &&
          createInFlight.epoch === myEpoch &&
          createInFlight.generation === intent.generation
        ) {
          createInFlight = null
        }
      }
    })()
    createInFlight = { generation: intent.generation, epoch: myEpoch, promise }
    return promise
  }

  function startCopy(
    intent: Extract<InviteIntent, { action: "copy" }>,
  ): Promise<InviteOutcome> {
    if (!inviteUrl || ownedGeneration !== intent.generation) {
      return Promise.resolve("no-invite")
    }
    // Coalesced: concurrent copies for the still-live held invite share one
    // write. A flight from a cleared invite (epoch mismatch) never joins.
    if (
      copyInFlight &&
      copyInFlight.generation === intent.generation &&
      copyInFlight.epoch === epoch
    ) {
      return copyInFlight.promise
    }
    const url = inviteUrl
    const myEpoch = epoch

    const promise = (async (): Promise<InviteOutcome> => {
      try {
        await writeClipboard.writeText(url)
        // Cleared or replaced while writing: the (already written) copy must
        // not update the overlay, and the caller no longer owns an invite.
        if (isStale(myEpoch, intent.generation) || inviteUrl !== url) return "no-invite"
        copied = true
        renderCopied()
        return "copied"
      } catch {
        if (isStale(myEpoch, intent.generation) || inviteUrl !== url) return "no-invite"
        copied = false
        renderCopyFailed()
        return "copy-failed"
      } finally {
        if (
          copyInFlight &&
          copyInFlight.epoch === myEpoch &&
          copyInFlight.generation === intent.generation
        ) {
          copyInFlight = null
        }
      }
    })()
    copyInFlight = { generation: intent.generation, epoch: myEpoch, promise }
    return promise
  }

  function dismiss(
    intent: Extract<InviteIntent, { action: "dismiss" }>,
  ): Promise<InviteOutcome> {
    // Only the owning generation clears; a stale dismiss leaves a newer
    // invite untouched. Either way the caller ends with no invite.
    if (ownedGeneration === intent.generation) clearInvite()
    return Promise.resolve("no-invite")
  }

  async function handleIntent(intent: InviteIntent): Promise<InviteOutcome> {
    const parsed = parseIntent(intent)
    if (!parsed) {
      const action = (intent as { action?: unknown } | null)?.action
      return action === "create" ? "create-failed" : "no-invite"
    }
    switch (parsed.action) {
      case "create":
        return startCreate(parsed)
      case "copy":
        return startCopy(parsed)
      case "dismiss":
        return dismiss(parsed)
    }
  }

  // Mount the overlay (live region first) ahead of the first announcement.
  ensureOverlay()

  return { handle: handleIntent }
}
