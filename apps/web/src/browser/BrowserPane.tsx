/**
 * The Hans browser pane (openchat#221): a header launcher plus the dialog that
 * renders server-side browser frames and sends whitelisted input.
 *
 * Lazy-loaded by `ChatPage` like the session side panel, so the pane and its
 * client stay out of the chat chunk. All visible text goes through i18n.
 */
import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from "react"
import { CloseIcon, GlobeIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { useModalFocus } from "../lib/useModalFocus"
import { useBrowserPane, type BrowserNotice, type BrowserPaneState } from "./useBrowserPane"

const NOTICE_KEY: Record<Exclude<BrowserNotice, null>, Parameters<ReturnType<typeof useT>>[0]> = {
  conflict: "browser.conflict",
  failed: "browser.actionFailed",
  attachFailed: "browser.attachFailed",
  unavailable: "browser.unavailable",
}

/** Header launcher and its dialog; one hook instance keeps both in sync. */
export function BrowserPaneSlot({ sessionID }: { sessionID: string }) {
  const t = useT()
  const pane = useBrowserPane(sessionID)
  return (
    <>
      <button
        type="button"
        data-testid="browser-toggle"
        aria-label={t("browser.open")}
        aria-haspopup="dialog"
        aria-expanded={pane.open}
        aria-controls={pane.open ? "browser-pane" : undefined}
        title={t("browser.title")}
        onClick={pane.toggle}
        className="btn btn-ghost btn-sm btn-square min-h-11 shrink-0 lg:min-h-0 lg:pointer-coarse:min-h-11"
      >
        <GlobeIcon className="size-4" />
      </button>
      {pane.open ? <BrowserDialog pane={pane} /> : null}
    </>
  )
}

function BrowserDialog({ pane }: { pane: BrowserPaneState }) {
  const t = useT()
  const closeRef = useRef<HTMLButtonElement>(null)
  const { panelRef, onKeyDown } = useModalFocus<HTMLDivElement>({ initialFocus: closeRef })
  const [fillText, setFillText] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")

  const controller = pane.attachment?.role === "controller"
  const attached = pane.status === "attached" && pane.attachment !== null

  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault()
      pane.close()
      return
    }
    onKeyDown(event)
  }

  const onClickFrame = (event: MouseEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    const rect = image.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    // Map onto the delivered JPEG, not the frame metadata: Hans may report a
    // size that disagrees with the image it sent (openchat#225, Hans #160).
    pane.click(
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
      image.naturalWidth,
      image.naturalHeight,
    )
  }

  const onFill = (event: FormEvent) => {
    event.preventDefault()
    if (!fillText) return
    void pane.fill(fillText)
  }

  const onSignin = (event: FormEvent) => {
    event.preventDefault()
    if (!password) return
    const user = username
    const secret = password
    // The private values leave React state before the request is sent.
    setUsername("")
    setPassword("")
    void pane.signin(user, secret)
  }

  return (
    <div className="fixed inset-0 z-50" data-testid="browser-pane-root">
      <div
        data-testid="browser-pane-backdrop"
        onClick={pane.close}
        className="absolute inset-0 bg-scrim"
      />
      <div
        ref={panelRef}
        id="browser-pane"
        role="dialog"
        aria-modal="true"
        aria-labelledby="browser-pane-title"
        data-testid="browser-pane"
        onKeyDown={onKey}
        className="absolute inset-y-0 end-0 flex w-[min(560px,100vw)] flex-col border-s border-subtle bg-elevated shadow-lg"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
          <h2 id="browser-pane-title" className="min-w-0 flex-1 truncate text-sm font-semibold">
            {t("browser.title")}
          </h2>
          <button
            ref={closeRef}
            type="button"
            data-testid="browser-close"
            aria-label={t("browser.close")}
            title={t("browser.close")}
            onClick={pane.close}
            className="btn btn-ghost btn-sm btn-square min-h-11 min-w-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
          {pane.status === "unavailable" ? (
            <p data-testid="browser-unavailable" className="text-sm text-muted">
              {t("browser.unavailable")}
            </p>
          ) : null}

          {pane.notice ? (
            <p role="alert" data-testid="browser-notice" className="text-sm text-error">
              {t(NOTICE_KEY[pane.notice])}
            </p>
          ) : null}

          {!attached ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="browser-attach-viewer"
                disabled={pane.status === "attaching"}
                onClick={() => void pane.attach("viewer")}
                className="btn btn-sm min-h-11"
              >
                {pane.status === "attaching" ? t("browser.attaching") : t("browser.attachViewer")}
              </button>
              <button
                type="button"
                data-testid="browser-attach-controller"
                disabled={pane.status === "attaching"}
                onClick={() => void pane.attach("controller")}
                className="btn btn-sm min-h-11"
              >
                {t("browser.attachController")}
              </button>
            </div>
          ) : null}

          {attached ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span data-testid="browser-role">
                  {controller ? t("browser.attachedController") : t("browser.attachedViewer")}
                </span>
                <button
                  type="button"
                  data-testid="browser-detach"
                  onClick={() => void pane.detach()}
                  className="btn btn-ghost btn-xs min-h-9"
                >
                  {t("browser.detach")}
                </button>
              </div>

              {pane.frameURL ? (
                <img
                  src={pane.frameURL}
                  alt={t("browser.frameAlt")}
                  data-testid="browser-frame"
                  draggable={false}
                  onClick={controller ? onClickFrame : undefined}
                  className={`w-full rounded-card border border-subtle bg-surface ${
                    controller ? "cursor-crosshair" : ""
                  }`}
                />
              ) : (
                <p data-testid="browser-no-frame" className="text-sm text-muted">
                  {t("browser.waitingForFrame")}
                </p>
              )}

              {controller ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span data-testid="browser-control">
                      {pane.control?.control === "owner"
                        ? t("browser.controlOwner")
                        : t("browser.controlAgent")}
                    </span>
                    <button
                      type="button"
                      data-testid="browser-control-toggle"
                      onClick={() =>
                        void (pane.control?.control === "owner"
                          ? pane.releaseControl()
                          : pane.takeControl())
                      }
                      className="btn btn-xs min-h-9"
                    >
                      {pane.control?.control === "owner"
                        ? t("browser.releaseControl")
                        : t("browser.takeControl")}
                    </button>
                  </div>

                  <form onSubmit={onFill} className="flex flex-wrap items-center gap-2">
                    <input
                      value={fillText}
                      onChange={(event) => setFillText(event.target.value)}
                      placeholder={t("browser.fillPlaceholder")}
                      aria-label={t("browser.fillPlaceholder")}
                      maxLength={4096}
                      className="input input-sm min-w-0 flex-1"
                    />
                    <button type="submit" disabled={!fillText} className="btn btn-sm min-h-9">
                      {t("browser.fill")}
                    </button>
                    <button
                      type="button"
                      data-testid="browser-enter"
                      onClick={() => void pane.pressEnter()}
                      className="btn btn-sm min-h-9"
                    >
                      {t("browser.enter")}
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      aria-label={t("browser.scrollUp")}
                      title={t("browser.scrollUp")}
                      onClick={() => void pane.scroll(0, -400)}
                      className="btn btn-ghost btn-sm min-h-9"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={t("browser.scrollDown")}
                      title={t("browser.scrollDown")}
                      onClick={() => void pane.scroll(0, 400)}
                      className="btn btn-ghost btn-sm min-h-9"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      aria-label={t("browser.scrollLeft")}
                      title={t("browser.scrollLeft")}
                      onClick={() => void pane.scroll(-400, 0)}
                      className="btn btn-ghost btn-sm min-h-9"
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      aria-label={t("browser.scrollRight")}
                      title={t("browser.scrollRight")}
                      onClick={() => void pane.scroll(400, 0)}
                      className="btn btn-ghost btn-sm min-h-9"
                    >
                      →
                    </button>
                  </div>

                  <form
                    onSubmit={onSignin}
                    data-testid="browser-signin"
                    className="flex flex-col gap-2 rounded-card border border-subtle p-3"
                  >
                    <h3 className="text-sm font-semibold">{t("browser.signinTitle")}</h3>
                    <p className="text-xs text-muted">{t("browser.signinHint")}</p>
                    <input
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                      placeholder={t("browser.username")}
                      aria-label={t("browser.username")}
                      autoComplete="off"
                      maxLength={320}
                      className="input input-sm"
                    />
                    <input
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={t("browser.password")}
                      aria-label={t("browser.password")}
                      autoComplete="off"
                      maxLength={1024}
                      className="input input-sm"
                    />
                    <button
                      type="submit"
                      data-testid="browser-signin-submit"
                      disabled={!password}
                      className="btn btn-sm min-h-9 self-start"
                    >
                      {t("browser.signinSubmit")}
                    </button>
                  </form>
                </div>
              ) : (
                <p className="text-sm text-muted">{t("browser.viewerHint")}</p>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
