import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"
import { rejectsWith } from "./hans-helpers"

function fake(): FakeBackend {
  return new FakeBackend({ delayMs: 0, now: () => 1_000 })
}

describe("FakeBackend Google sidecar rows (#87)", () => {
  it("refuses reserved names at create; seeded rows still seed and drop by identity", async () => {
    const backend = fake()
    for (const name of ["gmail-mcp", "calendar-mcp"]) {
      const error = await rejectsWith(
        backend.createMcpServer({
          name,
          transport: "url",
          url: "https://example.test/mcp",
        }),
        "invalid",
      )
      expect(error.message).toContain("reserved")
    }
    expect(
      (await backend.listApps()).servers.some((server) => server.name === "gmail-mcp"),
    ).toBe(false)

    // The fake control seeds/drops only its own seeded rows (by identity).
    backend.setGoogleSidecarsForTest(true)
    expect(
      (await backend.listApps()).servers
        .filter((server) => server.name === "calendar-mcp")
        .map((server) => server.title),
    ).toEqual(["Calendar (Google)"])
    backend.setGoogleSidecarsForTest(false)
    expect(
      (await backend.listApps()).servers.some((server) => server.name === "calendar-mcp"),
    ).toBe(false)
  })
})
