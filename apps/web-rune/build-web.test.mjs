import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("./build-web.sh", import.meta.url))

test("build-web help and watch checks exit before requiring a Rune checkout", () => {
  for (const flag of ["--help", "-h"]) {
    const env = { ...process.env }
    delete env.RUNE_DIR
    const result = spawnSync("bash", [script, flag], {
      encoding: "utf8",
      env,
    })

    assert.equal(result.status, 0)
    assert.match(result.stdout, /Usage: build-web\.sh/)
    assert.match(result.stdout, /Requires RUNE_DIR/)
    assert.equal(result.stderr, "")
  }
  const emptyDirectory = spawnSync("bash", [script, "--help"], {
    encoding: "utf8",
    env: { ...process.env, RUNE_DIR: "" },
  })
  assert.equal(emptyDirectory.status, 0)
  assert.match(emptyDirectory.stdout, /Usage: build-web\.sh/)
  assert.equal(emptyDirectory.stderr, "")

  const result = spawnSync("bash", [script, "--watch"], {
    encoding: "utf8",
    env: { ...process.env, RUNE_DIR: "" },
  })

  assert.equal(result.status, 2)
  assert.match(result.stderr, /does not support --watch/)
  assert.match(result.stderr, /bridge\.js is staged after a one-shot build/)
})
