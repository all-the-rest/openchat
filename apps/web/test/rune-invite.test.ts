import { describe, expect, it, vi } from "vitest"
import type { Locale, MessageKey } from "../src/i18n"
import { createInviteService } from "../src/rune/invite"

const TOKEN_A = "tokA/b c+d=e"
const TOKEN_B = "tokB-token"
const ORIGIN = "https://chat.example"
const URL_A = `${ORIGIN}/accept-invite#token=${encodeURIComponent(TOKEN_A)}`
const URL_B = `${ORIGIN}/accept-invite#token=${encodeURIComponent(TOKEN_B)}`

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function setup() {
  const root = document.createElement("div")
  document.body.append(root)
  const createInvite = vi.fn(async () => ({ token: TOKEN_A }))
  const writeText = vi.fn((_text: string): Promise<void> => Promise.resolve())
  const translateStub = vi.fn((locale: Locale, key: MessageKey) => `${locale}:${key}`)
  const service = createInviteService({
    root,
    createInvite,
    clipboard: { writeText },
    // Trailing slash on purpose: the built URL must not double it.
    origin: `${ORIGIN}/`,
    translate: translateStub,
  })
  return { root, service, createInvite, writeText, translateStub }
}

const byId = (root: HTMLElement, id: string) => root.querySelector(`[data-testid="${id}"]`)
const urlInput = (root: HTMLElement) =>
  root.querySelector<HTMLInputElement>('[data-testid="invite-url"]')
const revealEl = (root: HTMLElement) => byId(root, "invite-reveal") as HTMLElement | null
const liveEl = (root: HTMLElement) => byId(root, "invite-live") as HTMLElement | null
const errorEl = (root: HTMLElement) => byId(root, "invite-error") as HTMLElement | null
const copyButton = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('[data-testid="invite-copy"]')

