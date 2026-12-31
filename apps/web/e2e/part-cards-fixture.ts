import type { Page } from "@playwright/test"

type PartCardsSseHook = "long-error" | "long-reasoning" | "hold-completion"

/**
 * Test-only SSE hooks for `part-cards.spec.ts`, installed before app scripts:
 *
 * - `long-error` rewrites the deterministic `error:` message to 80 lines so
 *   the error card contains an intentionally long message (plain JSON text, so no
 *   escaping is needed).
 * - `long-reasoning` replaces the first `session.reasoning.delta` of each part
 *   with 80 long lines (and empties the rest) so the reasoning panel overflows
 *   its 384 px React panel.
 * - `hold-completion` holds the deterministic fake reasoning turn's
 *   completion until the test has observed the live React disclosure and
 *   explicitly releases it. Subsequent events are delivered normally.
 */
export async function installPartCardsSseHook(
  page: Page,
  hook: PartCardsSseHook,
): Promise<void> {
  const short = "The provider failed before it could answer."
  const long = Array.from(
    { length: 80 },
    (_, i) => `Line ${i}: the provider failed before it could answer.`,
  ).join(" ")
  const longReasoning = Array.from(
    { length: 80 },
    (_, i) => `Reasoning line ${i}: ${"r".repeat(120)}`,
  ).join("\n")
  await page.addInitScript(
    ({ hook, short, long, longReasoning }) => {
      // Patch the EventTarget methods on EventSource.prototype: EventSource's
      // own overloaded addEventListener signature cannot be assigned a single
      // wrapper without `any`, while EventTarget's signature is unambiguous.
      const proto: EventTarget = EventSource.prototype
      const originalAdd = EventTarget.prototype.addEventListener
      const originalRemove = EventTarget.prototype.removeEventListener
      const wrapped = new WeakMap<EventListenerOrEventListenerObject, EventListener>()
      const seenReasoningParts = new Set<string>()
      let holdCompletion = false
      const held: Array<() => void> = []
      let released = false
      if (hook === "hold-completion") {
        const fixture = window as Window & { __releasePartCardsCompletion?: () => void }
        fixture.__releasePartCardsCompletion = () => {
          released = true
          for (const deliver of held.splice(0)) deliver()
          holdCompletion = false
        }
      }

      const wrap = (listener: EventListenerOrEventListenerObject): EventListener => {
        const existing = wrapped.get(listener)
        if (existing) return existing
        const deliver = function (this: EventTarget, event: Event) {
          if (typeof listener === "function") listener.call(this, event)
          else listener.handleEvent(event)
        }
        const fn = function (this: EventTarget, event: Event) {
          const data = (event as MessageEvent).data
          if (event.type === "message" && typeof data === "string") {
            if (hook === "long-error" && data.includes(short)) {
              deliver.call(
                this,
                new MessageEvent(event.type, {
                  // The same error text occurs in live fields and the durable part.
                  data: data.replaceAll(short, long),
                  lastEventId: (event as MessageEvent).lastEventId,
                  origin: (event as MessageEvent).origin,
                }),
              )
              return
            }
            if (
              hook === "long-reasoning" &&
              (data.includes('"session.reasoning.delta"') ||
                data.includes('"session.message.completed"'))
            ) {
              const parsed = JSON.parse(data) as {
                type?: string
                data?: {
                  partID?: string
                  delta?: string
                  message?: { parts?: Array<{ type?: string; text?: string }> }
                }
              }
              let rewritten = false
              if (
                parsed?.type === "session.reasoning.delta" &&
                typeof parsed.data?.delta === "string"
              ) {
                const partID = parsed.data.partID ?? ""
                const first = !seenReasoningParts.has(partID)
                seenReasoningParts.add(partID)
                parsed.data.delta = first ? longReasoning : ""
                rewritten = true
              } else if (parsed?.type === "session.message.completed") {
                // `fold.ts` merges the authoritative snapshot on completion,
                // so the reasoning part there must carry the same long text.
                for (const part of parsed.data?.message?.parts ?? []) {
                  if (part?.type === "reasoning") {
                    part.text = longReasoning
                    rewritten = true
                  }
                }
              }
              if (rewritten) {
                deliver.call(
                  this,
                  new MessageEvent(event.type, {
                    data: JSON.stringify(parsed),
                    lastEventId: (event as MessageEvent).lastEventId,
                    origin: (event as MessageEvent).origin,
                  }),
                )
                return
              }
            }
            if (hook === "hold-completion" && !released) {
              if (data.includes('"session.reasoning.delta"')) holdCompletion = true
              if (
                holdCompletion &&
                (data.includes('"session.message.completed"') ||
                  data.includes('"session.execution.succeeded"') ||
                  data.includes('"session.execution.failed"') ||
                  data.includes('"session.interrupted"'))
              ) {
                held.push(() => deliver.call(this, event))
                return
              }
            }
          }
          deliver.call(this, event)
        }
        wrapped.set(listener, fn)
        return fn
      }
      proto.addEventListener = function (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        return originalAdd.call(
          this,
          type,
          listener && (typeof listener === "function" || typeof listener === "object")
            ? wrap(listener)
            : listener,
          options,
        )
      }
      proto.removeEventListener = function (
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | EventListenerOptions,
      ) {
        if (!listener) return
        return originalRemove.call(this, type, wrapped.get(listener) ?? listener, options)
      }
    },
    { hook, short, long, longReasoning },
  )
}

/** Release the synthetic held turn only after the actual streaming UI is visible. */
export async function releasePartCardsCompletion(page: Page): Promise<void> {
  await page.evaluate(() => {
    const fixture = window as Window & { __releasePartCardsCompletion?: () => void }
    if (!fixture.__releasePartCardsCompletion) throw Error("missing synthetic completion hook")
    fixture.__releasePartCardsCompletion()
  })
}
