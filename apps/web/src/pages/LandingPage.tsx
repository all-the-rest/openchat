import { useEffect, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { Composer } from "../chat/Composer"
import { CompletionPickers } from "../chat/CompletionPicker"
import { ConnectionNotice } from "../chat/ConnectionNotice"
import { NEW_DRAFT_KEY, clearDraft } from "../chat/drafts"
import { useSessions } from "../chat/sessions"
import { ChatHero } from "../components/ChatHero"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import { FirstRunGate } from "../onboarding/FirstRunGate"
import { sharedDraftFromState } from "../pwa/share"
import { LandingSuggestions } from "./LandingSuggestions"

export function LandingPage() {
  const t = useT()
  const navigate = useNavigate()
  const { create, sessions, loading: sessionsLoading, failed: sessionsFailed } = useSessions()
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
    sharedDraftRef.current = null
    setShareArrived(true)
    // Consume the seed exactly once (#103 mechanism, share producer):
    // passive effects run child-before-parent, so the composer's fill
    // effect has already applied (and persisted) the seed by the time
    // this parent effect runs. Clearing nonce 1 here means a later
    // remount (e.g. the FirstRunGate cycling children → card →
    // children) receives null instead of re-applying the stale share
    // over the persisted, possibly edited, draft. The ref guard above
    // makes the StrictMode double-effect a no-op the second time, and
    // the nonce guard leaves any suggestion fill that somehow
    // replaced the seed first untouched. Residual: if the gate card
    // is already up at this first commit the composer never consumed
    // the seed, and a reload then loses the share (state already
    // scrubbed, nothing persisted) — tracked under #103, see doc49.
    setFillRequest((current) => (current?.nonce === 1 ? null : current))
    navigate("/", { replace: true })
  }, [navigate])

  const fillDraft = (text: string) => {
    fillNonceRef.current += 1
    setFillRequest({ text, nonce: fillNonceRef.current })
  }

  const send = async (text: string) => {
    setCreating(true)
    setFailed(false)
    try {
      const session = await create()
      // The prompt now belongs to a real session; the landing draft is done.
      clearDraft(NEW_DRAFT_KEY)
      navigate(`/c/${session.id}`, { state: { pendingPrompt: text } })
    } catch (error) {
      setFailed(true)
      throw error
    } finally {
      setCreating(false)
    }
  }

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
          />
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
