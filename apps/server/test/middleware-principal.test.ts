import { Hono } from "hono"
import { describe, expect, it } from "vitest"
import { currentHansUser } from "@openchat/opencode"

import type { AppEnv } from "../src/app"
import { authSettings, registerAuthentication } from "../src/middleware"
import { FixedWindowThrottle } from "../src/throttle"
import { basicHeader, makeConfig } from "./helpers"

describe("principal hooks", () => {
  it("ensures the hub inside the principal context", async () => {
    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = new Hono<AppEnv>()
    const calls: Array<{ principal: string; context: string | undefined }> = []
    registerAuthentication(app, authSettings(config), {
      config,
      loginThrottle: new FixedWindowThrottle(),
      ensurePrincipal: (principal) =>
        calls.push({ principal, context: currentHansUser() }),
    })
    app.get("/api/sessions", (c) => c.json({ ok: true }))
    app.get("/api/sessions/:id/messages", (c) => c.json({ ok: true }))
    const headers = { authorization: basicHeader() }

    await app.request("/api/sessions", { headers })
    await app.request("/api/sessions/ses_1/messages", { headers })

    // Both requests run inside runWithHansUser, so the hub they create
    // inherits the authenticated identity. The path alone records nothing:
    // session ownership comes only from a backend read (see sessions.test).
    expect(calls).toEqual([
      { principal: "owner", context: "owner" },
      { principal: "owner", context: "owner" },
    ])
  })

  it("does not ensure a hub for an unauthenticated request", async () => {
    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = new Hono<AppEnv>()
    const calls: string[] = []
    registerAuthentication(app, authSettings(config), {
      config,
      loginThrottle: new FixedWindowThrottle(),
      ensurePrincipal: (principal) => calls.push(principal),
    })
    app.get("/api/sessions/:id/messages", (c) => c.json({ ok: true }))

    expect((await app.request("/api/sessions/ses_1/messages")).status).toBe(401)

    expect(calls).toEqual([])
  })
})
