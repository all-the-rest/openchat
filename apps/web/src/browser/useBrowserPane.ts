/**
 * State for the Hans browser pane (openchat#221).
 *
 * One owner per chat: attach/detach, the control lease, the latest frame
 * metadata and the whitelisted input verbs. Frame pixels are never held here;
 * the pane renders them from the BFF frame URL. Browser events arrive on the
 * existing SSE stream and only carry ids/metadata.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import type {
  BrowserActionName,
  BrowserAttachment,
  BrowserControlView,
  BrowserFrameMeta,
  BrowserRole,
} from "@openchat/contracts"
import { useEventStreamOrNull } from "../api/events"
import { ApiError } from "../api/transport"
import { browserApi } from "./api"

export type BrowserPaneStatus = "idle" | "attaching" | "attached" | "unavailable" | "error"

export type BrowserNotice =
  | "conflict"
  | "failed"
  | "attachFailed"
  | "unavailable"
  | null

export interface BrowserPaneState {
  open: boolean
  toggle: () => void
  close: () => void
  status: BrowserPaneStatus
  attachment: BrowserAttachment | null
  control: BrowserControlView | null
  frame: BrowserFrameMeta | null
  notice: BrowserNotice
  dismissNotice: () => void
  frameURL: string | null
  attach: (role: BrowserRole) => Promise<void>
  detach: () => Promise<void>
  takeControl: () => Promise<void>
  releaseControl: () => Promise<void>
  /**
   * Click at a normalized point of the rendered frame. `width`/`height` are
   * the delivered image's natural (JPEG) size, not the frame metadata: Hans
   * may report a different `browser.frame` size than the pixels it sent.
   */
  click: (nx: number, ny: number, width: number, height: number) => void
  fill: (value: string) => Promise<void>
  pressEnter: () => Promise<void>
  scroll: (deltaX: number, deltaY: number) => Promise<void>
  signin: (username: string, password: string) => Promise<boolean>
}

function frameMeta(data: Record<string, unknown>): BrowserFrameMeta | null {
  const frameID = typeof data.frameID === "string" ? data.frameID : ""
  const tabID = typeof data.tabID === "string" ? data.tabID : ""
  if (!frameID || !tabID) return null
  const width = typeof data.width === "number" ? Math.trunc(data.width) : 0
  const height = typeof data.height === "number" ? Math.trunc(data.height) : 0
  return { frameID, tabID, width: Math.max(0, width), height: Math.max(0, height) }
}

function controlView(data: Record<string, unknown>): BrowserControlView | null {
  if (data.control !== "owner" && data.control !== "agent") return null
  return {
    control: data.control,
    leaseExpiresAt: typeof data.leaseExpiresAt === "number" ? data.leaseExpiresAt : null,
  }
}

