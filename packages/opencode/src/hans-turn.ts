import { EVENT } from "@openchat/contracts"
import type { PromptInput, PromptResult } from "./index"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import type { HansEvents } from "./hans-events"
import { HansRun } from "./hans-run"
import { readHansSse, yieldTurn } from "./hans-sse"
import { asRecord, boundedId, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"

export interface HansPromptDeps {
  client: HansClient
  events: HansEvents
  model?: string
  /** Read model ids from the catalogue; a missing id triggers one refresh. */
  catalogueIDs?: (requestedModel: string) => Promise<string[]>
  activeRuns: Map<string, HansRun>
  /** Sessions whose active run Hans accepted; cleared with activeRuns. */
  acceptedRuns: Set<string>
  sessionAgents: Map<string, string>
  nextCommandID(): string
  now(): number
  onSessionRead(raw: unknown, fallbackID?: string): void
  /** At-most-once guard shared with the local reply path. */
  claimGateReply?: (type: string, id: string) => boolean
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
export async function runHansPrompt(
  deps: HansPromptDeps,
  sessionID: string,
  input: PromptInput,
): Promise<PromptResult> {
  if (input.variant !== undefined || input.modelRef?.variant !== undefined) {
    throw new BackendError(
      "unsupported",
      "Hans does not support prompt variants yet (hans#53)",
    )
  }
  const requestedModel = input.modelRef?.modelID ?? input.model
  if (requestedModel !== undefined) {
    if (deps.catalogueIDs) {
      const ids = await deps.catalogueIDs(requestedModel)
      if (!ids.includes(requestedModel)) {
        throw new BackendError(
          "invalid",
          `Hans model catalogue does not include ${deps.client.sanitize(requestedModel)} (hans#53)`,
        )
      }
    } else if (deps.model) {
      if (requestedModel !== deps.model) {
        throw new BackendError(
          "invalid",
          `Hans only serves the configured model ${deps.model} (hans#53)`,
        )
      }
    } else {
      throw new BackendError(
        "invalid",
        "Hans has no configured model to select against (hans#53)",
      )
    }
  }
  if (input.agent !== undefined) {
    const tracked = deps.sessionAgents.get(sessionID)
    if (tracked !== undefined && tracked !== input.agent) {
      throw new BackendError(
        "unsupported",
        "Hans cannot switch the agent mid-session; start a new chat (hans#53)",
      )
    }
  }
  const trimmed = input.text.trim()
  const command = splitCommand(trimmed)
  // Hans clients escape a literal leading slash as `//text` and strip one
  // slash before sending it as a normal message.
  const content = trimmed.startsWith("//") ? trimmed.slice(1) : trimmed

  if (deps.activeRuns.has(sessionID)) {
    if (input.delivery !== "queue") {
      throw new BackendError("conflict", "A turn is already running in this session")
    }
    if (command) {
      // Hans' command route has no queue flag; only normal messages queue.
      throw new BackendError(
        "conflict",
        "Hans cannot queue slash commands in a running session (hans#57)",
      )
    }
    if (!deps.acceptedRuns.has(sessionID)) {
      // activeRuns is set before Hans accepts the turn; forwarding a queue
      // request now would race a not-yet-busy host into opening a turn SSE.
      throw new BackendError(
        "conflict",
        "A turn is still starting in this session",
      )
    }
    // Forward the queue intent to Hans instead of inventing a local queue;
    // the handler answers 202 {id,status:"queued",position} for a busy run.
    const raw = await deps.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/messages`,
      {
        content,
        ...(requestedModel !== undefined ? { model: requestedModel } : {}),
        delivery: "queue",
      },
    )
    return normalizeQueuedPrompt(raw, deps.client.sanitize)
  }

  const path = `/api/sessions/${encodeURIComponent(sessionID)}/${
    command ? "command" : "messages"
  }`
  const body = command
    ? { command: command.command, arguments: command.arguments }
    : {
        content,
        ...(requestedModel !== undefined ? { model: requestedModel } : {}),
      }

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
        if (type === EVENT.permissionReplied || type === EVENT.formReplied) {
          const id =
            type === EVENT.permissionReplied
              ? (typeof data.requestID === "string" ? data.requestID : "")
              : (typeof data.id === "string" ? data.id : "")
          if (
            id.length === 0 ||
            (deps.claimGateReply !== undefined && !deps.claimGateReply(type, id))
          ) {
            return
          }
        }
        deps.events.emit(type, data)
      },
      now: () => deps.now(),
      sanitize: (text) => deps.client.sanitize(text),
      sanitizeStream: (text) => deps.client.sanitizeStream(text),
      splitStream: (text) => deps.client.splitStream(text),
      onAccepted: (messageID) => {
        deps.acceptedRuns.add(sessionID)
        resolvePrompt({ messageID })
      },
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
      let framesSinceYield = 0
      await readHansSse(
        response,
        (frame) => {
          const keepGoing = run.onFrame(frame)
          if (!keepGoing) return false
          framesSinceYield += 1
          if (framesSinceYield < 64) return true
          framesSinceYield = 0
          // Yield like the global path so subscribers drain inside one
          // coalesced chunk instead of sealing at the 256-event buffer.
          return yieldTurn()
        },
        {
          idleTimeoutMs: deps.client.streamIdleTimeoutMs,
          signal: controller.signal,
          abort: () => controller.abort(),
        },
      )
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
      let mapped =
        error instanceof BackendError
          ? error
          : new BackendError("unavailable", "Hans backend stream failed")
      // Hans refuses turns on a paused session with a fixed 409; pin the
      // wording so no upstream text crosses beyond the sanitized check.
      if (mapped.code === "conflict" && /paused/i.test(mapped.message)) {
        mapped = new BackendError("conflict", "session is paused")
      }
      run.reject(mapped.message, mapped.code)
    } finally {
      if (deps.activeRuns.get(sessionID) === run) {
        deps.activeRuns.delete(sessionID)
        deps.acceptedRuns.delete(sessionID)
      }
    }
  })()
  void consume
  return result
}

function normalizeQueuedPrompt(
  raw: unknown,
  sanitize: Sanitize,
): PromptResult {
  const record = asRecord(raw)
  const rawId =
    record && record.status === "queued" ? idText(record.id) : undefined
  const id = rawId ? boundedId(sanitize(rawId)) : undefined
  if (!id) {
    throw new BackendError(
      "unavailable",
      "Hans backend returned an invalid queue response",
    )
  }
  return { messageID: id, queued: true }
}
