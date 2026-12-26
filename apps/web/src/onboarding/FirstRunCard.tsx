import type { CSSProperties } from "react"
import type { ProviderInfo, ProviderMethod } from "@openchat/contracts"
import { useCallback, useEffect, useMemo, useState } from "react"
import { api } from "../api/client"
import { useCompletion } from "../chat/completion"
import { useSurfaceOrNull } from "../surface/SurfaceProvider"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { OAuthFlow } from "./OAuthFlow"
import { ProviderKeyForm } from "./ProviderKeyForm"
import { onboardingError, type Notice } from "./errors"

// The narrowest mount is a 320 px viewport inside ChatComposerDock or
// LandingPage (`ps/pe-[max(1rem,env(safe-area-inset-*))]`, 32 pt total) minus
// the card's `p-5` (40 pt total), leaving a 248 pt header text column.
// At 18 px semibold ~11 pt/glyph → 22 conservative title columns; at 14 px
// regular ~9.9 pt/glyph → 25 conservative body columns (≤28–30).
const TITLE_COLUMNS = 22
const BODY_COLUMNS = 25
const TITLE_LINE = 28 // --text-lg--line-height: 1.75rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 4 // mt-1
const MIN_SEAT = 52 // one title line + mt-1 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the header copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in `apps/web-rune/src/first_run_header.rs`.
 * No scroll viewport: the seat covers every wrapped line of the localized
 * en/de copy at the narrowest 320 px column.
 */
export function firstRunHeaderSeat(titleText: string, bodyText: string): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    MAX_SEAT,
    Math.max(MIN_SEAT, TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines),
  )
}

interface Selection {
  providerID: string
  methodID: string
}

function firstSelection(providers: ProviderInfo[]): Selection | null {
  const provider = providers.find((entry) => entry.methods.length > 0)
  const method = provider?.methods[0]
  return provider && method ? { providerID: provider.id, methodID: method.id } : null
}

function methodOf(providers: ProviderInfo[], selection: Selection | null): ProviderMethod | null {
  if (!selection) return null
  const provider = providers.find((entry) => entry.id === selection.providerID)
  return provider?.methods.find((entry) => entry.id === selection.methodID) ?? null
}

function hostOnly(method: ProviderMethod): boolean {
  return method.type === "command" || method.type === "external" || method.type === "env"
}

/**
 * First-run card: catalogue, one method, the declared form, a verify step and
 * the host-side escape hatch. It renders only while the model catalogue is
 * empty; the gate unmounts it as soon as a connection yields a model.
 */
