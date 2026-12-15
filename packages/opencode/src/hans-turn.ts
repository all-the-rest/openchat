import type { PromptInput, PromptResult } from "./index"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import type { HansEvents } from "./hans-events"
import { HansRun } from "./hans-run"
import { readHansSse } from "./hans-sse"
import { asRecord, idText } from "./hans-normalize"

export interface HansPromptDeps {
  client: HansClient
  events: HansEvents
  model?: string
  activeRuns: Map<string, HansRun>
  sessionAgents: Map<string, string>
  nextCommandID(): string
  now(): number
  onSessionRead(raw: unknown, fallbackID?: string): void
}

function splitCommand(
  text: string,
): { command: string; arguments: string } | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined
  const rest = trimmed.slice(1)
  const match = /\s/.exec(rest)
  if (!match) return { command: rest.toLowerCase(), arguments: "" }
  return {
    command: rest.slice(0, match.index).toLowerCase(),
    arguments: rest.slice(match.index).trim(),
  }
}

/**
 * Starts one Hans prompt turn. Stream transport has no total deadline; the
 * per-run controller aborts on interrupt, and both headers and every SSE
 * chunk/frame are bounded by the idle timeout.
 */
export function runHansPrompt(
  deps: HansPromptDeps,
  sessionID: string,
  input: PromptInput,
): Promise<PromptResult> {
  if (input.variant !== undefined || input.modelRef?.variant !== undefined) {
    return Promise.reject(
      new BackendError(
        "unsupported",
        "Hans does not support prompt variants yet (hans#53)",
      ),
    )
  }
  const requestedModel = input.modelRef?.modelID ?? input.model
  if (requestedModel !== undefined) {
    if (!deps.model) {
      return Promise.reject(
        new BackendError(
          "invalid",
          "Hans has no configured model to select against (hans#53)",
        ),
      )
    }
    if (requestedModel !== deps.model) {
      return Promise.reject(
        new BackendError(
          "invalid",
          `Hans only serves the configured model ${deps.model} (hans#53)`,
        ),
      )
    }
  }
  if (input.agent !== undefined) {
    const tracked = deps.sessionAgents.get(sessionID)
    if (tracked !== undefined && tracked !== input.agent) {
      return Promise.reject(
        new BackendError(
          "unsupported",
          "Hans cannot switch the agent mid-session; start a new chat (hans#53)",
        ),
      )
    }
  }
  if (deps.activeRuns.has(sessionID)) {
    // Queueing behind an active run needs Hans #57; the BFF defaults every
    // prompt to `delivery: "queue"`, so with no active run the queued
    // outcome is simply starting now (handled by falling through).
    return Promise.reject(
      new BackendError(
        "conflict",
        input.delivery === "queue"
          ? "Hans backend does not queue prompts yet (hans#57)"
          : "A turn is already running in this session",
      ),
    )
  }

  const trimmed = input.text.trim()
  const command = splitCommand(trimmed)
  const path = `/api/sessions/${encodeURIComponent(sessionID)}/${
    command ? "command" : "messages"
  }`
  // Hans clients escape a literal leading slash as `//text` and strip one
  // slash before sending it as a normal message.
  const content = trimmed.startsWith("//") ? trimmed.slice(1) : trimmed
  const body = command
    ? { command: command.command, arguments: command.arguments }
    : { content }

  let resolvePrompt!: (result: PromptResult) => void
  let rejectPrompt!: (error: Error) => void
  const result = new Promise<PromptResult>((resolve, reject) => {
    resolvePrompt = resolve
    rejectPrompt = reject
  })
  const controller = new AbortController()
  const run = new HansRun({
    sessionID,
    slash: command !== undefined,
    abortStream: () => controller.abort(),
    callbacks: {
      emit: (type, data) => {
        deps.events.emit(type, data)
      },
      now: () => deps.now(),
      sanitize: (text) => deps.client.sanitize(text),
      onAccepted: (messageID) => resolvePrompt({ messageID }),
      onPreError: (message, code) => {
        rejectPrompt(
          new BackendError(
            code,
            message.length > 0 ? message : "Hans rejected the prompt",
          ),
        )
      },
    },
  })
  deps.activeRuns.set(sessionID, run)

  const consume = (async () => {
    try {
      const response: Response = await new Promise<Response>((resolve, reject) => {
        let headerTimer: ReturnType<typeof setTimeout> | undefined
        if (deps.client.streamIdleTimeoutMs > 0) {
          headerTimer = setTimeout(() => {
            controller.abort()
            reject(new BackendError("unavailable", "Hans backend timed out"))
          }, deps.client.streamIdleTimeoutMs)
        }
        deps.client
          .openStream("POST", path, body, controller.signal)
          .then(
            (value) => {
              if (headerTimer !== undefined) clearTimeout(headerTimer)
              resolve(value)
            },
            (error) => {
              if (headerTimer !== undefined) clearTimeout(headerTimer)
              reject(error)
            },
          )
      })
      await readHansSse(response, (frame) => run.onFrame(frame), {
        idleTimeoutMs: deps.client.streamIdleTimeoutMs,
        signal: controller.signal,
        abort: () => controller.abort(),
      })
      run.finish()
      if (run.needsCommandID) {
        // `/command` streams emit no `user` frame and may skip `note`; the
        // stored command row is the only reliable acceptance id.
        let adopted: string | undefined
        try {
          const detail = await deps.client.requestJson<unknown>(
            "GET",
            `/api/sessions/${encodeURIComponent(sessionID)}`,
          )
          deps.onSessionRead(detail, sessionID)
          const messages = asRecord(detail)?.messages
          if (Array.isArray(messages)) {
            for (let i = messages.length - 1; i >= 0; i -= 1) {
              const message = asRecord(messages[i])
              if (message?.role !== "command") continue
              adopted = idText(message.id)
              if (adopted) break
            }
          }
        } catch {
          adopted = undefined
        }
        run.adoptCommand(adopted ?? deps.nextCommandID())
      }
    } catch (error) {
      const mapped =
        error instanceof BackendError
          ? error
          : new BackendError("unavailable", "Hans backend stream failed")
      run.reject(mapped.message, mapped.code)
    } finally {
      if (deps.activeRuns.get(sessionID) === run) deps.activeRuns.delete(sessionID)
    }
  })()
  void consume
  return result
}
