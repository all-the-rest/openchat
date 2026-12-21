import { describe, expect, it } from "vitest"
import { BackendError, FakeBackend, WorktreeDirtyError } from "../src"

const WORKSPACE = "/workspace"

describe("fake worktrees", () => {
  it("seeds one worktree so a page needs no host", async () => {
    const backend = new FakeBackend({ workspace: WORKSPACE })
    expect(await backend.listWorktrees()).toEqual([
      {
        directory: `${WORKSPACE}/.worktrees/notes`,
        branch: "feat/notes",
        name: "notes",
        projectID: "proj_fake",
      },
    ])
  })

  it("creates a worktree with a directory derived from the branch", async () => {
    const backend = new FakeBackend({ workspace: WORKSPACE })
    const created = await backend.createWorktree({
      branch: "feat/worktrees",
      name: "Worktrees",
    })
    expect(created).toEqual({
      directory: `${WORKSPACE}/.worktrees/feat-worktrees`,
      branch: "feat/worktrees",
      name: "Worktrees",
      projectID: "proj_fake",
    })

    const rows = await backend.listWorktrees()
    expect(rows.map((row) => row.directory)).toEqual([
      `${WORKSPACE}/.worktrees/feat-worktrees`,
      `${WORKSPACE}/.worktrees/notes`,
    ])
  })

  it("refuses a second worktree for the same branch", async () => {
    const backend = new FakeBackend({ workspace: WORKSPACE })
    await backend.createWorktree({ branch: "feat/worktrees" })
    await expect(backend.createWorktree({ branch: "feat/worktrees" })).rejects.toMatchObject({
      code: "conflict",
    })
  })

  it("refuses an unknown directory with not_found", async () => {
    const backend = new FakeBackend({ workspace: WORKSPACE })
    const error = await backend.removeWorktree("/workspace/.worktrees/nope", false).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(BackendError)
    expect(error).toMatchObject({ code: "not_found" })
  })

  it("refuses a dirty removal without force and accepts it with force", async () => {
    const backend = new FakeBackend({ workspace: WORKSPACE })
    const created = await backend.createWorktree({ branch: "feat/dirty" })
    backend.markWorktreeDirty(created.directory)

    const refused = await backend.removeWorktree(created.directory, false).catch(
      (caught: unknown) => caught,
    )
    expect(refused).toBeInstanceOf(WorktreeDirtyError)
    expect(refused).toMatchObject({ code: "conflict" })
    // The refusal did not remove anything.
    expect(await backend.listWorktrees()).toEqual(
      expect.arrayContaining([expect.objectContaining({ directory: created.directory })]),
    )

    await backend.removeWorktree(created.directory, true)
    expect(await backend.listWorktrees()).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ directory: created.directory })]),
    )
  })
})

