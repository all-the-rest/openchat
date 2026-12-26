import { useCallback, useEffect, useRef, useState } from "react"
import type { RefObject } from "react"
import type {
  EmailAccountCreate,
  EmailAccountSummary,
  EmailAccountUpdate,
  EmailSettings,
  EmailTestResult,
} from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { MessageKey } from "../i18n"
import type { AppNotice } from "./errors"
import { EmailAccountForm } from "./EmailAccountForm"
import { EmailPolicyForm } from "./EmailPolicyForm"

type LoadState = "loading" | "ready" | "error" | "gone"

// Conservative code-point columns for the narrowest 254 pt copy column
// (320 px viewport − 32 pt AppsPage `px-4` − 2 pt section border − 32 pt
// section `p-4`). At 18 columns each gets 14.1 pt, wider than one em of the
// 14 px `text-sm` size (10.5 pt); the note's `p-2` leaves 238 pt, so 24 columns
// allocate 9.92 pt at the 13 px `text-xs` size (9.75 pt em). Mirrored by
// `TITLE_COLUMNS`/`DESCRIPTION_COLUMNS`/`STATUS_COLUMNS` in
// `apps/web-rune/src/email_card_copy.rs`.
const TITLE_COLUMNS = 18
const DESCRIPTION_COLUMNS = 18
const STATUS_COLUMNS = 24
const TITLE_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const STATUS_LINE = 17 // --text-xs--line-height: 1.0625rem
const HEADER_GAP = 4 // flex-col gap-1
const NOTE_GAP = 12 // flex-col gap-3
const NOTE_PAD_Y = 16 // p-2 (8 + 8)
export const EMAIL_CARD_COPY_MIN_SEAT = 89
export const EMAIL_CARD_COPY_MAX_SEAT = 360

/**
 * Exact island canvas height in points for the title + description + status
 * note block, mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/email_card_copy.rs`. Return null instead of clipping when
 * the uncapped height exceeds the canvas limit; the host then keeps the
 * visible `break-words` DOM copy (e.g. the long German inactive status) and
 * does not mount the island.
 */
export function emailCardCopySeat(
  titleText: string,
  descriptionText: string,
  statusText: string,
): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const descriptionLines = Math.max(1, Math.ceil([...descriptionText].length / DESCRIPTION_COLUMNS))
  const statusLines = Math.max(1, Math.ceil([...statusText].length / STATUS_COLUMNS))
  const required =
    TITLE_LINE * titleLines +
    HEADER_GAP +
    DESCRIPTION_LINE * descriptionLines +
    NOTE_GAP +
    NOTE_PAD_Y +
    STATUS_LINE * statusLines
  return required > EMAIL_CARD_COPY_MAX_SEAT
    ? null
    : Math.max(EMAIL_CARD_COPY_MIN_SEAT, required)
}

/**
 * The Email card of `/apps` (#161): this user's mailboxes and sender policy.
 *
 * Capability-honest like the Google card: a 404 (no email surface in this
 * deployment) hides it entirely, a transient failure keeps an honest error
 * with Retry, and nothing renders before the first answer settles. Secrets
 * only ever travel from the form to the BFF: the card renders summaries.
 */
