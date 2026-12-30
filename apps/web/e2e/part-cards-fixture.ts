import type { Page } from "@playwright/test"

type PartCardsSseHook = "long-error" | "long-reasoning" | "hold-completion"

/**
 * Test-only SSE hooks for `part-cards.spec.ts`, installed before app scripts:
 *
 * - `long-error` rewrites the deterministic `error:` message to 80 lines so
 *   the error card overflows its 160 pt seat (plain JSON string text, so no
 *   escaping is needed).
 * - `long-reasoning` replaces the first `session.reasoning.delta` of each part
 *   with 80 long lines (and empties the rest) so the reasoning panel overflows
 *   its 384 pt cap.
 * - `hold-completion` holds `session.message.completed` /
 *   `execution.succeeded` / `failed` / `interrupted` after a reasoning delta
 *   until the native transcript has painted the fake reasoning text and
 *   the bridge's live-region rAF has flushed. `message.completed` is the event
 *   that ends the streaming turn, so holding it keeps the reasoning delta
 *   visible under parallel CI workers even though the fake streams at 15 ms
 *   per chunk.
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
      let releasing = false
      // Wait for the native reasoning paragraph in the assistant card: the
      // Rust runtime paints the delta into the accessibility mirror on a frame.
      // The marker is the normal fake reasoning scenario's streamed text
      // (`REASONING_TEXT` in the fake scenarios), NOT the `long-reasoning`
      // hook's "Reasoning line N:" output — this hook never rewrites deltas,
      // so gating on the long text would hold completion forever.
      const reasoningReady = () =>
        Array.from(document.querySelectorAll('[data-testid="message-assistant"]')).some((node) =>
          (node.textContent ?? "").includes("The user wants a deterministic answer."),
        )
      const release = () => {
        if (releasing || !holdCompletion || !reasoningReady() || held.length === 0) return
        releasing = true
        setTimeout(() => {
          for (const deliver of held.splice(0)) deliver()
          holdCompletion = false
          releasing = false
        }, 700)
      }
      if (hook === "hold-completion") {
        new MutationObserver(release).observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
        })
        setInterval(release, 100)
      }

      const wrap = (listener: EventListenerOrEventListenerObject): EventListener => {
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
                  data: data.replace(short, long),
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
            if (hook === "hold-completion") {
              if (data.includes('"session.reasoning.delta"')) holdCompletion = true
              if (
                holdCompletion &&
                (data.includes('"session.message.completed"') ||
                  data.includes('"session.execution.succeeded"') ||
                  data.includes('"session.execution.failed"') ||
                  data.includes('"session.interrupted"'))
              ) {
                held.push(() => deliver.call(this, event))
                release()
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

/** Captures polite live-region announcements from the Rune web bridge. */
export async function watchPoliteAnnouncements(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __politeAnnouncements?: string[] }
    w.__politeAnnouncements = []
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const target = mutation.target
        const element = target instanceof Element ? target : target.parentElement
        if (!element || element.getAttribute("aria-live") !== "polite") continue
        const text = (element.textContent ?? "").trim()
        if (text) w.__politeAnnouncements?.push(text)
      }
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  })
}
