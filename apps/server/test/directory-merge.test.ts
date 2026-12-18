import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { mergeDirectory } from "../src/directory-merge"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-dir-merge-"))
  dirs.push(dir)
  return dir
}

describe("mergeDirectory", () => {
  it("copies missing entries recursively and keeps existing ones", () => {
    const source = tempDir()
    const target = tempDir()
    mkdirSync(join(source, "nested"))
    writeFileSync(join(source, "nested", "a.txt"), "hello")
    writeFileSync(join(source, "b.txt"), "new")
    writeFileSync(join(target, "b.txt"), "kept")

    expect(mergeDirectory(source, target)).toEqual({ files: 1, bytes: 5 })
    expect(readFileSync(join(target, "nested", "a.txt"), "utf8")).toBe("hello")
    expect(readFileSync(join(target, "b.txt"), "utf8")).toBe("kept")
  })

  it("never follows a symlink in the source", () => {
    const outside = tempDir()
    writeFileSync(join(outside, "secret.txt"), "secret")
    const source = tempDir()
    const target = tempDir()
    symlinkSync(join(outside, "secret.txt"), join(source, "file-link"))
    mkdirSync(join(source, "dir"))
    symlinkSync(outside, join(source, "dir", "dir-link"))

    expect(mergeDirectory(source, target)).toEqual({ files: 0, bytes: 0 })
    // The real directory is mirrored, but neither link is followed or copied.
    expect(readdirSync(target)).toEqual(["dir"])
    expect(readdirSync(join(target, "dir"))).toEqual([])
  })

  it("does not write or chmod through a planted symlink at the target", () => {
    const outside = tempDir()
    chmodSync(outside, 0o755)
    const outsideFile = join(outside, "kept.txt")
    writeFileSync(outsideFile, "keep")
    const source = tempDir()
    const target = tempDir()
    mkdirSync(join(source, "node"))
    writeFileSync(join(source, "node", "a.txt"), "a")
    writeFileSync(join(source, "b.txt"), "new")
    symlinkSync(outside, join(target, "node"))
    symlinkSync(outsideFile, join(target, "b.txt"))

    expect(mergeDirectory(source, target)).toEqual({ files: 0, bytes: 0 })
    // Neither the linked directory's mode nor the linked file changed.
    expect(statSync(outside).mode & 0o777).toBe(0o755)
    expect(readdirSync(outside)).toEqual(["kept.txt"])
    expect(readFileSync(outsideFile, "utf8")).toBe("keep")
    expect(lstatSync(join(target, "b.txt")).isSymbolicLink()).toBe(true)
  })

  it("leaves a partial copy out of the final path when the copy is interrupted", () => {
    const source = tempDir()
    const target = tempDir()
    writeFileSync(join(source, "big.bin"), Buffer.alloc(1024, 1))

    expect(() =>
      mergeDirectory(source, target, {
        copy: (_from, to) => {
          writeFileSync(to, "partial")
          throw new Error("crash")
        },
      }),
    ).toThrow("crash")
    // The temporary file is gone and nothing took the final name.
    expect(readdirSync(target)).toEqual([])
  })

  it("copies whole files only under a byte budget", () => {
    const source = tempDir()
    const target = tempDir()
    writeFileSync(join(source, "a.bin"), Buffer.alloc(10))
    writeFileSync(join(source, "b.bin"), Buffer.alloc(10))

    expect(mergeDirectory(source, target, { maxBytes: 15 })).toEqual({ files: 1, bytes: 10 })
    expect(readdirSync(target)).toHaveLength(1)
  })

  it("bounds the walk by entry count", () => {
    const source = tempDir()
    const target = tempDir()
    for (const name of ["a", "b", "c"]) writeFileSync(join(source, name), name)

    expect(mergeDirectory(source, target, { maxEntries: 2 }).files).toBe(2)
    expect(readdirSync(target)).toHaveLength(2)
  })

  it("bounds the walk by directory depth", () => {
    const source = tempDir()
    const target = tempDir()
    mkdirSync(join(source, "a", "b"), { recursive: true })
    writeFileSync(join(source, "a", "shallow.txt"), "1")
    writeFileSync(join(source, "a", "b", "deep.txt"), "2")

    expect(mergeDirectory(source, target, { maxDepth: 1 })).toEqual({ files: 1, bytes: 1 })
    expect(readFileSync(join(target, "a", "shallow.txt"), "utf8")).toBe("1")
    expect(readdirSync(join(target, "a"))).toEqual(["shallow.txt"])
  })
})
