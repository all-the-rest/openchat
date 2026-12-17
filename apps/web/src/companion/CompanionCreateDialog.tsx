import type { AgentInfo, Companion } from "@openchat/contracts"
import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { ApiError, api } from "../api/client"
import { useT } from "../i18n/provider"
import { useCompanions } from "./useCompanions"

/** Bounds mirror `companionCreateSchema` so the form never sends an invalid name. */
const NAME_MAX = 80

/**
 * Centred create modal. Nothing is added to the sidebar until the BFF answers:
 * the shared store re-reads the list after a successful create.
 */
export function CompanionCreateDialog({
  onClose,
  onCreated,
}: {
  onClose(): void
  onCreated?: (companion: Companion) => void
}) {
  const t = useT()
  const { create } = useCompanions()
  const titleID = useId()
  const nameID = useId()
  const agentID = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const [name, setName] = useState("")
  const [agent, setAgent] = useState("")
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [agentsState, setAgentsState] = useState<"loading" | "ready" | "failed">("loading")
  const [pending, setPending] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    nameRef.current?.focus()
    let active = true
    api.agents()
      .then((list) => {
        if (!active) return
        setAgents(list)
        setAgentsState("ready")
      })
      .catch(() => {
        if (active) setAgentsState("failed")
      })
    return () => {
      active = false
      returnFocus.current?.focus()
    }
  }, [])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setNameError(t("companion.create.nameRequired"))
      return
    }
    if (trimmed.length > NAME_MAX) {
      setNameError(t("companion.create.nameTooLong"))
      return
    }
    setNameError(null)
    setError(null)
    setPending(true)
    try {
      const companion = await create({
        displayName: trimmed,
        ...(agent ? { agentID: agent } : {}),
      })
      onCreated?.(companion)
      onClose()
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === "companion_limit"
          ? t("companion.create.limitReached")
          : t("companion.create.failed"),
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleID}
        data-testid="companion-create-dialog"
        className="w-full max-w-sm rounded-card border border-subtle bg-surface p-5 shadow-lg"
      >
        <h2 id={titleID} className="mb-4 text-lg font-semibold">
          {t("companion.create.title")}
        </h2>
        <form onSubmit={(event) => void submit(event)} noValidate>
          <label htmlFor={nameID} className="block text-sm font-medium">
            {t("companion.create.nameLabel")}
          </label>
          <input
            ref={nameRef}
            id={nameID}
            data-testid="companion-create-name"
            type="text"
            maxLength={NAME_MAX}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              if (nameError) setNameError(null)
            }}
            placeholder={t("companion.create.namePlaceholder")}
            className="mt-1 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
          />
          {nameError ? (
            <p role="alert" data-testid="companion-create-name-error" className="mt-1 text-xs text-error">
              {nameError}
            </p>
          ) : null}

          <label htmlFor={agentID} className="mt-4 block text-sm font-medium">
            {t("companion.create.agentLabel")}
          </label>
          <select
            id={agentID}
            data-testid="companion-create-agent"
            value={agent}
            disabled={agentsState !== "ready"}
            onChange={(event) => setAgent(event.target.value)}
            className="mt-1 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
          >
            <option value="">{t("companion.create.agentDefault")}</option>
            {agentsState === "loading" ? (
              <option value="" disabled>{t("companion.create.agentLoading")}</option>
            ) : null}
            {agents.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          {agentsState === "failed" ? (
            <p className="mt-1 text-xs text-muted">{t("companion.create.agentFailed")}</p>
          ) : null}

          {error ? (
            <p role="alert" data-testid="companion-create-error" className="mt-4 text-sm text-error">
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.create.cancel")}
            </button>
            <button
              type="submit"
              data-testid="companion-create-submit"
              disabled={pending}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {pending ? t("companion.create.submitting") : t("companion.create.submit")}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
