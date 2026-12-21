import { describe, expect, it } from "vitest"
import {
  EMAIL_SENDER_POLICY_DEFAULT,
  createMcpServerRequestSchema,
  emailAccountCreateSchema,
  emailAccountUpdateSchema,
  emailSenderPolicySchema,
} from "../src/index"

const passwordAccount = {
  label: "Work",
  address: "me@example.com",
  imap: { host: "imap.example.com", port: 993, secure: true },
  smtp: { host: "smtp.example.com", port: 465, secure: true },
  authKind: "password" as const,
  password: "app-password",
}

describe("email account schemas", () => {
  it("accepts a complete app-password account", () => {
    const parsed = emailAccountCreateSchema.parse(passwordAccount)
    expect(parsed.username).toBeUndefined()
    expect(parsed.draftsFolder).toBeUndefined()
  })

  it("requires the credential its auth kind uses", () => {
    const { password: _password, ...withoutPassword } = passwordAccount
    expect(emailAccountCreateSchema.safeParse(withoutPassword).success).toBe(false)
    expect(
      emailAccountCreateSchema.safeParse({
        ...passwordAccount,
        authKind: "password",
        password: undefined,
        accessToken: "token",
      }).success,
    ).toBe(false)
  })

  it("accepts oauth2 with an access token, or a refresh token plus an https token URL", () => {
    const base = { ...passwordAccount, authKind: "oauth2" as const, password: undefined }
    expect(emailAccountCreateSchema.safeParse({ ...base, accessToken: "a" }).success).toBe(true)
    expect(
      emailAccountCreateSchema.safeParse({
        ...base,
        refreshToken: "r",
        tokenUrl: "https://accounts.example.com/token",
      }).success,
    ).toBe(true)
    // A refresh token without a token URL and a plain-http token URL are both refused.
    expect(emailAccountCreateSchema.safeParse({ ...base, refreshToken: "r" }).success).toBe(false)
    expect(
      emailAccountCreateSchema.safeParse({
        ...base,
        refreshToken: "r",
        tokenUrl: "http://accounts.example.com/token",
      }).success,
    ).toBe(false)
    // The token URL is rendered into the non-secret config: no userinfo.
    expect(
      emailAccountCreateSchema.safeParse({
        ...base,
        refreshToken: "r",
        tokenUrl: "https://user:secret@accounts.example.com/token",
      }).success,
    ).toBe(false)
  })

  it("rejects CR, LF and NUL in values sent to a mail server", () => {
    const bad = (patch: object) =>
      emailAccountCreateSchema.safeParse({ ...passwordAccount, ...patch }).success
    expect(bad({ username: "me@example.com\r\nA2 LOGOUT" })).toBe(false)
    expect(bad({ password: "secret\nA2 LOGOUT" })).toBe(false)
    expect(bad({ password: "secret\u0000" })).toBe(false)
    expect(bad({ username: "me@example.com" })).toBe(true)
  })

  it("rejects a URL in a host field, a bad port and a malformed address", () => {
    const bad = (patch: object) =>
      emailAccountCreateSchema.safeParse({ ...passwordAccount, ...patch }).success
    expect(bad({ imap: { host: "imap://example.com", port: 993, secure: true } })).toBe(false)
    expect(bad({ imap: { host: "imap.example.com", port: 0, secure: true } })).toBe(false)
    expect(bad({ imap: { host: "imap.example.com", port: 70_000, secure: true } })).toBe(false)
    expect(bad({ address: "not-an-address" })).toBe(false)
  })

  it("keeps an update partial and validates a switched auth kind", () => {
    expect(emailAccountUpdateSchema.safeParse({ label: "Personal" }).success).toBe(true)
    expect(emailAccountUpdateSchema.safeParse({}).success).toBe(true)
    expect(emailAccountUpdateSchema.safeParse({ authKind: "password" }).success).toBe(false)
    expect(
      emailAccountUpdateSchema.safeParse({ authKind: "password", password: "p" }).success,
    ).toBe(true)
  })
})

describe("email sender policy schema", () => {
  it("ships deny-by-default with drafts policy off", () => {
    expect(EMAIL_SENDER_POLICY_DEFAULT.allow).toEqual([])
    expect(EMAIL_SENDER_POLICY_DEFAULT.deny).toEqual([])
    expect(EMAIL_SENDER_POLICY_DEFAULT.applyToDrafts).toBe(false)
    expect(emailSenderPolicySchema.safeParse(EMAIL_SENDER_POLICY_DEFAULT).success).toBe(true)
  })

  it("accepts the upstream rule union: literal, domain and regex", () => {
    const parsed = emailSenderPolicySchema.parse({
      ...EMAIL_SENDER_POLICY_DEFAULT,
      allow: ["a@example.com", { domain: "example.com" }, { domain: "*.example.com" }, { regex: "^x@y$" }],
    })
    expect(parsed.allow).toHaveLength(4)
  })

  it("bounds rules and list names", () => {
    expect(
      emailSenderPolicySchema.safeParse({
        ...EMAIL_SENDER_POLICY_DEFAULT,
        allow: Array.from({ length: 101 }, () => "a@example.com"),
      }).success,
    ).toBe(false)
    expect(
      emailSenderPolicySchema.safeParse({
        ...EMAIL_SENDER_POLICY_DEFAULT,
        recipientLists: { "bad name": ["a@example.com"] },
      }).success,
    ).toBe(false)
  })
})

describe("host-owned email sidecar name", () => {
  const server = {
    name: "openchat-email",
    transport: "url" as const,
    url: "http://email-mcp:8807/mcp",
  }

  it("is refused by the create schema", () => {
    const result = createMcpServerRequestSchema.safeParse(server)
    expect(result.success).toBe(false)
    expect(server.name).toBe("openchat-email")
  })

  it("still allows an ordinary name", () => {
    expect(
      createMcpServerRequestSchema.safeParse({ ...server, name: "my-mail" }).success,
    ).toBe(true)
  })
})
