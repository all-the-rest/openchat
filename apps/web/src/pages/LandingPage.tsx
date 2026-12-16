import { useCallback, useEffect, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Composer } from "../chat/Composer"
import { CompletionPickers } from "../chat/CompletionPicker"
import { ConnectionNotice } from "../chat/ConnectionNotice"
import { NEW_DRAFT_KEY, clearDraft, readDraft, writeDraft } from "../chat/drafts"
import { useSessions } from "../chat/sessions"
import { ChatHero } from "../components/ChatHero"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import { FirstRunGate } from "../onboarding/FirstRunGate"
import { useOffline } from "../pwa/offline"
import { sharedDraftFromState } from "../pwa/share"
import { LandingSuggestions } from "./LandingSuggestions"

export function LandingPage() {
  const t = useT()
  const navigate = useNavigate()
  const { create, sessions, loading: sessionsLoading, failed: sessionsFailed } = useSessions()
  // Offline disables the composer field itself (see Composer), so a
  // suggestion fill would land in a field the owner cannot edit or send
  // from (#103): suggestions go inert with it, on cached sessions too.
  const offline = useOffline()
  const [creating, setCreating] = useState(false)
  const [failed, setFailed] = useState(false)
  // Suggestion fills (MV-05): only ever fills the landing draft via the
  // composer's fillRequest — it never creates a session or sends.
  // The Web Share Target (#86) arrives the same way: `SharePage`
  // redirects here with the composed draft in router state, the initial
  // fillRequest below carries it into the composer, and the effect
  // scrubs the state so a refresh keeps the (persisted) draft instead of
  // re-filling the share over later edits.
  const location = useLocation()
  const sharedDraftRef = useRef<string | null>(sharedDraftFromState(location.state))
  const [fillRequest, setFillRequest] = useState<{ text: string; nonce: number } | null>(() =>
    sharedDraftRef.current ? { text: sharedDraftRef.current, nonce: 1 } : null,
  )
  // Monotonic fill nonce source, independent of the (soon-cleared)
  // seed state below: the share seed consumes nonce 1, so suggestion
  // fills keep counting from there even after the seed is cleared to
  // null — reusing nonce 1 would collide with the composer's
  // already-applied guard and silently drop the suggestion.
  const fillNonceRef = useRef(sharedDraftRef.current ? 1 : 0)
  // Share-arrival announcement (#86 a11y): set only by the scrub effect
  // below when a share actually seeded the draft — suggestion fills go
  // through `fillDraft` and never set it, so they stay silent. The
  // region renders empty from the first paint and the text lands in a
  // later commit, which is what makes assistive tech announce it; the
  // caret/focus behaviour of the fill itself is unchanged.
  const [shareArrived, setShareArrived] = useState(false)

  useEffect(() => {
    if (!sharedDraftRef.current) return
    const shared = sharedDraftRef.current
    sharedDraftRef.current = null
    setShareArrived(true)
    // Persist the seed before scrubbing (#103): if the first-run card is
    // already up the composer is unmounted and never consumed the seed,
    // so storage is the only copy a reload can find; when the gate opens
    // the composer reads it back (and the fill below applies the same
    // text). The ref guard makes the StrictMode double-effect a no-op.
    // Clearing the request itself is the gated probe's job (below), the
    // one mechanism for both producers.
    writeDraft(NEW_DRAFT_KEY, shared)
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
    setFailed(false)
    try {
      const session = await create()
      // The prompt now belongs to a real session; the landing draft is done.
      // Clear only the draft that was sent (#103): suggestions are inert
      // during the flight, but if a fill somehow landed in the stored draft
      // meanwhile it is newer text — keep it for the next landing visit
      // instead of silently wiping it here.
      if (readDraft(NEW_DRAFT_KEY).trim() === text.trim()) clearDraft(NEW_DRAFT_KEY)
      navigate(`/c/${session.id}`, { state: { pendingPrompt: text } })
    } catch (error) {
      setFailed(true)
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

        {failed ? (
          <ErrorBanner message={t("session.createFailed")} onDismiss={() => setFailed(false)} />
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
          {shareArrived ? t("pwa.shareFilled") : ""}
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
