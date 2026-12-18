import { describe, expect, it } from "vitest"
import { parseSmokeArgs } from "../src/smoke-args"

describe("parseSmokeArgs", () => {
  it("reads flags and falls back to the environment", () => {
    const args = parseSmokeArgs(
      ["--url", "http://127.0.0.1:8787", "--stream-ms", "250", "--forbid", "secret-1"],
      {
        OPENCHAT_PASSWORD: "from-env",
        OPENCHAT_USER: "owner",
        OPENCHAT_ADMIN_EMAIL: "owner@localhost",
        SMOKE_HEARTBEAT_MS: "1500",
      },
    )

    expect(args.url).toBe("http://127.0.0.1:8787")
    expect(args.password).toBe("from-env")
    // Session login takes the admin email; Basic falls back to OPENCHAT_USER.
    expect(args.user).toBe("owner@localhost")
    expect(args.streamMs).toBe(250)
    expect(args.heartbeatMs).toBe(1500)
    expect(args.forbidden).toEqual(["secret-1"])
    expect(args.requireLive).toBe(true)
  })

  it("derives the session login from OPENCHAT_USER when no email is set", () => {
    // The server derives `${OPENCHAT_USER}@localhost`; the bare user name
    // would be rejected by the login route.
    expect(parseSmokeArgs([], { OPENCHAT_USER: "deploy" }).user).toBe("deploy@localhost")
    expect(parseSmokeArgs([], {}).user).toBe("owner@localhost")
    // The env examples export the key empty, which must not override the user.
    expect(
      parseSmokeArgs([], { OPENCHAT_ADMIN_EMAIL: "", OPENCHAT_USER: "owner" }).user,
    ).toBe("owner@localhost")
  })

  it("uses OPENCHAT_USER in Basic mode even when an email is configured", () => {
    const args = parseSmokeArgs([], {
      AUTH_MODE: "basic",
      OPENCHAT_ADMIN_EMAIL: "owner@localhost",
      OPENCHAT_USER: "edge-user",
    })
    expect(args.user).toBe("edge-user")
  })

  it("knows --allow-fake, ignores a bare -- and rejects bad input", () => {
    expect(parseSmokeArgs(["--allow-fake"], {}).requireLive).toBe(false)
    // A bare `--` from `pnpm run … --` is not an argument.
    expect(parseSmokeArgs(["--", "--allow-fake"], {}).requireLive).toBe(false)
    expect(() => parseSmokeArgs(["--nope"], {})).toThrow("Unknown argument")
    expect(() => parseSmokeArgs(["--stream-ms", "abc"], {})).toThrow("--stream-ms")
    expect(() => parseSmokeArgs(["--heartbeat-ms"], {})).toThrow("requires a value")
    expect(() => parseSmokeArgs([], { SMOKE_STREAM_MS: "0" })).toThrow("SMOKE_STREAM_MS")
  })
})
