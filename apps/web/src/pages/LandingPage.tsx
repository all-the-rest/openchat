import { useCallback, useEffect, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { api } from "../api/client"
import { Composer } from "../chat/Composer"
import { CompletionPickers } from "../chat/CompletionPicker"
import { ConnectionNotice } from "../chat/ConnectionNotice"
import { NEW_DRAFT_KEY, clearDraft, readDraft, writeDraft } from "../chat/drafts"
import { formatAttachmentReferences, withAttachmentReferences } from "../chat/attachment-ref"
import { PendingShareFiles } from "../chat/PendingShareFiles"
import { useSessions } from "../chat/sessions"
import { ChatHero } from "../components/ChatHero"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import { FirstRunGate } from "../onboarding/FirstRunGate"
import { useOffline } from "../pwa/offline"
import {
  sharedDraftFromState,
  sharedErrorFromState,
  sharedFilesFromState,
  type ShareErrorCode,
} from "../pwa/share"
import { LandingSuggestions } from "./LandingSuggestions"

/** Every share failure the landing page can explain, keyed to a message. */
const SHARE_ERROR_KEYS = {
  too_large: "pwa.shareErrorTooLarge",
  too_many: "pwa.shareErrorTooMany",
  busy: "pwa.shareErrorBusy",
  invalid: "pwa.shareErrorInvalid",
  expired: "pwa.shareErrorExpired",
  failed: "pwa.shareErrorFailed",
} as const satisfies Record<ShareErrorCode, string>

export function LandingPage() {
  const t = useT()
  const navigate = useNavigate()
  const { create, sessions, loading: sessionsLoading, failed: sessionsFailed } = useSessions()
  // Offline disables the composer field itself (see Composer), so a
  // suggestion fill would land in a field the owner cannot edit or send
  // from (#103): suggestions go inert with it, on cached sessions too.
  const offline = useOffline()
  const [creating, setCreating] = useState(false)
  const [failure, setFailure] = useState<"create" | "files" | null>(null)
  // Suggestion fills (MV-05): only ever fills the landing draft via the
  // composer's fillRequest — it never creates a session or sends.
  // The Web Share Target (#86 text, #105 files) arrives the same way:
  // `SharePage` redirects here with the composed draft and/or pending files
  // in router state, the initial fillRequest below carries the text into the
  // composer, and the effect scrubs the state so a refresh keeps the
  // (persisted) draft instead of re-filling the share over later edits.
  const location = useLocation()
  const sharedDraftRef = useRef<string | null>(sharedDraftFromState(location.state))
  const sharedFilesRef = useRef<File[]>(sharedFilesFromState(location.state))
  const sharedErrorRef = useRef<ShareErrorCode | null>(sharedErrorFromState(location.state))
  // Shared files are held in memory as pending chips: never uploaded before
  // the owner sends. A claim is one-time, so a reload cannot bring them back.
  const [pendingFiles, setPendingFiles] = useState<File[]>(sharedFilesRef.current)
  const [failedFiles, setFailedFiles] = useState<readonly string[]>([])
  const [shareError, setShareError] = useState<ShareErrorCode | null>(sharedErrorRef.current)
  const [fillRequest, setFillRequest] = useState<{ text: string; nonce: number } | null>(() =>
    sharedDraftRef.current ? { text: sharedDraftRef.current, nonce: 1 } : null,
  )
  // Monotonic fill nonce source, independent of the (soon-cleared)
  // seed state below: the share seed consumes nonce 1, so suggestion
  // fills keep counting from there even after the seed is cleared to
  // null — reusing nonce 1 would collide with the composer's
  // already-applied guard and silently drop the suggestion.
  const fillNonceRef = useRef(sharedDraftRef.current ? 1 : 0)
  // Share-arrival announcement (#86/#105 a11y): set only by the scrub effect
  // below when a share actually seeded the draft or files — suggestion fills
  // go through `fillDraft` and never set it, so they stay silent. The region
  // renders empty from the first paint and the text lands in a later commit,
  // which is what makes assistive tech announce it.
  const [shareArrival, setShareArrival] = useState<"text" | "files" | null>(null)

  useEffect(() => {
    const shared = sharedDraftRef.current
    const files = sharedFilesRef.current
    const error = sharedErrorRef.current
    if (!shared && files.length === 0 && !error) return
    sharedDraftRef.current = null
    sharedFilesRef.current = []
    sharedErrorRef.current = null
    if (shared || files.length > 0) {
      setShareArrival(files.length > 0 ? "files" : "text")
      // Persist the seed before scrubbing (#103): if the first-run card is
      // already up the composer is unmounted and never consumed the seed,
      // so storage is the only copy a reload can find; when the gate opens
      // the composer reads it back (and the fill below applies the same
      // text). The ref guard makes the StrictMode double-effect a no-op.
      // Clearing the request itself is the gated probe's job (below), the
      // one mechanism for both producers.
      if (shared) writeDraft(NEW_DRAFT_KEY, shared)
    }
    navigate("/", { replace: true })
  }, [navigate])

  // Consume-once for every fill producer (#103): the probe inside
  // FirstRunGate unmounts exactly when the gated subtree (Composer +
  // suggestions) unmounts, and its cleanup clears that nonce — so a
  // remounted Composer (gate cycling children → card → children) gets
  // `null` and reads the persisted, possibly edited, draft instead of
  // having the stale fill re-applied over it. The nonce guard keeps a
  // superseding fill untouched. Seeding the Composer's guard from the
  // request instead was rejected: a fresh mount whose first prop is a
  // legitimate seed (share nonce 1) would seed-and-suppress that fill.
  const clearFillOnGateUnmount = useCallback((nonce: number) => {
    setFillRequest((current) => (current?.nonce === nonce ? null : current))
  }, [])

  const fillDraft = (text: string) => {
    // Defense in depth for the disabled state (#103): a fill cannot land
    // while a create is in flight (the settle below would otherwise clear
    // it) or while offline (the composer field is inert).
    if (creating || offline) return
    fillNonceRef.current += 1
    setFillRequest({ text, nonce: fillNonceRef.current })
  }

  const send = async (text: string) => {
    setCreating(true)
    setFailure(null)
    setFailedFiles([])
    let sessionID: string | null = null
    try {
      const session = await create()
      sessionID = session.id
      // Files shared through the PWA wait as pending chips; this is their
      // only upload path, and it runs because the owner pressed send.
      const stored: string[] = []
      const failedNames: string[] = []
      for (const file of pendingFiles) {
        try {
          stored.push((await api.uploadChatFile(session.id, file.name, file)).name)
        } catch {
          failedNames.push(file.name)
        }
      }
      if (failedNames.length > 0) {
        setFailedFiles(failedNames)
        setFailure("files")
        // The chat was only created to receive the files; keep the landing
        // state (draft + files) usable for a retry instead of stranding an
        // empty chat the owner never asked for.
        void api.deleteSession(session.id).catch(() => undefined)
        throw new Error("shared files failed to upload")
      }
      // The prompt now belongs to a real session; the landing draft is done.
      // Clear only the draft that was sent (#103): suggestions are inert
      // during the flight, but if a fill somehow landed in the stored draft
      // meanwhile it is newer text — keep it for the next landing visit
      // instead of silently wiping it here.
      if (readDraft(NEW_DRAFT_KEY).trim() === text.trim()) clearDraft(NEW_DRAFT_KEY)
      const prompt = text.trim()
        ? withAttachmentReferences(text, session.id, stored)
        : formatAttachmentReferences(session.id, stored)
      setPendingFiles([])
      navigate(`/c/${session.id}`, { state: { pendingPrompt: prompt } })
    } catch (error) {
      setFailure(sessionID ? "files" : "create")
      throw error
    } finally {
      setCreating(false)
    }
  }

  // A3: while a create is in flight the chips above are inert; their
  // aria-describedby points at the sr-only span below (existing
  // "Sending…" copy). Offline needs no copy of its own — the composer's
  // existing offline hint is the describedby target.
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[768px] flex-1 flex-col justify-center gap-6 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <ChatHero />

        {failure ? (
          <ErrorBanner
            message={t(failure === "files" ? "composer.sharedFilesFailed" : "session.createFailed")}
            onDismiss={() => setFailure(null)}
          />
        ) : null}

        {shareError ? (
          <ErrorBanner
            message={t(SHARE_ERROR_KEYS[shareError])}
            onDismiss={() => setShareError(null)}
          />
        ) : null}

        <ConnectionNotice />

        <CompletionPickers />

        <FirstRunGate>
          <Composer
            onSend={send}
            onStop={() => undefined}
            running={false}
            disabled={creating}
            draftKey={NEW_DRAFT_KEY}
            autoFocus
            fillRequest={fillRequest}
            canSendEmpty={pendingFiles.length > 0}
          />
          <PendingShareFiles
            files={pendingFiles}
            failed={failedFiles}
            onRemove={(index) => {
              setPendingFiles((current) => current.filter((_, at) => at !== index))
              setFailedFiles([])
            }}
          />
          <LandingSuggestions
            sessions={sessions}
            unavailable={sessionsLoading || sessionsFailed}
            onSelect={fillDraft}
            disabled={creating || offline}
            statusId={
              offline ? "offline-composer-hint" : creating ? "landing-creating-status" : undefined
            }
          />
          {creating && !offline ? (
            <span id="landing-creating-status" role="status" className="sr-only">
              {t("chat.statusSubmitting")}
            </span>
          ) : null}
          <GatedFillProbe nonce={fillRequest?.nonce ?? null} onUnmount={clearFillOnGateUnmount} />
        </FirstRunGate>

        <span
          role="status"
          aria-live="polite"
          data-testid="share-arrival-announcement"
          className="sr-only"
        >
          {shareArrival === "files"
            ? t("pwa.shareFilesFilled")
            : shareArrival === "text"
              ? t("pwa.shareFilled")
              : ""}
        </span>
      </div>
    </div>
  )
}

/**
 * Mounted only while the gated subtree is (inside `FirstRunGate`, beside
 * the Composer): its effect cleanup is the consume-once clear for the
 * fill nonce it last saw (#103). A nonce change first cleans up the old
 * registration, whose guarded clear leaves the superseding fill alone.
 */
function GatedFillProbe({
  nonce,
  onUnmount,
}: {
  nonce: number | null
  onUnmount(nonce: number): void
}) {
  useEffect(() => {
    if (nonce === null) return
    return () => onUnmount(nonce)
  }, [nonce, onUnmount])
  return null
}
