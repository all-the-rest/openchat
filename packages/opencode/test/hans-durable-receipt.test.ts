import { describe, expect, it } from "vitest"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import { hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"
import { runWithHansUser } from "../src/hans-identity"

const input = { operationId: "run-1000-fixture", content: "synthetic text", model: "fake-model" }
const base = { delivery: "durable", operationId: input.operationId }

describe("read-only durable receipt observation", () => {
  it("counts long interior whitespace but excludes Unicode padding at the byte limit", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ ...base, status: "not-observed" }))
    const content = `\u0085a${" ".repeat(128 * 1024 - 2)}b\u3000`
    await backend.observeDurableText("fixture", { ...input, content })
    await rejectsWith(backend.observeDurableText("fixture", { ...input, content: "x" + content }), "invalid")
    expect(calls.map(call => call.body)).toEqual([{ ...base, ...input, content }])
    backend.dispose()
  })

  propTest("rejects Unicode whitespace alone but preserves BOM as content", property(
    gen.array(gen.constantFrom(" ", "\t", "\n", "\u0085", "\u00a0", "\u2028", "\u3000"), { minLength: 1, maxLength: 16 }),
    async (chars) => {
      const { backend, calls } = hansBackend(() => jsonResponse({ ...base, status: "not-observed" }))
      const padding = chars.join("")
      try {
        await rejectsWith(backend.observeDurableText("fixture", { ...input, content: padding }), "invalid")
        const content = `${padding}\ufeff${padding}`
        await backend.observeDurableText("fixture", { ...input, content })
        expect(calls.map(call => call.body)).toEqual([{ ...base, ...input, content }])
      } finally {
        backend.dispose()
      }
    },
  ))

  it("uses only the receipt route and preserves the exact submitted body", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ ...base, status: "started-or-unknown", id: "receipt-1", messageId: 7 }, 202))
    await expect(backend.observeDurableText("fixture/session", input)).resolves.toEqual({ operationId: input.operationId, status: "started-or-unknown", receiptId: "receipt-1", messageID: "7" })
    expect(calls.map(({ method, url, body }) => ({ method, url, body }))).toEqual([{ method: "POST", url: "http://hans.internal:8787/api/sessions/fixture%2Fsession/messages/receipt", body: { delivery: "durable", ...input } }])
    backend.dispose()
  })

  it.each(["completed", "interrupted", "failed"] as const)("accepts exact terminal %s without emitting or resubmitting", async (status) => {
    const { backend, calls } = hansBackend(() => jsonResponse({ ...base, status, id: "receipt-1", messageId: 7 }))
    await expect(backend.observeDurableText("fixture", input)).resolves.toEqual({ operationId: input.operationId, status, receiptId: "receipt-1", messageID: "7" })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url.endsWith("/messages/receipt")).toBe(true)
    backend.dispose()
  })

  it("keeps point-in-time absence and expiry/conflict distinct", async () => {
    const { backend, calls } = hansBackend((_call, index) => index === 0 ? jsonResponse({ ...base, status: "not-observed" }) : jsonResponse({ _tag: index === 1 ? "ReceiptExpired" : "ReceiptConflict", message: "fixture" }, 409))
    await expect(backend.observeDurableText("fixture", input)).resolves.toEqual({ operationId: input.operationId, status: "not-observed" })
    await expect(backend.observeDurableText("fixture", input)).resolves.toEqual({ operationId: input.operationId, status: "expired" })
    await expect(backend.observeDurableText("fixture", input)).resolves.toEqual({ operationId: input.operationId, status: "conflict" })
    expect(calls).toHaveLength(3)
    expect(calls.every(call => call.url.endsWith("/messages/receipt"))).toBe(true)
    backend.dispose()
  })

  it.each([
    { ...base, operationId: "run-1000-different", status: "completed", id: "receipt-1", messageId: 7 },
    { ...base, status: "completed", id: "receipt-1", messageId: 0 },
    { ...base, status: "completed", id: "receipt-1", messageId: Number.MAX_SAFE_INTEGER + 1 },
    { ...base, status: "not-observed", id: "receipt-1" },
    { ...base, status: "invented" },
  ])("rejects malformed or mismatched evidence", async (raw) => {
    const { backend, calls } = hansBackend(() => jsonResponse(raw))
    await rejectsWith(backend.observeDurableText("fixture", input), "unavailable")
    expect(calls).toHaveLength(1)
    backend.dispose()
  })

  it("forwards the original canonical body, including optional model identity", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ ...base, status: "not-observed" }))
    const original = { operationId: input.operationId, content: "\u0085ordinary text\u0085", model: " fixture-model " }
    await backend.observeDurableText("fixture", original)
    expect(calls[0]?.body).toEqual({ delivery: "durable", ...original })
    await backend.observeDurableText("fixture", { operationId: input.operationId, content: "ordinary text" })
    expect(calls[1]?.body).toEqual({ ...base, content: "ordinary text" })
    backend.dispose()
  })

  it("validates the operation identity before transport and retains unrelated conflict", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ _tag: "OtherConflict", message: "fixture" }, 409))
    await rejectsWith(backend.observeDurableText("fixture", { ...input, operationId: input.operationId + "\n" }), "invalid")
    expect(calls).toHaveLength(0)
    await rejectsWith(backend.observeDurableText("fixture", input), "conflict")
    expect(calls).toHaveLength(1)
    backend.dispose()
  })

  it("does not reinterpret owner absence as missing receipt or fall back from SSO", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ _tag: "NotFound", message: "missing" }, 404), { ssoHeader: "X-Test-Principal" })
    await rejectsWith(backend.observeDurableText("fixture", input), "unavailable")
    expect(calls).toHaveLength(0)
    await rejectsWith(runWithHansUser("fixture-owner", () => backend.observeDurableText("fixture", input)), "not_found")
    expect(calls).toHaveLength(1)
    expect(calls[0]?.headers.get("X-Test-Principal")).toBe("fixture-owner")
    expect(calls[0]?.headers.has("authorization")).toBe(false)
    backend.dispose()
  })
})

describe("durable receipt health negotiation", () => {
  it.each([
    [{ ok: true, durableTextSubmission: true, durableTextReceiptObservation: true }, true],
    [{ ok: true, durableTextSubmission: true }, false],
    [{ ok: true, durableTextSubmission: true, durableTextReceiptObservation: "true" }, false],
    [{ ok: false, durableTextSubmission: true, durableTextReceiptObservation: true }, false],
  ] as const)("recognizes only explicit capability evidence", async (health, expected) => {
    const { backend, calls } = hansBackend(() => jsonResponse(health))
    expect(await backend.durableTextReceiptObservationSupported()).toBe(expected)
    expect(calls.map(call => ({ method: call.method, url: call.url }))).toEqual([
      { method: "GET", url: "http://hans.internal:8787/api/health" },
    ])
    backend.dispose()
  })
})
