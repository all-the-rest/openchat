import { beforeEach, describe, expect, it } from "vitest"
import { gateReloadAction } from "../src/auth/header-mode"

describe("gate reload", () => {
  beforeEach(() => sessionStorage.clear())

  it("runs an automatic reload only once per page realm", () => {
    expect(gateReloadAction()).toBe("navigate")
    // The marker survives the reload: a dead gate cannot loop.
    expect(gateReloadAction()).toBe("blocked")
  })

  it("always reloads the current URL for a manual click", () => {
    expect(gateReloadAction()).toBe("navigate")
    // The user asked again: honest action instead of a silent no-op, and the
    // current URL keeps an invite fragment or share path intact.
    expect(gateReloadAction("manual")).toBe("reload")
    expect(gateReloadAction("manual")).toBe("reload")
  })
})
