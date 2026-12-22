import { describe, expect, it } from "vitest"
import { HansBrowserSurface } from "../src/hans-browser"
import { HansHttpError } from "../src/hans-client"
import type { HansClient } from "../src/hans-client"

/** Minimal client double: one scripted answer per call. */
function surfaceWith(answer: () => Promise<unknown>): HansBrowserSurface {
  return new HansBrowserSurface({
    requestJson: answer,
    requestBytes: answer,
    urlFor: (path: string) => `http://hans.test${path}`,
    upgradeHeaders: () => ({}),
  } as unknown as HansClient)
}

const request = { surface: "browser" as const, version: 1 }

describe("Hans browser surface", () => {
  it("fails closed on an unknown role or protocol", async () => {
    const unknownRole = surfaceWith(async () => ({
      attachmentID: "att_1",
      role: "owner",
      protocol: 1,
    }))
    await expect(unknownRole.attach("s1", request)).rejects.toMatchObject({
      code: "unavailable",
    })

    const wrongProtocol = surfaceWith(async () => ({
      attachmentID: "att_1",
      role: "viewer",
      protocol: 2,
    }))
    await expect(wrongProtocol.attach("s1", request)).rejects.toMatchObject({
      code: "unavailable",
    })
  })

  it("keeps a 403 and a 429 with Retry-After distinguishable", async () => {
    const forbidden = surfaceWith(async () => {
      throw new HansHttpError("unavailable", "auth", 403)
    })
    await expect(forbidden.attach("s1", request)).rejects.toMatchObject({ status: 403 })

    const limited = surfaceWith(async () => {
      throw new HansHttpError("unavailable", "limit", 429, undefined, 5)
    })
    await expect(limited.attach("s1", request)).rejects.toMatchObject({
      status: 429,
      retryAfter: 5,
    })
  })
})
