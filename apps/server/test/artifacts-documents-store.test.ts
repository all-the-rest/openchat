import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { DOCUMENT_REASONS } from "@openchat/contracts/artifacts/document"
import { ARTIFACT_DOCUMENT_META_FILE } from "@openchat/contracts/artifacts/id"
import { ArtifactDocumentStore } from "../src/artifacts-documents-store"
import type { DocumentVersionDraft } from "../src/artifacts-documents-store"
import { ArtifactStore } from "../src/artifacts-store"

const UNKNOWN_VERSION = "123e4567-e89b-12d3-a456-426614174000"
const cleanup: Array<() => Promise<void>> = []

async function tempStores(now?: () => number) {
  const dir = await mkdtemp(join(tmpdir(), "openchat-documents-"))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const artifacts = new ArtifactStore({ dir, now })
  const documents = new ArtifactDocumentStore({ dir, now, artifacts })
  return { dir, artifacts, documents }
}

function digest(content: string): string {
  return createHash("sha256").update(Buffer.from(content, "utf8")).digest("hex")
}

function recordsPath(dir: string, contentID: string): string {
  return join(dir, contentID, ARTIFACT_DOCUMENT_META_FILE)
}

async function records(dir: string, contentID: string): Promise<unknown[]> {
  return JSON.parse(await readFile(recordsPath(dir, contentID), "utf8")) as unknown[]
}

afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task()
})

describe("document version creation", () => {
  it("writes the first version under the content hash with lineage fields", async () => {
    let now = Date.UTC(2026, 0, 1)
    const { dir, documents } = await tempStores(() => now)
    const result = await documents.createDocumentVersion({
      title: "  Report  ",
      kind: "markdown",
      content: "# first",
      sessionID: "session-1",
      messageID: "message-1",
      createdBy: "must-be-ignored",
    } as DocumentVersionDraft)
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const id = digest("# first")
    expect(result.version).toEqual({
      versionID: expect.any(String),
      documentID: expect.any(String),
      contentID: id,
      version: 1,
      kind: "markdown",
      sessionID: "session-1",
      messageID: "message-1",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    expect(result.artifact.title).toBe("Report")
    expect(result.artifact.id).toBe(id)
    await expect(readFile(join(dir, id, "artifact.bin"), "utf8")).resolves.toBe("# first")
    expect(await records(dir, id)).toEqual([result.version])
  })

  it("chains a second version and lists the lineage newest first", async () => {
    let now = Date.UTC(2026, 0, 1)
    const { documents } = await tempStores(() => now)
    const first = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "one",
    })
    if (!first.ok) throw new Error("first write failed")
    now += 1000
    const second = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "two",
      documentID: first.version.documentID,
      parentVersionID: first.version.versionID,
    })
    expect(second.ok).toBe(true)
    if (!second.ok) return

    expect(second.version.version).toBe(2)
    expect(second.version.documentID).toBe(first.version.documentID)
    expect(second.version.parentVersionID).toBe(first.version.versionID)
    expect(second.version.createdAt).toBe("2026-01-01T00:00:01.000Z")
    expect(second.version.contentID).not.toBe(first.version.contentID)
    const versions = await documents.readDocumentVersions(first.version.documentID)
    expect(versions.map((version) => version.version)).toEqual([2, 1])
    expect(await documents.readDocumentHead(first.version.documentID)).toEqual(second.version)
  })

  it("keeps two records for identical bytes with different parents", async () => {
    const { dir, documents } = await tempStores()
    const first = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    if (!first.ok) throw new Error("first write failed")
    const middle = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "B",
      documentID: first.version.documentID,
      parentVersionID: first.version.versionID,
    })
    if (!middle.ok) throw new Error("second write failed")
    const third = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "A",
      documentID: first.version.documentID,
      parentVersionID: middle.version.versionID,
    })
    expect(third.ok).toBe(true)
    if (!third.ok) return

    expect(third.version.contentID).toBe(first.version.contentID)
    expect(third.version.version).toBe(3)
    expect(await records(dir, first.version.contentID)).toHaveLength(2)
    expect(await readdir(dir)).toHaveLength(2)
    expect((await documents.readDocumentVersions(first.version.documentID)).map((v) => v.version))
      .toEqual([3, 2, 1])
  })

  it("rejects a stale parent without touching any file", async () => {
    const { dir, documents } = await tempStores()
    const first = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    if (!first.ok) throw new Error("first write failed")
    const before = await records(dir, first.version.contentID)
    const beforeIds = await readdir(dir)

    const stale = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "B",
      documentID: first.version.documentID,
      parentVersionID: UNKNOWN_VERSION,
    })
    expect(stale).toEqual({
      ok: false,
      code: "artifact_conflict",
      reason: DOCUMENT_REASONS.conflict,
      current: first.version,
      parent: null,
    })
    expect(await records(dir, first.version.contentID)).toEqual(before)
    expect(await readdir(dir)).toEqual(beforeIds)

    const missing = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "B",
      documentID: first.version.documentID,
    })
    expect(missing.ok).toBe(false)
    expect(await readdir(dir)).toEqual(beforeIds)
  })

  it("accepts a retry based on the current head", async () => {
    const { documents } = await tempStores()
    const first = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    if (!first.ok) throw new Error("first write failed")
    const second = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "B",
      documentID: first.version.documentID,
      parentVersionID: first.version.versionID,
    })
    if (!second.ok) throw new Error("second write failed")
    const stale = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "C",
      documentID: first.version.documentID,
      parentVersionID: first.version.versionID,
    })
    expect(stale.ok).toBe(false)
    const retry = await documents.createDocumentVersion({
      title: "R", kind: "text", content: "C",
      documentID: first.version.documentID,
      parentVersionID: second.version.versionID,
    })
    expect(retry.ok).toBe(true)
    if (retry.ok) expect(retry.version.version).toBe(3)
  })

  it("rejects invalid fields before building any path", async () => {
    const { dir, documents } = await tempStores()
    const cases: Array<[string, DocumentVersionDraft, string]> = [
      ["bad document id", { title: "R", kind: "text", content: "A", documentID: "../x" }, DOCUMENT_REASONS.document],
      ["bad parent id", { title: "R", kind: "text", content: "A", parentVersionID: "../x" }, DOCUMENT_REASONS.parent],
      ["bad session id", { title: "R", kind: "text", content: "A", sessionID: 42 }, DOCUMENT_REASONS.session],
      ["bad message id", { title: "R", kind: "text", content: "A", messageID: null }, DOCUMENT_REASONS.message],
      ["bad title", { title: 42, kind: "text", content: "A" }, DOCUMENT_REASONS.title],
    ]
    for (const [_label, draft, reason] of cases) {
      expect(await documents.createDocumentVersion(draft)).toEqual({
        ok: false, code: "artifacts_invalid", reason,
      })
    }
    expect(await readdir(dir)).toEqual([])
    expect(await documents.readDocumentVersions("../".repeat(20))).toEqual([])
    expect(await documents.readDocumentHead("")).toBeNull()
  })
})

