import { describe, expect, it } from "vitest"
import {
  buildRunArguments,
  formatToolRunResult,
  initialRunValues,
  parseToolRunForm,
} from "../src/apps/toolRunFormLogic"

const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
})

describe("tool run schema form (pure, #71)", () => {
  it("pins schema-form coercion edges (pure)", () => {
    // Host-truncated marker and an unsatisfiable required name: unsupported.
    expect(
      parseToolRunForm({ type: "object", properties: {}, _truncated: true }),
    ).toEqual({ supported: false })
    expect(
      parseToolRunForm({
        type: "object",
        properties: { a: { type: "string" } },
        required: ["b"],
      }),
    ).toEqual({ supported: false })

    // Integer fields reject fractions; whole numbers coerce.
    const ints = parseToolRunForm(schema({ n: { type: "integer" } }))
    if (!ints.supported) throw new Error("integer schema must parse")
    expect(buildRunArguments(ints.fields, { n: "42.5" })).toMatchObject({ ok: false })
    expect(buildRunArguments(ints.fields, { n: "42" })).toEqual({
      ok: true,
      arguments: { n: 42 },
    })

    // Optional booleans: untouched is omitted, explicit false is sent.
    const bools = parseToolRunForm(schema({ flag: { type: "boolean" } }))
    if (!bools.supported) throw new Error("boolean schema must parse")
    expect(buildRunArguments(bools.fields, {})).toEqual({ ok: true, arguments: {} })
    expect(buildRunArguments(bools.fields, { flag: false })).toEqual({
      ok: true,
      arguments: { flag: false },
    })

    // A declared boolean default initializes the field (and can be turned off).
    const withDefault = parseToolRunForm(schema({ flag: { type: "boolean", default: true } }))
    if (!withDefault.supported) throw new Error("default schema must parse")
    expect(initialRunValues(withDefault.fields)).toEqual({ flag: true })

    // Results are bounded with an explicit truncation flag.
    const big = formatToolRunResult("x".repeat(5000))
    expect(big.truncated).toBe(true)
    expect(big.text).toHaveLength(4000)

    // Root shapes the form cannot fully enter are whole-form unsupported.
    expect(
      parseToolRunForm({ type: "object", additionalProperties: { type: "string" } }),
    ).toEqual({ supported: false })
    expect(
      parseToolRunForm({ type: "object", properties: {}, allOf: [{ type: "object" }] }),
    ).toEqual({ supported: false })
    expect(
      parseToolRunForm({ type: "object", properties: {}, patternProperties: { "^x": {} } }),
    ).toEqual({ supported: false })
    // A bare object with additionalProperties explicitly false stays supported.
    expect(
      parseToolRunForm({ type: "object", additionalProperties: false }),
    ).toEqual({ supported: true, fields: [] })

    // Enums re-validate against the current schema: an out-of-set value,
    // and a stale value left over from a superseded schema, never submit.
    const flavours = parseToolRunForm(schema({ flavour: { enum: ["fast", "slow"] } }))
    if (!flavours.supported) throw new Error("enum schema must parse")
    expect(buildRunArguments(flavours.fields, { flavour: "huge" })).toMatchObject({
      ok: false,
      key: "apps.toolRun.invalidEnum",
    })
    const narrowed = parseToolRunForm(schema({ flavour: { enum: ["fast"] } }))
    if (!narrowed.supported) throw new Error("narrowed enum schema must parse")
    expect(buildRunArguments(narrowed.fields, { flavour: "slow" })).toMatchObject({ ok: false })
    expect(buildRunArguments(narrowed.fields, { flavour: "fast" })).toEqual({
      ok: true,
      arguments: { flavour: "fast" },
    })
  })

})
