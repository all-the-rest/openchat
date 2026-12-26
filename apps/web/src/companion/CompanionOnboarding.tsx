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
import { RuneSurface } from "../rune/RuneSurface"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { useCompanions } from "./useCompanions"

/** Mirrors `companionCreateSchema`; the default name is short anyway. */
const NAME_MAX = 80

// Narrowest copy column: 320 px viewport − 32 pt fixed inset `p-4` sides −
// 40 pt card `p-5` − 2 pt card `border-subtle`. Conservative code-point columns
// leave margin for wide CJK and emoji at 14 px / 20 pt `text-sm` lines.
const HEADING_COLUMNS = 18
const BODY_COLUMNS = 22
const SUMMARY_COLUMNS = 20
const HEADING_LINE = 20
const BODY_LINE = 20
const SUMMARY_LINE = 20
const BODY_MARGIN = 4 // mt-1
const SUMMARY_MARGIN = 8 // mt-2
const MIN_SEAT = 44
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the active-step copy block, mirrored
 * by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/companion_onboarding_copy.rs`. Return null instead of
 * clipping when the conservative height exceeds 320 pt; the host then keeps
 * the visible DOM copy with no island.
 */
export function companionOnboardingCopySeat(
  heading: string,
  body: string,
  summary: string | null,
): number | null {
  const headingLines = Math.max(1, Math.ceil([...heading].length / HEADING_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...body].length / BODY_COLUMNS))
  let required = HEADING_LINE * headingLines + BODY_MARGIN + BODY_LINE * bodyLines
  if (summary !== null) {
    const summaryLines = Math.max(1, Math.ceil([...summary].length / SUMMARY_COLUMNS))
    required += SUMMARY_MARGIN + SUMMARY_LINE * summaryLines
  }
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

const COPY_KEYS = {
  intro: {
    heading: "companion.onboarding.intro.title",
    body: "companion.onboarding.intro.body",
  },
  apps: {
    heading: "companion.onboarding.apps.title",
    body: "companion.onboarding.apps.body",
  },
  finish: {
    heading: "companion.onboarding.finish.title",
    body: "companion.onboarding.finish.body",
  },
} as const

type Step = "intro" | "name" | "apps" | "finish"
type CopyStep = Exclude<Step, "name">

/**
 * First-run Companion setup (issue #69), opened from the empty sidebar entry:
 * intro → name/appearance → optional apps → first conversation. Every step is
 * skippable and the last one creates the Companion with the defaults kept.
 *
 * The intro suggests no starting responsibilities: suggestions may only come
 * from context the owner has enabled (spec 02 landing rule), and this build
 * exposes no such enabled context to the flow. The reference's "connect your
 * computer" step is omitted for the same honesty reason - no workspace or
 * computer slice exists here yet (see docs/implementation/55). The active-step
 * copy block (intro/apps/finish) is painted by the
 * `openchat-companion-onboarding-copy` Rune island when it fits the 320 pt
 * capped canvas; the dialog shell, name step, link, error and actions stay 100%
 * host DOM.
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

  // One island instance serves intro, apps and finish; step and locale changes
  // update its props through RuneSurface's apply_props path.
  const copyStep: CopyStep | null = step === "name" ? null : step
  const copyText =
    copyStep === null
      ? null
      : {
          headingText: t(COPY_KEYS[copyStep].heading),
          bodyText: t(COPY_KEYS[copyStep].body),
          summaryText:
            copyStep === "finish"
              ? t("companion.onboarding.finish.named", { name: chosenName })
              : null,
        }
  const copySeat =
    copyText === null
      ? null
      : companionOnboardingCopySeat(copyText.headingText, copyText.bodyText, copyText.summaryText)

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

        {copyStep === null ? (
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
        ) : copyText !== null ? (
          <div data-testid={`companion-onboarding-${copyStep}`} className="mt-4">
            <div
              className="relative"
              style={copySeat === null ? undefined : { height: `${copySeat}px` }}
            >
              <h3 className="break-words text-sm font-semibold">{copyText.headingText}</h3>
              <p className="mt-1 break-words text-sm text-secondary">{copyText.bodyText}</p>
              {copyText.summaryText === null ? null : (
                <p
                  data-testid="companion-onboarding-summary"
                  className="mt-2 break-words text-sm font-medium"
                >
                  {copyText.summaryText}
                </p>
              )}
              {copySeat === null ? null : (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  <RuneSurface
                    island="openchat-companion-onboarding-copy"
                    props={{ ...copyText, seat: copySeat }}
                    className="h-full w-full"
                  />
                </div>
              )}
            </div>
            {copyStep === "apps" && appsAvailable ? (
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
