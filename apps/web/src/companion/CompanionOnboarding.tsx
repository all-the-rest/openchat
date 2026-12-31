import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import { createPortal } from "react-dom"
import { Link, useNavigate } from "react-router-dom"
import { CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { useCompanions } from "./useCompanions"

/** Mirrors `companionCreateSchema`; the default name is short anyway. */
const NAME_MAX = 80

type Step = "intro" | "name" | "apps" | "finish"

/**
 * First-run Companion setup (issue #69), opened from the empty sidebar entry:
 * intro → name/appearance → optional apps → first conversation. Every step is
 * skippable and the last one creates the Companion with the defaults kept.
 *
 * The intro suggests no starting responsibilities: suggestions may only come
 * from context the owner has enabled (spec 02 landing rule), and this build
 * exposes no such enabled context to the flow. The reference's "connect your
 * computer" step is omitted for the same honesty reason - no workspace or
 * computer slice exists here yet (see docs/implementation/55).
 */
export function CompanionOnboarding({
  onClose,
  appsAvailable = false,
}: {
  onClose(): void
  appsAvailable?: boolean
}) {
  const t = useT()
  const navigate = useNavigate()
  const { create } = useCompanions()
  const titleID = useId()
  const nameID = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const [step, setStep] = useState<Step>("intro")
  const [name, setName] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const steps = useMemo<Step[]>(
    () => (appsAvailable ? ["intro", "name", "apps", "finish"] : ["intro", "name", "finish"]),
    [appsAvailable],
  )
  const index = steps.indexOf(step)
  const defaultName = t("companion.name")
  const chosenName = name.trim() || defaultName

  useEffect(() => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    panelRef.current?.querySelector<HTMLElement>("button")?.focus()
    return () => returnFocus.current?.focus()
  }, [])

  // Escape belongs to the dialog wherever focus is, not only to the overlay:
  // a control inside the panel must not swallow it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || pending) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onClose, pending])

  // A modal dialog owns Tab: the cycle wraps between its first and last control
  // (same pattern as `ArchiveSessionDialog`).
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const focusable = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), input:not([disabled]), a[href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      ) ?? [],
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      event.preventDefault()
      panelRef.current?.focus()
      return
    }
    const active = document.activeElement
    const inside = panelRef.current?.contains(active) === true
    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault()
        last.focus()
      }
    } else if (!inside || active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const next = () => setStep(steps[Math.min(index + 1, steps.length - 1)]!)
  const back = () => setStep(steps[Math.max(index - 1, 0)]!)

  const finish = async () => {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const companion = await create({ displayName: chosenName })
      // The trigger and the whole entry may be gone after the route change;
      // restoring focus first would steal it from the opened conversation.
      returnFocus.current = null
      onClose()
      navigate(`/agent/${companion.id}`)
    } catch {
      setError(t("companion.onboarding.createFailed"))
      setPending(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleID}
        data-testid="companion-onboarding"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="w-full max-w-md rounded-card border border-subtle bg-surface p-5 shadow-lg"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id={titleID} className="text-lg font-semibold">
              {t("companion.onboarding.title")}
            </h2>
            <p
              data-testid="companion-onboarding-step"
              aria-live="polite"
              className="text-xs text-muted"
            >
              {t("companion.onboarding.step", { current: index + 1, total: steps.length })}
            </p>
          </div>
          <button
            type="button"
            data-testid="companion-onboarding-close"
            aria-label={t("companion.onboarding.close")}
            onClick={onClose}
            disabled={pending}
            className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        {step === "intro" ? (
          <div data-testid="companion-onboarding-intro" className="mt-4">
            <h3 className="text-sm font-semibold">{t("companion.onboarding.intro.title")}</h3>
            <p className="mt-1 text-sm text-secondary">{t("companion.onboarding.intro.body")}</p>
          </div>
        ) : null}

        {step === "name" ? (
          <div data-testid="companion-onboarding-name" className="mt-4">
            <label htmlFor={nameID} className="block text-sm font-medium">
              {t("companion.onboarding.name.title")}
            </label>
            <p className="mt-1 text-xs text-muted">{t("companion.onboarding.name.body")}</p>
            <input
              id={nameID}
              data-testid="companion-onboarding-name-input"
              type="text"
              maxLength={NAME_MAX}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("companion.onboarding.name.placeholder")}
              className="mt-2 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
            />
            <div className="mt-3 flex items-center gap-3 rounded-row border border-subtle bg-app p-2">
              <CompanionPetSprite state="idle" size={40} />
              <p className="text-xs text-muted">{t("companion.onboarding.appearance.note")}</p>
            </div>
          </div>
        ) : null}

        {step === "apps" ? (
          <div data-testid="companion-onboarding-apps" className="mt-4">
            <h3 className="text-sm font-semibold">{t("companion.onboarding.apps.title")}</h3>
            <p className="mt-1 text-sm text-secondary">{t("companion.onboarding.apps.body")}</p>
            {appsAvailable ? (
              <Link
                to="/apps"
                onClick={() => {
                  // Navigating away: restoring focus to the old trigger would
                  // steal it from the opened page (same reason as `finish`).
                  returnFocus.current = null
                  onClose()
                }}
                data-testid="companion-onboarding-apps-link"
                className="btn btn-ghost btn-sm mt-2 justify-start pointer-coarse:min-h-11"
              >
                {t("companion.onboarding.apps.open")}
              </Link>
            ) : null}
          </div>
        ) : null}

        {step === "finish" ? (
          <div data-testid="companion-onboarding-finish" className="mt-4">
            <h3 className="text-sm font-semibold">{t("companion.onboarding.finish.title")}</h3>
            <p className="mt-1 text-sm text-secondary">{t("companion.onboarding.finish.body")}</p>
            <p data-testid="companion-onboarding-summary" className="mt-2 text-sm font-medium">
              {t("companion.onboarding.finish.named", { name: chosenName })}
            </p>
          </div>
        ) : null}

        {error ? (
          <p role="alert" data-testid="companion-onboarding-error" className="mt-3 text-sm text-error">
            {error}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {step === "intro" ? (
            <button
              type="button"
              data-testid="companion-onboarding-skip-setup"
              onClick={() => setStep("finish")}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.onboarding.skipSetup")}
            </button>
          ) : (
            <button
              type="button"
              data-testid="companion-onboarding-back"
              onClick={back}
              disabled={pending}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.onboarding.back")}
            </button>
          )}
          {step === "name" || step === "apps" ? (
            <button
              type="button"
              data-testid="companion-onboarding-skip"
              onClick={next}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.onboarding.skip")}
            </button>
          ) : null}
          {step === "finish" ? (
            <button
              type="button"
              data-testid="companion-onboarding-create"
              onClick={() => void finish()}
              disabled={pending}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {pending ? t("companion.onboarding.creating") : t("companion.onboarding.create")}
            </button>
          ) : (
            <button
              type="button"
              data-testid="companion-onboarding-next"
              onClick={next}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.onboarding.next")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
