import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { projectPresetResponseSchema, namedPresetRowSchema, type CreateCapabilities } from "@openchat/contracts"

const hash = (value: string) => createHash("sha256").update(value).digest("hex")
const rowSchema = projectPresetResponseSchema.pick({ revision: true, preset: true }).strict()
type Row = ReturnType<typeof rowSchema.parse>
type State = { revision: string | null; preset: CreateCapabilities | null }
type Fence = { valid: boolean }

/** Account metadata, scoped to the sole configured workspace. Never a grant. */
export class ProjectPresetStore {
  private readonly workspace: string
  private readonly pending = new Map<string, Set<Fence>>()
  constructor(private readonly root: string, workspace: string) {
    this.workspace = hash(resolve(workspace))
  }

  private directory(principal: string) { return join(this.root, hash(principal)) }
  private path(principal: string) { return join(this.directory(principal), this.workspace + ".json") }

  /** Fence only in-flight requests. Invalidation before deletion prevents a
   * delayed first save (expectedRevision:null) recreating erased metadata. */
  begin(principal: string) {
    const fence = { valid: true }
    const group = this.pending.get(principal) ?? new Set<Fence>()
    group.add(fence)
    this.pending.set(principal, group)
    return {
      valid: () => fence.valid,
      finish: () => {
        group.delete(fence)
        if (!group.size && this.pending.get(principal) === group) this.pending.delete(principal)
      },
    }
  }

  get(principal: string): State {
    const path = this.path(principal)
    try {
      if (statSync(path).size > 20000) throw Error("Invalid project preset")
      const row = rowSchema.parse(JSON.parse(readFileSync(path, "utf8")))
      if (row.revision === null) throw Error("Invalid project preset")
      return row
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: null, preset: null }
      throw error
    }
  }

  getNamed(principal: string) {
    const path = this.namedPath(principal)
    try {
      if (statSync(path).size > 160000) throw Error("Invalid named presets")
      return namedPresetRowSchema.parse(JSON.parse(readFileSync(path, "utf8")))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { revision: null, presets: [] }
      throw error
    }
  }

  private namedPath(principal: string) { return join(this.directory(principal), this.workspace + ".named.json") }

  updateNamed(principal: string, expectedRevision: string | null, name: string, preset: CreateCapabilities | null) {
    const current = this.getNamed(principal)
    if (current.revision !== expectedRevision) return { status: "conflict" as const }
    const presets = current.presets.filter(entry => entry.name !== name)
    if (preset) presets.push({ name, preset })
    if (presets.length > 8) return { status: "limit" as const }
    const row = namedPresetRowSchema.parse({ revision: randomUUID(), presets })
    this.write(principal, this.namedPath(principal), row)
    return { status: "saved" as const, revision: row.revision }
  }

  /** CAS and atomic replacement within the BFF process. Tombstone retains revision. */
  update(principal: string, expectedRevision: string | null, preset: CreateCapabilities | null): Row | null {
    if (this.get(principal).revision !== expectedRevision) return null
    const row = rowSchema.parse({ revision: randomUUID(), preset })
    this.write(principal, this.path(principal), row)
    return row
  }

  private write(principal: string, path: string, row: unknown) {
    const dir = this.directory(principal)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = path + "." + randomUUID() + ".tmp"
    try {
      writeFileSync(temp, JSON.stringify(row), { mode: 0o600, flag: "wx" })
      renameSync(temp, path)
    } finally { rmSync(temp, { force: true }) }
  }

  clearPrincipal(principal: string): void {
    for (const fence of this.pending.get(principal) ?? []) fence.valid = false
    this.pending.delete(principal)
    rmSync(this.directory(principal), { recursive: true, force: true })
  }
}