describe("document readability", () => {
  it("adds an optional summary to get() and list() and leaves legacy artifacts unchanged", async () => {
    const { artifacts, documents } = await tempStores()
    const created = await documents.createDocumentVersion({ title: "R", kind: "markdown", content: "# A" })
    if (!created.ok) throw new Error("write failed")
    const summary = {
      documentID: created.version.documentID,
      versionID: created.version.versionID,
      version: 1,
      kind: "markdown",
    }
    expect((await artifacts.get(created.version.contentID))?.document).toEqual(summary)
    expect(
      (await artifacts.list()).find((item) => item.id === created.version.contentID)?.document,
    ).toEqual(summary)

    const legacy = await artifacts.create({ title: "Legacy", html: "<html>legacy</html>" })
    if (!legacy.ok) throw new Error("legacy write failed")
    expect((await artifacts.get(legacy.artifact.id))?.document).toBeUndefined()
  })

  it("reads a malformed or absent document.json as an empty lineage", async () => {
    const { dir, artifacts, documents } = await tempStores()
    const created = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    if (!created.ok) throw new Error("write failed")
    const id = created.version.contentID

    for (const broken of ["{not json", '"nope"', '{"versionID":"x"}']) {
      await writeFile(recordsPath(dir, id), broken, "utf8")
      expect(await documents.readDocumentVersions(created.version.documentID)).toEqual([])
      expect((await artifacts.get(id))?.document).toBeUndefined()
    }
    await writeFile(recordsPath(dir, id), "[]", "utf8")
    expect(await documents.readDocumentVersions(created.version.documentID)).toEqual([])
    await rm(recordsPath(dir, id))
    expect(await documents.readDocumentVersions(created.version.documentID)).toEqual([])
  })

  it("skips individual invalid records and ignores directories with bad names", async () => {
    const { dir, documents } = await tempStores()
    const created = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    if (!created.ok) throw new Error("write failed")
    const valid = created.version
    const bad = { ...valid, version: 0 }
    await writeFile(recordsPath(dir, valid.contentID), JSON.stringify([bad, valid]), "utf8")
    expect(await documents.readDocumentVersions(valid.documentID)).toEqual([valid])
    expect(await documents.listDocumentVersions()).toEqual([valid])

    const noise = join(dir, "not-an-id")
    await mkdir(noise, { recursive: true })
    await writeFile(recordsPath(dir, "not-an-id"), JSON.stringify([valid]), "utf8")
    expect(await documents.listDocumentVersions()).toEqual([valid])
  })

  it("cascades document.json on remove() and deleteAll()", async () => {
    const { dir, artifacts, documents } = await tempStores()
    const first = await documents.createDocumentVersion({ title: "R", kind: "text", content: "A" })
    const second = await documents.createDocumentVersion({ title: "R", kind: "text", content: "B" })
    if (!first.ok || !second.ok) throw new Error("write failed")

    await artifacts.remove(first.version.contentID)
    await expect(readdir(join(dir, first.version.contentID))).rejects.toThrow()
    expect((await documents.readDocumentVersions(second.version.documentID)).map((v) => v.version))
      .toEqual([1])
    expect(await documents.readDocumentVersions(first.version.documentID)).toEqual([])

    expect((await artifacts.deleteAll()).ok).toBe(true)
    expect(await readdir(dir)).toEqual([])
    expect(await documents.listDocumentVersions()).toEqual([])
  })
})