export function EmailCard({
  onChanged,
  fallbackFocusRef,
}: {
  onChanged?: () => void
  fallbackFocusRef?: RefObject<HTMLHeadingElement | null>
}) {
  const t = useT()
  const [load, setLoad] = useState<LoadState>("loading")
  const [settings, setSettings] = useState<EmailSettings | null>(null)
  const [panel, setPanel] = useState<"none" | "account" | "policy">("none")
  const [editing, setEditing] = useState<EmailAccountSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AppNotice | null>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [tested, setTested] = useState<Record<string, EmailTestResult>>({})
  const alive = useRef(true)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const loadSettings = useCallback(async () => {
    try {
      const next = await api.emailSettings()
      if (!alive.current) return
      setSettings(next)
      setLoad("ready")
    } catch (error) {
      if (!alive.current) return
      const status = (error as { status?: number }).status
      setLoad(status === 404 ? "gone" : "error")
    }
  }, [])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  // An unsupported host unmounts the card; settle focus on the page heading.
  useEffect(() => {
    if (load === "gone") fallbackFocusRef?.current?.focus()
  }, [load, fallbackFocusRef])

  const fail = (error: unknown) => {
    const status = (error as { status?: number }).status
    setProblem({
      key:
        status === 401
          ? "apps.error.sessionExpired"
          : status === 429
            ? "apps.error.throttled"
            : status === 400
              ? "apps.email.errorInvalid"
              : status === 409
                ? "apps.email.errorLimit"
                : "apps.email.errorUnavailable",
    })
  }

  const refresh = async () => {
    await loadSettings()
    onChanged?.()
  }

  const saveAccount = async (input: EmailAccountCreate | EmailAccountUpdate) => {
    setBusy(true)
    setProblem(null)
    try {
      if (editing) await api.updateEmailAccount(editing.id, input as EmailAccountUpdate)
      else await api.createEmailAccount(input as EmailAccountCreate)
      setPanel("none")
      setEditing(null)
      setNotice("apps.email.saved")
      await refresh()
    } catch (error) {
      fail(error)
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const remove = async (id: string) => {
    setBusy(true)
    setProblem(null)
    try {
      await api.deleteEmailAccount(id)
      setConfirming(null)
      setNotice("apps.email.deleted")
      await refresh()
    } catch (error) {
      fail(error)
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const test = async (id: string) => {
    setTesting(id)
    setProblem(null)
    try {
      const result = await api.testEmailAccount(id)
      if (alive.current) setTested((current) => ({ ...current, [id]: result }))
    } catch (error) {
      fail(error)
    } finally {
      if (alive.current) setTesting(null)
    }
  }

  const savePolicy = async (policy: EmailSettings["policy"]) => {
    setBusy(true)
    setProblem(null)
    try {
      await api.saveEmailPolicy(policy)
      setPanel("none")
      setNotice("apps.email.policySaved")
      await refresh()
    } catch (error) {
      fail(error)
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  if (load === "loading" || load === "gone") return null
  if (load === "error" || settings === null) {
    return (
      <section className="flex flex-col items-start gap-2 rounded-box border border-base-300 p-4">
        <h2 className="text-sm font-semibold">{t("apps.email.title")}</h2>
        <ErrorBanner message={t("apps.email.loadFailed")} />
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setLoad("loading")
            void loadSettings()
          }}
        >
          {t("apps.email.retry")}
        </button>
      </section>
    )
  }

  const titleText = t("apps.email.title")
  const descriptionText = t("apps.email.description")
  const statusText = t(settings.active ? "apps.email.shared" : "apps.email.inactive")
  const seat = emailCardCopySeat(titleText, descriptionText, statusText)

  return (
    <section
      data-testid="apps-email-card"
      aria-labelledby="apps-email-heading"
      className="flex flex-col gap-3 rounded-box border border-base-300 p-4"
    >
      <div
        className={seat === null ? "flex flex-col gap-3" : "relative flex flex-col gap-3"}
        style={seat === null ? undefined : { height: `${seat}px` }}
      >
        <div className="flex flex-col gap-1">
          <h2
            id="apps-email-heading"
            ref={headingRef}
            tabIndex={-1}
            className="break-words text-sm font-semibold"
          >
            {titleText}
          </h2>
          <p className="break-words text-sm text-muted">{descriptionText}</p>
        </div>

        <p role="note" className="break-words rounded-box bg-base-200 p-2 text-xs text-muted">
          {statusText}
        </p>
        {seat === null ? null : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-email-card-copy"
              props={{ titleText, descriptionText, statusText, seat }}
              className="h-full w-full"
            />
          </div>
        )}
      </div>

      {settings.accounts.length === 0 ? (
        <p className="text-sm text-muted">{t("apps.email.noAccounts")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {settings.accounts.map((account) => {
            const result = tested[account.id]
            return (
              <li
                key={account.id}
                data-testid={`apps-email-account-${account.id}`}
                className="flex flex-col gap-2 rounded-box border border-base-300 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{account.label}</span>
                  <span className="text-xs text-muted">{account.address}</span>
                  {account.hasSecret ? null : (
                    <span className="badge badge-warning badge-sm">
                      {t("apps.email.missingSecret")}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-xs"
                    onClick={() => {
                      setEditing(account)
                      setPanel("account")
                      setProblem(null)
                    }}
                  >
                    {t("apps.email.editAccount")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs"
                    disabled={testing === account.id}
                    onClick={() => void test(account.id)}
                  >
                    {t(testing === account.id ? "apps.email.testing" : "apps.email.test")}
                  </button>
                  {confirming === account.id ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-error btn-xs"
                        disabled={busy}
                        onClick={() => void remove(account.id)}
                      >
                        {t("apps.email.confirm")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={() => setConfirming(null)}
                      >
                        {t("apps.email.cancel")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-xs"
                      onClick={() => setConfirming(account.id)}
                    >
                      {t("apps.email.deleteAccount")}
                    </button>
                  )}
                </div>
                {confirming === account.id ? (
                  <p className="text-xs text-muted">{t("apps.email.confirmDeleteBody")}</p>
                ) : null}
                {result ? (
                  <p role="status" className="text-xs">
                    {result.ok
                      ? t("apps.email.testOk")
                      : t("apps.email.testFailed", { code: result.code })}
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {panel === "account" ? (
        <EmailAccountForm
          key={editing?.id ?? "new"}
          {...(editing ? { initial: editing } : {})}
          busy={busy}
          problem={problem}
          onSubmit={(input) => void saveAccount(input)}
          onCancel={() => {
            setPanel("none")
            setEditing(null)
            setProblem(null)
          }}
        />
      ) : null}
      {panel === "policy" ? (
        <EmailPolicyForm
          policy={settings.policy}
          busy={busy}
          problem={problem}
          onSave={(policy) => void savePolicy(policy)}
          onCancel={() => setPanel("none")}
        />
      ) : null}

      <div className="flex flex-wrap gap-2">
        {panel === "none" ? (
          <>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="apps-email-add"
              onClick={() => {
                setEditing(null)
                setPanel("account")
                setProblem(null)
              }}
            >
              {t("apps.email.addAccount")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="apps-email-policy"
              onClick={() => {
                setPanel("policy")
                setProblem(null)
              }}
            >
              {t("apps.email.policy")}
            </button>
          </>
        ) : null}
      </div>

      {panel === "none" && problem ? (
        <ErrorBanner message={t(problem.key, problem.vars)} onDismiss={() => setProblem(null)} />
      ) : null}
      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted">
        {notice ? t(notice) : null}
      </p>
    </section>
  )
}