describe("Rune invite create", () => {
  it("reveals the URL once with focus and selection, live region first, never auto-copying", async () => {
    const { root, service, createInvite, writeText } = setup()
    // The live region is mounted before any invite exists.
    const liveAtMount = liveEl(root)
    expect(liveAtMount).not.toBeNull()
    expect(liveAtMount?.textContent).toBe("")
    expect(revealEl(root)?.style.display).toBe("none")

    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(createInvite.mock.calls).toEqual([[]])

    const input = urlInput(root)
    expect(input?.value).toBe(URL_A)
    expect(input?.readOnly).toBe(true)
    expect(input?.getAttribute("aria-label")).toBe("en:invites.revealTitle")
    expect(revealEl(root)?.style.display).toBe("")
    expect(revealEl(root)?.textContent).toContain("en:invites.revealNotice")
    expect(copyButton(root)?.textContent).toBe("en:invites.copy")
    expect(errorEl(root)?.style.display).toBe("none")

    // Same live node, still first in the overlay, now announcing the reveal.
    expect(liveEl(root)).toBe(liveAtMount)
    expect(liveAtMount).not.toBeNull()
    expect(
      liveAtMount!.compareDocumentPosition(revealEl(root)!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(liveAtMount?.textContent).toBe("en:invites.revealNotice")

    expect(document.activeElement).toBe(input)
    expect(input?.selectionStart).toBe(0)
    expect(input?.selectionEnd).toBe(URL_A.length)
    expect(writeText).not.toHaveBeenCalled()
    expect(JSON.stringify(window.localStorage)).not.toContain(TOKEN_A)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(TOKEN_A)
    expect(JSON.stringify(window.localStorage)).not.toContain(URL_A)
  })

  it("clears the prior invite and its DOM synchronously when a new create starts", async () => {
    const { root, service, createInvite } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_A)

    const gate = deferred<{ token: string }>()
    createInvite.mockImplementationOnce(() => gate.promise)
    const pending = service.handle({ action: "create", generation: 2, locale: "en" })
    // Cleared before the new request settles.
    expect(revealEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe("")
    expect(liveEl(root)?.textContent).toBe("")

    gate.resolve({ token: TOKEN_B })
    expect(await pending).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_B)
    expect(revealEl(root)?.style.display).toBe("")
  })

  it("coalesces duplicate creates for the in-flight generation into one request", async () => {
    const { root, service, createInvite } = setup()
    const gate = deferred<{ token: string }>()
    createInvite.mockImplementationOnce(() => gate.promise)
    const first = service.handle({ action: "create", generation: 1, locale: "en" })
    const second = service.handle({ action: "create", generation: 1, locale: "en" })
    expect(createInvite).toHaveBeenCalledTimes(1)
    gate.resolve({ token: TOKEN_A })
    expect(await first).toBe("created")
    expect(await second).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_A)
  })

  it("supersedes an in-flight create with a newer generation and drops the stale token", async () => {
    const { root, service, createInvite } = setup()
    const first = deferred<{ token: string }>()
    const second = deferred<{ token: string }>()
    createInvite
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    const stale = service.handle({ action: "create", generation: 1, locale: "en" })
    const fresh = service.handle({ action: "create", generation: 2, locale: "en" })
    first.resolve({ token: TOKEN_A })
    expect(await stale).toBe("no-invite")
    expect(urlInput(root)?.value).toBe("")
    expect(root.textContent).not.toContain(encodeURIComponent(TOKEN_A))
    second.resolve({ token: TOKEN_B })
    expect(await fresh).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_B)
    expect(createInvite).toHaveBeenCalledTimes(2)
  })

  it("drops the token when the owning generation dismisses while pending", async () => {
    const { root, service, createInvite, writeText } = setup()
    const gate = deferred<{ token: string }>()
    createInvite.mockImplementationOnce(() => gate.promise)
    const pending = service.handle({ action: "create", generation: 1, locale: "en" })
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    gate.resolve({ token: TOKEN_A })
    expect(await pending).toBe("no-invite")
    expect(revealEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe("")
    expect(root.textContent).not.toContain(encodeURIComponent(TOKEN_A))
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("no-invite")
    expect(writeText).not.toHaveBeenCalled()
  })

  it("drops a pre-dismiss token even when the generation number is reused", async () => {
    const { root, service, createInvite } = setup()
    const first = deferred<{ token: string }>()
    const second = deferred<{ token: string }>()
    createInvite
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    const stale = service.handle({ action: "create", generation: 1, locale: "en" })
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    const fresh = service.handle({ action: "create", generation: 1, locale: "en" })
    first.resolve({ token: TOKEN_A })
    expect(await stale).toBe("no-invite")
    expect(urlInput(root)?.value).toBe("")
    second.resolve({ token: TOKEN_B })
    expect(await fresh).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_B)
  })

  it("reports a failed create without leaking server detail and releases the lock", async () => {
    const { root, service, createInvite, writeText } = setup()
    createInvite.mockRejectedValueOnce(new Error("upstream SECRET detail"))
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe(
      "create-failed",
    )
    expect(errorEl(root)?.textContent).toBe("en:invites.createFailed")
    expect(errorEl(root)?.style.display).toBe("")
    expect(errorEl(root)?.textContent).not.toContain("SECRET")
    expect(revealEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe("")
    expect(writeText).not.toHaveBeenCalled()
    // The next create works and clears the error.
    expect(await service.handle({ action: "create", generation: 2, locale: "en" })).toBe("created")
    expect(errorEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe(URL_A)
  })

  it.each([
    ["an empty token", { token: "" }],
    ["a missing token", {}],
    ["a null response", null],
  ])("treats %s as create-failed", async (_label, response) => {
    const { root, service, createInvite } = setup()
    createInvite.mockResolvedValueOnce(response as never)
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe(
      "create-failed",
    )
    expect(revealEl(root)?.style.display).toBe("none")
    expect(errorEl(root)?.textContent).toBe("en:invites.createFailed")
  })
})

describe("Rune invite copy", () => {
  it("copies the exact URL only on an exact generation match", async () => {
    const { root, service, writeText } = setup()
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("no-invite")
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(await service.handle({ action: "copy", generation: 2 })).toBe("no-invite")
    expect(writeText).not.toHaveBeenCalled()

    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(writeText.mock.calls).toEqual([[URL_A]])
    expect(copyButton(root)?.textContent).toBe("en:invites.copied")
    expect(liveEl(root)?.textContent).toBe("en:invites.copied")
  })

  it("coalesces concurrent copies into one clipboard write", async () => {
    const { service, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    const gate = deferred<void>()
    writeText.mockImplementationOnce(() => gate.promise)
    const first = service.handle({ action: "copy", generation: 1 })
    const second = service.handle({ action: "copy", generation: 1 })
    gate.resolve(undefined)
    expect(await first).toBe("copied")
    expect(await second).toBe("copied")
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it("keeps the URL visible and shows the localized error when the copy fails", async () => {
    const { root, service, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    writeText.mockRejectedValueOnce(new Error("denied SECRET"))
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copy-failed")
    expect(errorEl(root)?.textContent).toBe("en:invites.copyFailed")
    expect(errorEl(root)?.textContent).not.toContain("SECRET")
    expect(copyButton(root)?.textContent).toBe("en:invites.copy")
    expect(urlInput(root)?.value).toBe(URL_A)
    expect(revealEl(root)?.style.display).toBe("")
    // A retry copies and clears the error.
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(errorEl(root)?.style.display).toBe("none")
    expect(errorEl(root)?.textContent).toBe("")
  })

  it("copies the current invite when the overlay button is clicked", async () => {
    const { root, service, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    copyButton(root)?.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_A))
    await vi.waitFor(() =>
      expect(copyButton(root)?.textContent).toBe("en:invites.copied"),
    )
  })

  it("does not join a revoked copy flight when the generation is reused", async () => {
    const { service, createInvite, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    const gate = deferred<void>()
    writeText.mockImplementationOnce(() => gate.promise)
    const stale = service.handle({ action: "copy", generation: 1 })
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    createInvite.mockResolvedValueOnce({ token: TOKEN_B })
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    // The new copy writes the new URL instead of joining the revoked flight.
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(writeText.mock.calls).toEqual([[URL_A], [URL_B]])
    gate.resolve(undefined)
    expect(await stale).toBe("no-invite")
  })

  it("resolves no-invite when dismissed while a copy is in flight", async () => {
    const { root, service, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    const gate = deferred<void>()
    writeText.mockImplementationOnce(() => gate.promise)
    const pending = service.handle({ action: "copy", generation: 1 })
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    gate.resolve(undefined)
    expect(await pending).toBe("no-invite")
    expect(revealEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe("")
    expect(liveEl(root)?.textContent).toBe("")
  })
})

describe("Rune invite dismiss", () => {
  it("clears the reveal, input, live text and error for the owning generation", async () => {
    const { root, service, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    expect(revealEl(root)?.style.display).toBe("none")
    expect(urlInput(root)?.value).toBe("")
    expect(liveEl(root)?.textContent).toBe("")
    expect(errorEl(root)?.style.display).toBe("none")
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("no-invite")
    expect(writeText).toHaveBeenCalledTimes(1)
  })

  it("ignores a stale dismiss so a newer invite stays intact", async () => {
    const { root, service, createInvite } = setup()
    createInvite.mockResolvedValueOnce({ token: TOKEN_A }).mockResolvedValueOnce({ token: TOKEN_B })
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(await service.handle({ action: "create", generation: 2, locale: "en" })).toBe("created")
    expect(urlInput(root)?.value).toBe(URL_B)
    expect(await service.handle({ action: "dismiss", generation: 1 })).toBe("no-invite")
    expect(urlInput(root)?.value).toBe(URL_B)
    expect(revealEl(root)?.style.display).toBe("")
  })
})

describe("Rune invite intents, locale and defaults", () => {
  it("rejects malformed intents without side effects", async () => {
    const { root, service, createInvite, writeText } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    const malformed: [unknown, string][] = [
      [null, "no-invite"],
      [undefined, "no-invite"],
      [42, "no-invite"],
      [{}, "no-invite"],
      [{ action: "create" }, "create-failed"],
      [{ action: "create", generation: "1", locale: "en" }, "create-failed"],
      [{ action: "create", generation: -1, locale: "en" }, "create-failed"],
      [{ action: "copy" }, "no-invite"],
      [{ action: "copy", generation: 1.5 }, "no-invite"],
      [{ action: "dismiss", generation: "1" }, "no-invite"],
      [{ action: "bogus", generation: 1 }, "no-invite"],
    ]
    for (const [intent, outcome] of malformed) {
      expect(await service.handle(intent as never)).toBe(outcome)
    }
    // The revealed invite survived every malformed intent untouched.
    expect(urlInput(root)?.value).toBe(URL_A)
    expect(revealEl(root)?.style.display).toBe("")
    expect(createInvite).toHaveBeenCalledTimes(1)
    expect(writeText).not.toHaveBeenCalled()
  })

  it("renders German strings for a German create, including after copy", async () => {
    const { root, service } = setup()
    expect(await service.handle({ action: "create", generation: 1, locale: "de" })).toBe("created")
    expect(revealEl(root)?.textContent).toContain("de:invites.revealNotice")
    expect(urlInput(root)?.getAttribute("aria-label")).toBe("de:invites.revealTitle")
    expect(copyButton(root)?.textContent).toBe("de:invites.copy")
    expect(liveEl(root)?.textContent).toBe("de:invites.revealNotice")
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(copyButton(root)?.textContent).toBe("de:invites.copied")
    expect(liveEl(root)?.textContent).toBe("de:invites.copied")
  })

  it("shows the German create error and falls back to English for an unknown locale", async () => {
    const failing = setup()
    failing.createInvite.mockRejectedValueOnce(new Error("down"))
    expect(
      await failing.service.handle({ action: "create", generation: 1, locale: "de" }),
    ).toBe("create-failed")
    expect(errorEl(failing.root)?.textContent).toBe("de:invites.createFailed")

    const unknown = setup()
    expect(
      await unknown.service.handle({
        action: "create",
        generation: 1,
        locale: "fr" as never,
      }),
    ).toBe("created")
    expect(liveEl(unknown.root)?.textContent).toBe("en:invites.revealNotice")
  })

  it("defaults the origin to the page origin and strings to the app catalogs", async () => {
    const root = document.createElement("div")
    document.body.append(root)
    const writeText = vi.fn((_text: string): Promise<void> => Promise.resolve())
    const service = createInviteService({
      root,
      createInvite: vi.fn(async () => ({ token: TOKEN_A })),
      clipboard: { writeText },
    })
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe("created")
    expect(urlInput(root)?.value).toBe(
      `${window.location.origin}/accept-invite#token=${encodeURIComponent(TOKEN_A)}`,
    )
    expect(liveEl(root)?.textContent).toContain("shown only once")
    expect(await service.handle({ action: "copy", generation: 1 })).toBe("copied")
    expect(copyButton(root)?.textContent).toBe("Copied")
  })

  it("uses the exact English catalog strings for a default-translate failure", async () => {
    const root = document.createElement("div")
    document.body.append(root)
    const service = createInviteService({
      root,
      createInvite: vi.fn(async () => {
        throw new Error("down")
      }),
    })
    expect(await service.handle({ action: "create", generation: 1, locale: "en" })).toBe(
      "create-failed",
    )
    expect(errorEl(root)?.textContent).toBe("The invitation could not be created.")
  })
})
