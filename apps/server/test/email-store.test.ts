import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { EMAIL_SENDER_POLICY_DEFAULT } from "@openchat/contracts"
import {
  EmailError,
  EmailStore,
  emptyEmailSettings,
  newEmailAccountId,
  publicEmailAccount,
  type StoredEmailAccount,
  type StoredEmailSettings,
} from "../src/email-store"
import { renderEmailMcp, writeEmailSidecar } from "../src/email-sidecar"

const KEY = Buffer.alloc(32, 7)
const OTHER_KEY = Buffer.alloc(32, 9)
const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function dirs(): { dir: string; mcpDir: string } {
  const dir = mkdtempSync(join(tmpdir(), "openchat-email-store-"))
  created.push(dir)
  return { dir, mcpDir: join(dir, "mcp") }
}

function store(root = dirs(), key = KEY): EmailStore {
  return new EmailStore({ dir: root.dir, key, now: () => 1_700_000_000_000 })
}

function account(overrides: Partial<StoredEmailAccount> = {}): StoredEmailAccount {
  return {
    id: newEmailAccountId(),
    label: "Work",
    address: "me@example.com",
    username: "me@example.com",
    imap: { host: "imap.example.com", port: 993, secure: true },
    smtp: { host: "smtp.example.com", port: 465, secure: true },
    authKind: "password",
    secret: { password: "super-secret-app-password" },
    draftsFolder: "Drafts",
    sentFolder: "Sent",
    allowDelete: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

describe("EmailStore", () => {
  it("round-trips through an encrypted 0600 file that holds no plaintext secret", async () => {
    const root = dirs()
    const mail = store(root)
    const row = account()
    await mail.update("u_owner", (current) => ({
      ...current,
      accounts: [row],
      policy: { ...EMAIL_SENDER_POLICY_DEFAULT, allow: ["friend@example.com"] },
    }))

    const file = mail.fileFor("u_owner")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const raw = readFileSync(file, "utf8")
    expect(raw).not.toContain("super-secret-app-password")
    expect(raw).not.toContain("imap.example.com")
    expect(raw).not.toContain("friend@example.com")

    const loaded = await mail.load("u_owner")
    expect(loaded.accounts).toHaveLength(1)
    expect(loaded.accounts[0]?.secret.password).toBe("super-secret-app-password")
    expect(loaded.policy.allow).toEqual(["friend@example.com"])
  })

  it("keeps principals isolated: another user reads an empty store", async () => {
    const root = dirs()
    const mail = store(root)
    await mail.update("u_a", (current) => ({ ...current, accounts: [account()] }))
    expect((await mail.load("u_a")).accounts).toHaveLength(1)
    expect((await mail.load("u_b")).accounts).toHaveLength(0)
    expect(mail.fileFor("u_a")).not.toBe(mail.fileFor("u_b"))
  })

  it("binds the ciphertext to its principal: a copied file does not decrypt", async () => {
    const mail = store()
    await mail.update("u_a", (current) => ({ ...current, accounts: [account()] }))
    const target = mail.fileFor("u_b")
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(mail.fileFor("u_a"), target)
    await expect(mail.load("u_b")).rejects.toMatchObject({
      code: "unavailable",
      message: "The email store key does not match the stored data",
    })
  })

  it("serializes concurrent read-modify-writes instead of losing one", async () => {
    const mail = store()
    await Promise.all([
      mail.update("u_owner", (current) => ({ ...current, accounts: [...current.accounts, account()] })),
      mail.update("u_owner", (current) => ({ ...current, accounts: [...current.accounts, account()] })),
    ])
    expect((await mail.load("u_owner")).accounts).toHaveLength(2)
  })

  it("fails closed with one fixed error on a wrong key or a tampered file", async () => {
    const root = dirs()
    await store(root).update("u_owner", (current) => ({ ...current, accounts: [account()] }))
    const wrong = new EmailStore({ dir: root.dir, key: OTHER_KEY })
    await expect(wrong.load("u_owner")).rejects.toMatchObject({
      code: "unavailable",
      message: "The email store key does not match the stored data",
    })

    const file = store(root).fileFor("u_owner")
    // Always change the first ciphertext character: overwriting it with a
    // literal "A" is a no-op when the random base64 already starts with "A"
    // (1/64 flake), leaving a valid envelope behind.
    const original = readFileSync(file, "utf8")
    const first = /"data":"(.)/.exec(original)?.[1]
    expect(first).toBeDefined()
    const tampered = original.replace(/"data":"(.)/, `"data":"${first === "A" ? "B" : "A"}`)
    expect(tampered).not.toBe(original)
    writeFileSync(file, tampered)
    await expect(store(root).load("u_owner")).rejects.toBeInstanceOf(EmailError)
  })

  it("aborts an update when the mutator refuses (no file written)", async () => {
    const mail = store()
    await expect(
      mail.update("u_owner", () => {
        throw new EmailError("limit", "The mailbox limit is reached")
      }),
    ).rejects.toMatchObject({ code: "limit" })
    expect((await mail.load("u_owner")).accounts).toHaveLength(0)
  })

  it("projects an account without its secret", () => {
    const summary = publicEmailAccount(account())
    expect(summary.hasSecret).toBe(true)
    expect(JSON.stringify(summary)).not.toContain("super-secret-app-password")
    expect(Object.keys(summary)).not.toContain("secret")
  })

  it("renders env-var names into the config and the values only into secrets", async () => {
    const mail = store()
    const row = account()
    const record = { ...emptyEmailSettings(), accounts: [row] }
    const rendered = renderEmailMcp(record)
    const config = JSON.stringify(rendered.config)
    expect(config).not.toContain("super-secret-app-password")
    expect(config).toContain(`EMAIL_MCP_${row.id.toUpperCase()}_PASSWORD`)
    expect(rendered.secrets[`EMAIL_MCP_${row.id.toUpperCase()}_PASSWORD`]).toBe(
      "super-secret-app-password",
    )
    // Upstream shape: one account keyed by the stable id, both endpoints authed.
    const accounts = rendered.config.accounts as Record<string, { imap: { auth: object } }>
    expect(Object.keys(accounts)).toEqual([row.id])
    expect(accounts[row.id]?.imap.auth).toMatchObject({ method: "password", user: row.username })
    // Deny-by-default policy is carried verbatim.
    expect((rendered.config.security as { send: { allow: unknown[] } }).send.allow).toEqual([])
  })

  it("renders oauth2 token env names for the sidecar", () => {
    const mail = store()
    const row = account({
      authKind: "oauth2",
      secret: {
        accessToken: "access-value",
        refreshToken: "refresh-value",
        clientId: "client-id",
        clientSecret: "client-secret",
        tokenUrl: "https://accounts.example.com/token",
        scope: "mail",
      },
    })
    const rendered = renderEmailMcp({ ...emptyEmailSettings(), accounts: [row] })
    const prefix = `EMAIL_MCP_${row.id.toUpperCase()}`
    const config = JSON.stringify(rendered.config)
    expect(config).toContain(`${prefix}_ACCESS_TOKEN`)
    expect(config).toContain(`${prefix}_REFRESH_TOKEN`)
    expect(config).toContain(`${prefix}_CLIENT_SECRET`)
    expect(config).toContain("https://accounts.example.com/token")
    expect(config).not.toContain("access-value")
    expect(rendered.secrets[`${prefix}_ACCESS_TOKEN`]).toBe("access-value")
    expect(rendered.secrets[`${prefix}_CLIENT_SECRET`]).toBe("client-secret")
  })

  it("atomically writes one private revision and keeps config free of secret values", async () => {
    const root = dirs()
    const mail = store(root)
    const record = { ...emptyEmailSettings(), accounts: [account()], revision: "a".repeat(32) }
    await writeEmailSidecar(root.mcpDir, record)
    const file = join(root.mcpDir, "revision.json")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const revision = JSON.parse(readFileSync(file, "utf8"))
    expect(revision.revision).toBe(record.revision)
    expect(JSON.stringify(revision.config)).not.toContain("super-secret-app-password")
    expect(JSON.stringify(revision.secrets)).toContain("super-secret-app-password")
    const inode = statSync(file).ino
    await writeEmailSidecar(root.mcpDir, record)
    expect(statSync(file).ino).toBe(inode)
  })
  it("serializes publication with concurrent canonical edits", async () => {
    const root = dirs(), mail = store(root)
    let release!: () => void
    let entered!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const started = new Promise<void>((resolve) => { entered = resolve })
    const seen: string[] = []
    const publish = async (record: StoredEmailSettings) => {
      seen.push(record.revision ?? "")
      if (seen.length === 1) { entered(); await gate }
      await writeEmailSidecar(root.mcpDir, record)
    }
    const a = mail.update("u_owner", (current) => ({ ...current, accounts: [...current.accounts, account()] }), publish)
    await started
    const b = mail.update("u_owner", (current) => ({ ...current, accounts: [...current.accounts, account()] }), publish)
    expect(seen).toHaveLength(1)
    release()
    const [, latest] = await Promise.all([a, b])
    const revision = JSON.parse(readFileSync(join(root.mcpDir, "revision.json"), "utf8"))
    expect(revision.revision).toBe(latest.revision)
    expect(Object.keys(revision.config.accounts)).toHaveLength(2)
    expect(seen).toHaveLength(2)
  })

  it("reconciles the latest canonical owner revision after a failed publish and restart", async () => {
    const root = dirs(), mail = store(root)
    const publish = (record: StoredEmailSettings) => writeEmailSidecar(root.mcpDir, record)
    const previous = await mail.update("u_owner", (current) => ({ ...current, accounts: [account()] }), publish)
    const file = join(root.mcpDir, "revision.json")
    const before = readFileSync(file, "utf8")
    await expect(mail.update("u_owner", (current) => ({ ...current, accounts: [] }), async () => {
      throw new Error("synthetic publication failure")
    })).rejects.toMatchObject({ code: "publication_pending" })
    expect(readFileSync(file, "utf8")).toBe(before)
    const restarted = store(root)
    const canonical = await restarted.load("u_owner")
    expect(canonical.revision).not.toBe(previous.revision)
    const result = await restarted.reconcile("u_owner", publish)
    expect(result.published).toBe(true)
    const revision = JSON.parse(readFileSync(file, "utf8"))
    expect(revision.revision).toBe(canonical.revision)
    expect(revision.config.accounts).toEqual({})
    const inode = statSync(file).ino
    await restarted.reconcile("u_owner", publish)
    expect(statSync(file).ino).toBe(inode)
  })
})