export function useBrowserPane(sessionID: string): BrowserPaneState {
  const stream = useEventStreamOrNull()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<BrowserPaneStatus>("idle")
  const [attachment, setAttachment] = useState<BrowserAttachment | null>(null)
  const [control, setControl] = useState<BrowserControlView | null>(null)
  const [frame, setFrame] = useState<BrowserFrameMeta | null>(null)
  const [notice, setNotice] = useState<BrowserNotice>(null)
  // A late answer from the previous chat must not land in the next one.
  const generation = useRef(0)
  // Latest attachment for the unmount/session-switch cleanup below.
  const latestAttachment = useRef<BrowserAttachment | null>(null)

  useEffect(() => {
    latestAttachment.current = attachment
  }, [attachment])

  // Leaving the chat (or the pane's host) detaches best-effort: an abandoned
  // viewer slot must not accumulate against the host's attachment limits.
  useEffect(
    () => () => {
      const current = latestAttachment.current
      if (current) void browserApi.detach(sessionID, current.id).catch(() => undefined)
    },
    [sessionID],
  )

  useEffect(() => {
    generation.current += 1
    setOpen(false)
    setStatus("idle")
    setAttachment(null)
    setControl(null)
    setFrame(null)
    setNotice(null)
  }, [sessionID])

  // Browser events are owner-scoped by the BFF; this pane only follows its chat.
  useEffect(() => {
    if (!stream) return
    return stream.subscribe((event) => {
      const data = event.data
      if (data.sessionID !== sessionID) return
      if (event.type === "browser.frame") {
        const next = frameMeta(data)
        if (next) setFrame(next)
        return
      }
      if (event.type === "browser.control") {
        const next = controlView(data)
        if (next) setControl(next)
        return
      }
      if (event.type === "attachment.detached") {
        // Only our own attachment: other clients' lifecycle stays invisible.
        if (!attachment || data.attachmentID !== attachment.id) return
        setAttachment(null)
        setStatus("idle")
        setFrame(null)
        return
      }
      if (event.type === "attachment.replaced") {
        // `replacedAttachmentID` is the one that lost its slot; the new
        // controller (`attachmentID`) may be us and must stay attached.
        if (!attachment || data.replacedAttachmentID !== attachment.id) return
        setAttachment(null)
        setStatus("idle")
        setFrame(null)
      }
    })
  }, [stream, sessionID, attachment])

  const toggle = useCallback(() => setOpen((value) => !value), [])
  const close = useCallback(() => setOpen(false), [])
  const dismissNotice = useCallback(() => setNotice(null), [])

  const run = useCallback(async (task: () => Promise<unknown>): Promise<boolean> => {
    setNotice(null)
    try {
      await task()
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setNotice("conflict")
      } else if (error instanceof ApiError && error.status === 404) {
        setNotice("unavailable")
        setStatus("unavailable")
      } else {
        setNotice("failed")
      }
      return false
    }
  }, [])

  const attach = useCallback(
    async (role: BrowserRole) => {
      const ticket = generation.current
      setStatus("attaching")
      setNotice(null)
      try {
        const result = await browserApi.attach(sessionID, {
          surface: "browser",
          version: 1,
          capabilities: {},
          role,
        })
        if (generation.current !== ticket) return
        setAttachment({ id: result.attachmentID, role: result.role, connected: true })
        setStatus("attached")
        void browserApi
          .control(sessionID)
          .then((view) => {
            if (generation.current === ticket) setControl(view)
          })
          .catch(() => undefined)
      } catch (error) {
        if (generation.current !== ticket) return
        if (error instanceof ApiError && error.status === 404) {
          setStatus("unavailable")
          setNotice("unavailable")
        } else {
          setStatus("error")
          setNotice("attachFailed")
        }
      }
    },
    [sessionID],
  )

  const detach = useCallback(async () => {
    const target = attachment
    if (!target) return
    setAttachment(null)
    setStatus("idle")
    setFrame(null)
    const ok = await run(() => browserApi.detach(sessionID, target.id))
    if (!ok) {
      // The host still has the attachment: put the pane back instead of
      // pretending it is gone.
      setAttachment(target)
      setStatus("attached")
    }
  }, [attachment, run, sessionID])

  const takeControl = useCallback(async () => {
    await run(async () => {
      setControl(await browserApi.setControl(sessionID, { control: "owner" }))
    })
  }, [run, sessionID])

  const releaseControl = useCallback(async () => {
    await run(async () => {
      setControl(await browserApi.setControl(sessionID, { control: "agent", release: true }))
    })
  }, [run, sessionID])

  const action = useCallback(
    async (name: BrowserActionName, args: Record<string, unknown>) => {
      if (!attachment || attachment.role !== "controller" || !frame) return
      await run(() =>
        browserApi.action(sessionID, {
          attachmentID: attachment.id,
          action: name,
          tabID: frame.tabID,
          args,
        }),
      )
    },
    [attachment, frame, run, sessionID],
  )

  const click = useCallback(
    (nx: number, ny: number, width: number, height: number) => {
      // The metadata stays for display and tab ids only (openchat#225).
      if (!frame || width <= 0 || height <= 0) return
      if (nx < 0 || ny < 0 || nx > 1 || ny > 1) return
      void action("click", {
        x: Math.round(nx * width),
        y: Math.round(ny * height),
      })
    },
    [action, frame],
  )

  const fill = useCallback((value: string) => action("fill", { value }), [action])

  const pressEnter = useCallback(() => action("press", { key: "Enter" }), [action])

  const scroll = useCallback(
    (deltaX: number, deltaY: number) => action("scroll", { deltaX, deltaY }),
    [action],
  )

  const signin = useCallback(
    async (username: string, password: string) => {
      if (!attachment || attachment.role !== "controller" || !frame) return false
      const name = username.trim()
      return run(() =>
        browserApi.signin(sessionID, {
          attachmentID: attachment.id,
          tabID: frame.tabID,
          password,
          submit: true,
          ...(name.length > 0 ? { username: name } : {}),
        }),
      )
    },
    [attachment, frame, run, sessionID],
  )

  return {
    open,
    toggle,
    close,
    status,
    attachment,
    control,
    frame,
    notice,
    dismissNotice,
    frameURL: frame ? browserApi.frameURL(sessionID, frame.frameID) : null,
    attach,
    detach,
    takeControl,
    releaseControl,
    click,
    fill,
    pressEnter,
    scroll,
    signin,
  }
}
