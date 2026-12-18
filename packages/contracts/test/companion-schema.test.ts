import { describe, expect, it } from "vitest"
import { companionCreateSchema, companionUpdateSchema } from "../src/companion"

describe("companion request schemas", () => {
  it("accepts a minimal create and explicit optional fields", () => {
    expect(companionCreateSchema.safeParse({ displayName: "Companion" }).success).toBe(true)
    expect(companionCreateSchema.safeParse({
      displayName: "Kai",
      agentID: "build",
      petID: "cat-1",
      systemPrompt: "Keep notes.",
    }).success).toBe(true)
  })

  it.each([
    ["missing name", {}],
    ["empty name", { displayName: "" }],
    ["overlong name", { displayName: "x".repeat(81) }],
    ["empty agent", { displayName: "Kai", agentID: "" }],
    ["overlong agent", { displayName: "Kai", agentID: "x".repeat(65) }],
    ["empty pet", { displayName: "Kai", petID: "" }],
    ["overlong pet", { displayName: "Kai", petID: "x".repeat(65) }],
    ["overlong prompt", { displayName: "Kai", systemPrompt: "x".repeat(8001) }],
    ["unknown field", { displayName: "Kai", sessionID: "s-1" }],
  ])("rejects %s", (_label, body) => {
    expect(companionCreateSchema.safeParse(body).success).toBe(false)
  })

  it("requires at least one update field and rejects unknown fields", () => {
    expect(companionUpdateSchema.safeParse({ displayName: "Kai" }).success).toBe(true)
    expect(companionUpdateSchema.safeParse({ petID: "cat-2", systemPrompt: "" }).success).toBe(true)
    expect(companionUpdateSchema.safeParse({}).success).toBe(false)
    expect(companionUpdateSchema.safeParse({ agentID: "build" }).success).toBe(false)
  })

  it("accepts a bounded pet nickname in updates, including empty to clear it", () => {
    expect(companionUpdateSchema.safeParse({ petNickname: "Mimi" }).success).toBe(true)
    expect(companionUpdateSchema.safeParse({ petNickname: "" }).success).toBe(true)
    expect(companionUpdateSchema.safeParse({ petNickname: "x".repeat(81) }).success).toBe(false)
    // The nickname is an update field, not a create field.
    expect(companionCreateSchema.safeParse({ displayName: "Kai", petNickname: "Mimi" }).success).toBe(
      false,
    )
  })
})
