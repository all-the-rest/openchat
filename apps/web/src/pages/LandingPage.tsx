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

  useEffect(() => {
    if (!sharedDraftRef.current) return
    sharedDraftRef.current = null
    navigate("/", { replace: true })
  }, [navigate])

  const fillDraft = (text: string) =>
    setFillRequest((current) => ({ text, nonce: (current?.nonce ?? 0) + 1 }))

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
      </div>
    </div>
  )
}
