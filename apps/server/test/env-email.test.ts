import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { isEmailSecretKey, loadEmailEnv } from "../src/env-email"

const KEY = Buffer.alloc(32, 1).toString("base64")

describe("loadEmailEnv", () => {
  it("defaults the data dir beside the account store and disables the surface without a key", () => {
    const env = loadEmailEnv({}, "/data/accounts")
    expect(env).toEqual({
      EMAIL_DATA_DIR: join("/data/accounts", "email"),
      EMAIL_MCP_DIR: join("/data/accounts", "email", "mcp"),
      EMAIL_MCP_STATUS_DIR: join("/data/accounts", "email", "mcp-status"),
      EMAIL_SECRET_KEY: "",
    })
  })

  it("accepts a configured directory with a 32-byte base64 key", () => {
    const env = loadEmailEnv(
      { EMAIL_DATA_DIR: "/mail", EMAIL_MCP_DIR: "/run/email", EMAIL_SECRET_KEY: KEY },
      "/data/accounts",
    )
    expect(env.EMAIL_DATA_DIR).toBe("/mail")
    expect(env.EMAIL_MCP_DIR).toBe("/run/email")
    expect(env.EMAIL_MCP_STATUS_DIR).toBe("/mail/mcp-status")
    expect(env.EMAIL_SECRET_KEY).toBe(KEY)
  })

  it("refuses a half configuration or a key that is not 32 bytes", () => {
    expect(() => loadEmailEnv({ EMAIL_DATA_DIR: "/mail" }, "/data")).toThrow(/EMAIL_SECRET_KEY/)
    expect(() => loadEmailEnv({ EMAIL_SECRET_KEY: Buffer.alloc(16, 1).toString("base64") }, "/data")).toThrow(
      /32 base64/,
    )
    expect(isEmailSecretKey(KEY)).toBe(true)
    expect(isEmailSecretKey("not-a-key")).toBe(false)
  })
})
