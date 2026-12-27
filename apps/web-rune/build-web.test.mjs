import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("./build-web.sh", import.meta.url))

test("the wasm snippet imports the bridge staged at the runtime root", async () => {
  const bridge = await readFile(new URL("./src/bridge.rs", import.meta.url), "utf8")
  const build = await readFile(new URL("./build-web.sh", import.meta.url), "utf8")

  assert.match(bridge, /from "\.\.\/\.\.\/bridge\.js";/)
  assert.equal(
    new URL("../../bridge.js", "https://openchat.invalid/rune/snippets/hash/inline0.js").pathname,
    "/rune/bridge.js",
  )
  assert.match(build, /cp -- src\/bridge\.js "\$out_dir\/bridge\.js"/)
})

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
