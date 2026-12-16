import { describe, expect, it } from "vitest"
import { json, login, makeServer } from "./helpers"

/**
 * The `artifacts.origin` field of `/api/info` (#104), split from
 * `artifacts.test.ts` to hold the file-length gate. The origin is derived
 * server-side from the configured `ARTIFACT_HOST_URL` — the same base the
 * signed URLs are minted on — so the web pin cannot drift from minting.
 */

const HOST = "http://artifacts.example:4100"
const KEY = "test-artifact-signing-key-0123456789"

describe("artifact origin in /api/info (#104)", () => {
  it("reports the configured artifact origin for the web pin", async () => {
    const server = makeServer({ env: { ARTIFACT_HOST_URL: HOST, ARTIFACT_SIGNING_KEY: KEY } })
    const cookie = await login(server)
    const body = await json<{ artifacts: { available: boolean; origin: string | null } }>(
      await server.app.request("/api/info", { headers: { cookie } }),
    )
    // HOST carries a port and no path: the origin is the same value the
    // signed URLs are minted on.
    expect(body.artifacts).toEqual({ available: true, origin: HOST })
  })

  it("strips a host path prefix from the reported artifact origin", async () => {
    const server = makeServer({
      env: {
        ARTIFACT_HOST_URL: "http://artifacts.example:4100/prefix/",
        ARTIFACT_SIGNING_KEY: KEY,
      },
    })
    const cookie = await login(server)
    const body = await json<{ artifacts: { available: boolean; origin: string | null } }>(
      await server.app.request("/api/info", { headers: { cookie } }),
    )
    expect(body.artifacts).toEqual({ available: true, origin: "http://artifacts.example:4100" })
  })
})
