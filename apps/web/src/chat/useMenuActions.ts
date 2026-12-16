import type { Message, ToolStatus } from "@openchat/contracts"
import { useEffect, useRef } from "react"
import { saveBlob } from "../artifacts/files"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { buildChatMarkdown, chatFilename } from "./export"

const TOOL_STATUS_KEY: Record<ToolStatus, MessageKey> = {
  queued: "tool.status.queued",
  running: "tool.status.running",
  success: "tool.status.success",
  error: "tool.status.error",
}

/**
 * Shared confirm-runner for the menu's archive/delete/pause panels: busy
 * while the write runs, a stored failure keeps the panel open with its
 * reason, success hands control back to the caller (close + notice).
 * Extracted from `ChatMenu` so the menu stays inside the file budget.
 */
export async function runMenuConfirm(opts: {
  run: (() => Promise<boolean>) | undefined
  busy: boolean
  setBusy(value: boolean): void
  setFailed(value: boolean): void
  onSuccess(): void
}): Promise<void> {
  if (opts.busy || !opts.run) return
  opts.setBusy(true)
  opts.setFailed(false)
  try {
    if (await opts.run()) opts.onSuccess()
    else opts.setFailed(true)
  } catch {
    opts.setFailed(true)
  } finally {
    opts.setBusy(false)
  }
}

/**
 * Pause-panel lifecycle of `ChatMenu` (#73 fix round): tracks the focused
 * menu item that opened the pause confirm so Cancel can return focus to
 * it, and fires `onWithdrawn` once when support is learned `501` while
 * the menu is open (the parent flips `pauseSupported` to false), so the
 * confirm panel closes instead of replaying a doomed call.
 */
export function usePauseSupportWatch(opts: {
  open: boolean
  pauseSupported: boolean
  onWithdrawn(): void
}) {
  const returnFocusIndex = useRef<number | null>(null)
  const previous = useRef(opts.pauseSupported)
  const callback = useRef(opts.onWithdrawn)
  callback.current = opts.onWithdrawn
  useEffect(() => {
    const wasSupported = previous.current
    previous.current = opts.pauseSupported
    if (wasSupported && !opts.pauseSupported && opts.open) callback.current()
  }, [opts.open, opts.pauseSupported])
  const captureInvoker = (
    panel: HTMLElement | null,
    selector: string,
    invoker?: HTMLElement | null,
  ) => {
    const items = Array.from(panel?.querySelectorAll<HTMLElement>(selector) ?? [])
    // The activating element is authoritative (a Safari mouse click may
    // never focus the item); document.activeElement is only the fallback.
    const origin = invoker ?? (document.activeElement as HTMLElement)
    const index = items.indexOf(origin)
    returnFocusIndex.current = index >= 0 ? index : null
  }
  return { returnFocusIndex, captureInvoker }
}

/** The localised labels and tool-status wording every Markdown export shares. */
export function useChatExportLabels() {
  const t = useT()
  return {
    labels: {
      date: t("chat.export.date"),
      user: t("chat.youSaid"),
      assistant: t("chat.assistantSaid"),
      system: t("chat.export.system"),
      tool: t("chat.export.tool"),
      artifact: t("chat.export.artifact"),
      artifactNote: t("chat.export.artifactNote"),
      untitled: t("session.untitled"),
    },
    toolStatus: (status: ToolStatus) => t(TOOL_STATUS_KEY[status]),
  }
}

/** Transcript download of the chat menu, with its localised export labels. */
export function useTranscriptDownload() {
  const { labels, toolStatus } = useChatExportLabels()
  return (args: {
    title: string
    created?: number
    messages: readonly Message[]
  }): boolean => {
    try {
      const markdown = buildChatMarkdown({
        title: args.title,
        created: args.created,
        messages: args.messages,
        labels,
        toolStatus,
      })
      saveBlob(
        new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
        chatFilename(args.title || labels.untitled),
      )
      return true
    } catch {
      return false
    }
  }
}
