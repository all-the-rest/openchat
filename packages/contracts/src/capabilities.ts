import { z } from "zod"

/** Hans v1 IDs are exactly these namespaces, never display labels or paths. */
export const capabilityIDSchema = z.string().regex(/^(?:skill:|mcp:operator:|mcp:user:)[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/)
export const capabilityExposureSchema = z.enum(["onDemand", "advertised", "active"])
export type CapabilityExposure = z.infer<typeof capabilityExposureSchema>
export const capabilityRevisionSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const selection = {
  version: z.literal(1),
  activate: z.array(capabilityIDSchema).max(128).default([]),
  suppress: z.array(capabilityIDSchema).max(128).default([]),
}
function uniqueChoices(value: { activate: string[]; suppress: string[] }) {
  const ids = [...value.activate, ...value.suppress]
  return ids.length <= 128 && new Set(ids).size === ids.length
}
/** Root is server-owned (v1 OpenChat has one workspace); no browser path. */
export const createCapabilitiesSchema = z.object(selection).strict().refine(uniqueChoices, "Duplicate or excessive capability choices")
export const patchCapabilitiesSchema = z.object({
  ...selection,
  expectedRevision: capabilityRevisionSchema.nullable(),
}).strict().refine(uniqueChoices, "Duplicate or excessive capability choices")
export type CreateCapabilities = z.infer<typeof createCapabilitiesSchema>
export type PatchCapabilities = z.infer<typeof patchCapabilitiesSchema>
export interface CapabilityCommit {
  version: 1
  revision: number
}
export interface CapabilityMetadata {
  id: string
  name: string
  description: string
  exposure: CapabilityExposure
  revision: number
}
export interface CapabilityRegistry {
  version: 1
  /** Union of the owner's authorized capabilities over agent roles; not a selected-agent offer. */
  scope: "owner"
  nativeOnly: true
  encryption: boolean
  defaultModelSupported: boolean
  models: { id: string; supported: boolean }[]
  catalog: { metadata: CapabilityMetadata; defaultOverride: CapabilityExposure | null }[]
}
export interface SessionCapabilityView {
  version: 1
  supported: boolean
  mode: "native" | "legacy"
  revision: number | null
  /** Active/advertised is selection intent, not connectivity or an execution grant. */
  activationIsIntent: true
  catalog: { metadata: CapabilityMetadata; active: boolean; advertised: boolean; override: "inherit" | "activate" | "suppress" }[]
}

/** One saved project preference for the server-configured workspace. Not
 * selected-agent capability availability or runtime activation. */
export const projectPresetResponseSchema = z.object({
  revision: z.uuid().nullable(),
  preset: createCapabilitiesSchema.nullable(),
  unavailable: z.number().int().min(0).max(128),
}).strict()
export const projectPresetUpdateSchema = z.object({
  expectedRevision: z.uuid().nullable(),
  preset: createCapabilitiesSchema.nullable(),
}).strict()
export type ProjectPresetResponse = z.infer<typeof projectPresetResponseSchema>

/** Private named snapshots, not projects, chat defaults or grants. */
export const namedPresetNameSchema = z.string().min(1).max(64).refine(name => name.trim() === name && !/[\x00-\x1f\x7f]/.test(name))
const namedPresetSchema = z.object({ name: namedPresetNameSchema, preset: createCapabilitiesSchema }).strict()
export const namedPresetListSchema = z.object({
  revision: z.uuid().nullable(),
  presets: z.array(namedPresetSchema.extend({ unavailable: z.number().int().min(0).max(128) })).max(8),
}).strict()
export const namedPresetUpdateSchema = z.object({
  expectedRevision: z.uuid().nullable(), name: namedPresetNameSchema, preset: createCapabilitiesSchema.nullable(),
}).strict()
export const namedPresetRowSchema = z.object({ revision: z.uuid(), presets: z.array(namedPresetSchema).max(8) }).strict()
  .refine(row => new Set(row.presets.map(preset => preset.name)).size === row.presets.length)
export type NamedPresetList = z.infer<typeof namedPresetListSchema>
