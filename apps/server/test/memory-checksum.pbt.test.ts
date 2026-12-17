import { expect } from "vitest"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import type { MemoryFact, MemoryScope, MemoryWriteInput } from "@openchat/contracts"
import { buildFact, digest, withChecksum } from "../src/memory-model"

/**
 * Pass 1 of #101 checksum properties (#101 review round). Small generated
 * fact-like rows cover the optional `scope` key's two digest states: legacy
 * rows without the key and new rows with it. No model test is added: the
 * TypeScript model runner needs Bun on PATH, property tests run in Vitest.
 */
const genScope = gen.constantFrom<MemoryScope>("shared", "own")
const AT = "2026-01-01T00:00:00.000Z"
const genBase = gen.record({
  id: gen.string({ minLength: 1, maxLength: 8 }),
  kind: gen.constantFrom("preference", "profile", "project", "decision", "episode", "snippet"),
  text: gen.string({ minLength: 1, maxLength: 10 }),
  topic: gen.string({ minLength: 1, maxLength: 8 }),
  tags: gen.array(gen.string({ maxLength: 6 }), { maxLength: 3 }),
  source: gen.record({ sessionID: gen.option(gen.string({ maxLength: 6 }), { nil: undefined }) }),
  trust: gen.constantFrom("explicit", "observed", "inferred"),
  status: gen.constantFrom("active", "superseded", "expired", "deleted"),
  supersedes: gen.array(gen.string({ maxLength: 6 }), { maxLength: 2 }),
  createdAt: gen.constant(AT),
  lastConfirmedAt: gen.constant(AT),
  expiresAt: gen.option(gen.constant("2026-04-01T00:00:00.000Z"), { nil: undefined }),
  actor: gen.option(gen.string({ maxLength: 6 }), { nil: undefined }),
  reason: gen.option(gen.string({ maxLength: 6 }), { nil: undefined }),
})

propTest(
  "withChecksum overwrites a sentinel with the digest of the generated row",
  { maxRuns: 80 },
  property(genBase, (base) => {
    expect(withChecksum({ ...base, checksum: "sentinel" }).checksum, "sentinel-overwritten")
      .toBe(digest(base))
  }),
)

propTest(
  "scope enters the digest only when present, so legacy rows keep their checksum",
  { maxRuns: 80 },
  property(genBase, genScope, (base, scope) => {
    const legacyDigest = digest(base)
    expect(digest({ ...base, scope }), "scope-changes-digest").not.toBe(legacyDigest)
    const dropped = { ...base, scope } as Record<string, unknown>
    delete dropped.scope
    expect(digest(dropped as Omit<MemoryFact, "checksum">), "dropping-scope-restores")
      .toBe(legacyDigest)
  }),
)

propTest(
  "buildFact stamps the server scope and its checksum verifies",
  { maxRuns: 80 },
  property(genBase, genScope, gen.int({ min: 0, max: 10 }), (base, scope, offset) => {
    const input: MemoryWriteInput = {
      kind: base.kind, text: base.text, topic: base.topic, tags: base.tags,
      trust: base.trust, source: base.source, expiresAt: base.expiresAt,
    }
    const fact = buildFact(input, `mem_${base.id}`, Date.parse(AT) + offset, "agent", scope)
    expect(fact.scope, "stamped-scope").toBe(scope)
    const { checksum: _checksum, ...rest } = fact
    expect(fact.checksum, "checksum-verifies").toBe(digest(rest))
  }),
)
