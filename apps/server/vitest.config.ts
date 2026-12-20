import { defineConfig } from "vitest/config"

/**
 * The server suites spawn real subprocesses (deploy scripts, the Python
 * seeders) and hash passwords with scrypt. Under the gate's fully parallel run
 * the 5 s default times out healthy tests on a loaded machine, so the ceiling
 * is raised once here instead of per suite. A test still has to finish.
 */
export default defineConfig({
  test: { testTimeout: 30_000 },
})
