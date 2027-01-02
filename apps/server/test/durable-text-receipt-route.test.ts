import { describe, expect, it, vi } from "vitest"
import { BackendError, currentHansUser } from "@openchat/opencode"
import { login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const input = { operationId: "run-1000-fixture", content: "\u0085ordinary text\u0085", model: "fake/echo" }
const observed = { operationId: input.operationId, status: "started-or-unknown", receiptId: "receipt-1", messageID: "17" }
const path = "/api/sessions/fixture/receipt"
function setup() {
  const server = makeServer()
  const owned = vi.fn(async () => currentHansUser() === server.principal ? ["fixture"] : [])
  const support = vi.fn(async () => true)
  const observe = vi.fn(async (_id: string, _input: unknown) => observed)
  const prompt = vi.spyOn(server.backend, "prompt")
  Object.assign(server.backend, { listOwnedSessionIDs: owned, durableTextReceiptObservationSupported: support, observeDurableText: observe })
  const post = (cookie: string, value: unknown = input, target = path) => server.app.request(target, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(value),
  })
  return { server, owned, support, observe, prompt, post }
}

describe("durable text receipt observation route", () => {
  it("uses the current owner principal, preserves the exact input and sends no prompt", async () => {
    const { server, owned, support, observe, prompt, post } = setup()
    const admin = await login(server)
    const result = await post(admin)
    expect(result.status).toBe(200)
    expect(result.headers.get("cache-control")).toBe("no-store")
    expect(await result.json()).toEqual(observed)
    expect(owned).toHaveBeenCalledWith({ requireComplete: true })
    expect(support).toHaveBeenCalledOnce()
    expect(observe).toHaveBeenCalledWith("fixture", input)
    expect(prompt).not.toHaveBeenCalled()
  })

  it("does not consult the receipt port on unknown, foreign or shared-readable ownership", async () => {
    const { server, support, observe, prompt, post } = setup()
    const admin = await login(server)
    server.accounts.createUser({ email: "member@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const member = await login(server, "secret-password", "member@example.test")
    expect((await post("", input)).status).toBe(401)
    expect((await post(member)).status).toBe(404)
    expect((await post(admin, input, "/api/sessions/unknown/receipt")).status).toBe(404)
    expect(support).not.toHaveBeenCalled()
    expect(observe).not.toHaveBeenCalled()
    expect(prompt).not.toHaveBeenCalled()
  })

  it("rejects malformed, non-text and invented request fields before backend reads", async () => {
    const { server, owned, support, observe, post } = setup()
    const admin = await login(server)
    for (const body of [
      { ...input, queue: true }, { ...input, operationId: input.operationId + "\n" },
      { ...input, content: "\u0085 " }, { ...input, model: "" },
      { ...input, operationId: "run-9223372036854775808-excess" },
      { ...input, content: "x".repeat(32_001) },
    ]) expect((await post(admin, body)).status).toBe(400)
    expect(owned).not.toHaveBeenCalled()
    expect(support).not.toHaveBeenCalled()
    expect(observe).not.toHaveBeenCalled()
  })

  it("refuses unsupported and ambiguous owner evidence without observation", async () => {
    const { server, owned, support, observe, post } = setup()
    const admin = await login(server)
    owned.mockResolvedValueOnce(["fixture", "fixture"])
    expect((await post(admin)).status).toBe(502)
    owned.mockRejectedValueOnce(new BackendError("unavailable", "fixture outage"))
    expect((await post(admin)).status).toBe(502)
    support.mockResolvedValueOnce(false)
    expect((await post(admin)).status).toBe(501)
    expect(observe).not.toHaveBeenCalled()
  })

  it("fails closed in account mode using an installation-wide Hans credential", async () => {
    const server = makeServer({ env: { BACKEND_MODE: "hans", HANS_PASSWORD: "fixture-password", HANS_SSO_HEADER: "" } })
    const owned = vi.fn(async () => ["fixture"])
    const support = vi.fn(async () => true)
    const observe = vi.fn(async () => observed)
    Object.assign(server.backend, { listOwnedSessionIDs: owned, durableTextReceiptObservationSupported: support, observeDurableText: observe })
    const admin = await login(server)
    const result = await server.app.request(path, {
      method: "POST", headers: { cookie: admin, "content-type": "application/json" }, body: JSON.stringify(input),
    })
    expect(result.status).toBe(501)
    expect(owned).not.toHaveBeenCalled()
    expect(support).not.toHaveBeenCalled()
    expect(observe).not.toHaveBeenCalled()
  })

  it("keeps every nonreceipt state distinct, rejects altered result identity and malformed evidence", async () => {
    const { server, observe, prompt, post } = setup()
    const admin = await login(server)
    for (const status of ["not-observed", "expired", "conflict"]) {
      const result = { operationId: input.operationId, status }
      observe.mockResolvedValueOnce(result as typeof observed)
      expect(await (await post(admin)).json()).toEqual(result)
    }
    for (const result of [{ ...observed, operationId: "run-1000-other" }, { ...observed, messageID: "1\n" }, { ...observed, extra: true }]) {
      observe.mockResolvedValueOnce(result)
      expect((await post(admin)).status).toBe(502)
    }
    observe.mockRejectedValueOnce(new BackendError("not_found", "deleted"))
    expect((await post(admin)).status).toBe(404)
    expect(prompt).not.toHaveBeenCalled()
  })
})
