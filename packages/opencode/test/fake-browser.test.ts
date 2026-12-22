import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"
import { FakeBrowserSurface } from "../src/fake-browser"
import { FakeHostSwitch } from "../src/fake-host"

const attach = (role?: "viewer" | "controller") => ({
  surface: "browser" as const,
  version: 1,
  ...(role ? { role } : {}),
})

describe("fake browser surface", () => {
  it("names the new attachment in attachment.replaced", async () => {
    const events: Array<{ type: string; data: Record<string, unknown> }> = []
    const surface = new FakeBrowserSurface((type, data) => events.push({ type, data }))
    const first = await surface.attach("s1", attach("controller"))
    const second = await surface.attach("s1", attach("controller"))
    const replaced = events.find((event) => event.type === "attachment.replaced")
    expect(replaced?.data).toMatchObject({
      attachmentID: second.attachmentID,
      replacedAttachmentID: first.attachmentID,
    })
    expect((await surface.list("s1")).map((row) => row.id)).toEqual([second.attachmentID])
  })

  it("lets a controller act under the agent lease and refuses a viewer", async () => {
    const surface = new FakeBrowserSurface()
    const controller = await surface.attach("s1", attach("controller"))
    expect((await surface.control("s1")).control).toBe("agent")
    await expect(
      surface.action("s1", {
        attachmentID: controller.attachmentID,
        action: "click",
        tabID: "tab_1",
        args: { x: 1, y: 2 },
      }),
    ).resolves.toBeUndefined()

    const viewer = await surface.attach("s1", attach("viewer"))
    await expect(
      surface.action("s1", {
        attachmentID: viewer.attachmentID,
        action: "click",
        tabID: "tab_1",
        args: { x: 1, y: 2 },
      }),
    ).rejects.toMatchObject({ code: "conflict" })
  })

  it("requires a controller attachment for the control view", async () => {
    const surface = new FakeBrowserSurface()
    await expect(surface.control("s1")).rejects.toMatchObject({ code: "conflict" })
    await surface.attach("s1", attach("controller"))
    await expect(surface.control("s1")).resolves.toMatchObject({ control: "agent" })
  })

  it("caps viewers at four", async () => {
    const surface = new FakeBrowserSurface()
    for (let index = 0; index < 4; index += 1) {
      await surface.attach("s1", attach("viewer"))
    }
    await expect(surface.attach("s1", attach("viewer"))).rejects.toMatchObject({
      code: "conflict",
    })
  })

  it("is exposed through the fake host switch and hidden while it is down", async () => {
    const backend = new FakeBackend()
    const host = new FakeHostSwitch(backend)
    expect(host.browser).toBe(backend.browser)
    await expect(host.browser?.attach("s1", attach("viewer"))).resolves.toMatchObject({
      role: "viewer",
    })
    host.setHostDown(true)
    expect(host.browser).toBeUndefined()
  })
})