export function FirstRunCard() {
  const t = useT()
  const completion = useCompletion()
  const surface = useSurfaceOrNull()
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [verifying, setVerifying] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const catalogue = await api.providers()
      setProviders(catalogue)
      setSelection((current) => {
        if (current && methodOf(catalogue, current)) return current
        return firstSelection(catalogue)
      })
    } catch {
      setFailed(true)
      setProviders([])
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const refreshAfterConnect = useCallback(async () => {
    setNotice(null)
    try {
      const models = await completion.refreshModels()
      await surface?.refresh()
      if (models.length === 0) {
        setNotice({ key: "firstRun.noModelYet" })
      } else {
        setNotice({ key: "firstRun.connected" })
      }
    } catch (error) {
      setNotice(onboardingError(error))
    }
    // Re-read the catalogue so the connection badge reflects the host.
    try {
      setProviders(await api.providers())
    } catch {
      // The model outcome above is the actionable state; the badge can wait.
    }
  }, [completion, surface])

  const verify = async () => {
    setVerifying(true)
    try {
      await refreshAfterConnect()
    } finally {
      setVerifying(false)
    }
  }

  const provider = useMemo(
    () => providers?.find((entry) => entry.id === selection?.providerID) ?? null,
    [providers, selection],
  )
  const method = useMemo(() => methodOf(providers ?? [], selection), [providers, selection])

  const title = t("firstRun.title")
  const bodyText = t("firstRun.description")
  const seat = firstRunHeaderSeat(title, bodyText)
  const seatStyle = { "--first-run-header-seat": `${seat}px` } as CSSProperties

  return (
    <section
      aria-labelledby="first-run-title"
      data-testid="first-run-card"
      className="rounded-card border border-subtle bg-surface p-5"
    >
      <div className="relative h-[var(--first-run-header-seat)]" style={seatStyle}>
        <h2 id="first-run-title" className="text-lg font-semibold">
          {title}
        </h2>
        <p className="mt-1 text-sm text-secondary">{bodyText}</p>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-first-run-header"
            props={{ titleText: title, bodyText, seat }}
            className="h-[var(--first-run-header-seat)] w-full"
          />
        </div>
      </div>

      {providers === null ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted">
          <span className="loading loading-spinner loading-xs" aria-hidden="true" />
          {t("firstRun.loading")}
        </p>
      ) : failed ? (
        <div className="mt-4 flex flex-col gap-2">
          <p role="alert" className="text-sm text-error">
            {t("firstRun.loadFailed")}
          </p>
          <button type="button" onClick={() => void load()} className="btn btn-sm self-start pointer-coarse:min-h-11">
            {t("firstRun.retry")}
          </button>
        </div>
      ) : providers.length === 0 || providers.every((entry) => entry.methods.length === 0) ? (
        <p role="status" className="mt-4 text-sm text-muted">
          {t("firstRun.noProviders")}
        </p>
      ) : (
        <>
          <p className="mt-4 text-xs font-medium text-muted">{t("firstRun.stepProvider")}</p>
          <fieldset className="mt-2 flex flex-col gap-2">
            <legend className="sr-only">{t("firstRun.methodLabel")}</legend>
            {providers.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {entry.name}
                  {entry.connected ? (
                    <span className="ms-2 text-xs text-success">{t("firstRun.connectedBadge")}</span>
                  ) : null}
                </p>
                {entry.methods.map((option) => (
                  <label
                    key={option.id}
                    className="flex min-h-9 items-center gap-2 rounded-composer px-2 py-1 text-sm hover:bg-app"
                  >
                    <input
                      type="radio"
                      name="provider-method"
                      value={`${entry.id}::${option.id}`}
                      checked={
                        selection?.providerID === entry.id && selection.methodID === option.id
                      }
                      onChange={() => setSelection({ providerID: entry.id, methodID: option.id })}
                      data-testid={`provider-method-${entry.id}-${option.id}`}
                      className="radio radio-sm"
                    />
                    <span>{option.label}</span>
                    {hostOnly(option) ? (
                      <span className="text-xs text-muted">{t("firstRun.hostOnlyBadge")}</span>
                    ) : null}
                  </label>
                ))}
              </div>
            ))}
          </fieldset>

          {provider && method ? (
            <div className="mt-4 border-t border-subtle pt-4">
              <p className="mb-2 text-xs font-medium text-muted">{t("firstRun.stepDetails")}</p>
              {method.type === "key" ? (
                <ProviderKeyForm
                  key={`${provider.id}:${method.id}`}
                  providerID={provider.id}
                  method={method}
                  disabled={verifying}
                  onConnected={refreshAfterConnect}
                />
              ) : method.type === "oauth" ? (
                <OAuthFlow
                  key={`${provider.id}:${method.id}`}
                  providerID={provider.id}
                  method={method}
                  disabled={verifying}
                  onConnected={refreshAfterConnect}
                />
              ) : (
                <p className="text-sm text-secondary">{t("firstRun.hostOnly")}</p>
              )}
            </div>
          ) : null}
        </>
      )}

      {notice ? (
        <p role="status" data-testid="first-run-notice" className="mt-3 text-sm text-secondary">
          {t(notice.key, notice.vars)}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-subtle pt-4">
        <button
          type="button"
          data-testid="first-run-verify"
          onClick={() => void verify()}
          disabled={verifying}
          className="btn btn-sm pointer-coarse:min-h-11"
        >
          {verifying ? (
            <span className="loading loading-spinner loading-xs" aria-hidden="true" />
          ) : null}
          {verifying ? t("firstRun.verifying") : t("firstRun.verify")}
        </button>
        <p className="text-xs text-muted">{t("firstRun.verifyHint")}</p>
      </div>

      <p data-testid="first-run-host-hint" className="mt-3 text-xs text-muted">
        {t("firstRun.hostHint")}
      </p>
    </section>
  )
}
