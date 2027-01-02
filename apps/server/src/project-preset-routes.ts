import type { Hono } from "hono"
import { capabilityIDSchema, namedPresetUpdateSchema, projectPresetUpdateSchema, type CapabilityRegistry, type CreateCapabilities } from "@openchat/contracts"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { requireCapabilityPort } from "./capability-routes"
import { BODY_TOO_LARGE, INVALID_JSON, jsonError, payloadTooLarge, readJson } from "./http"
import type { ProjectPresetStore } from "./project-preset-store"

function allowedIDs(registry: CapabilityRegistry): Set<string> {
  if (registry.version !== 1 || registry.scope !== "owner" || registry.nativeOnly !== true ||
      !Array.isArray(registry.catalog) || registry.catalog.length > 1024) throw Error("Invalid capability catalogue")
  const ids = registry.catalog.map(row => capabilityIDSchema.parse(row.metadata.id))
  if (new Set(ids).size !== ids.length) throw Error("Ambiguous capability catalogue")
  return new Set(ids)
}
export function filterProjectPreset(preset: CreateCapabilities, allowed: ReadonlySet<string>) {
  const activate = preset.activate.filter(id => allowed.has(id))
  const suppress = preset.suppress.filter(id => allowed.has(id))
  return { preset: { version: 1 as const, activate, suppress }, unavailable: preset.activate.length + preset.suppress.length - activate.length - suppress.length }
}

export function registerProjectPresetRoutes(app: Hono<AppEnv>, config: EnvConfig, backend: ChatBackend, store: ProjectPresetStore, active: (principal: string, epoch: number | undefined) => boolean): void {
  const path = "/api/project-capability-preset"
  const allowed = async () => allowedIDs(await requireCapabilityPort(config, backend).registry())
  app.get(path + "/named", async c => {
    c.header("Cache-Control", "no-store")
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const epoch = c.get("account")?.sessionEpoch
    const fence = store.begin(user)
    try {
      const ids = await allowed()
      if (!active(user, epoch)) return jsonError(c, 401, "unauthorized", "Authentication required")
      if (!fence.valid()) return jsonError(c, 409, "preset_conflict", "Project preset changed")
      const { revision, presets } = store.getNamed(user)
      return c.json({ revision, presets: presets.map(entry => ({ name: entry.name, ...filterProjectPreset(entry.preset, ids) })) })
    } finally { fence.finish() }
  })
  app.put(path + "/named", async c => {
    c.header("Cache-Control", "no-store")
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const epoch = c.get("account")?.sessionEpoch
    const fence = store.begin(user)
    try {
      const body = await readJson(c)
      if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
      if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
      const parsed = namedPresetUpdateSchema.safeParse(body)
      if (!parsed.success) return jsonError(c, 400, "invalid_request", "Invalid named preset")
      const { name, preset, expectedRevision } = parsed.data
      if (preset && filterProjectPreset(preset, await allowed()).unavailable) {
        return jsonError(c, 400, "invalid_request", "Capability is not available")
      }
      if (!active(user, epoch)) return jsonError(c, 401, "unauthorized", "Authentication required")
      if (!fence.valid()) return jsonError(c, 409, "preset_conflict", "Project preset changed")
      const result = store.updateNamed(user, expectedRevision, name, preset)
      if (result.status === "conflict") return jsonError(c, 409, "preset_conflict", "Project preset changed")
      if (result.status === "limit") return jsonError(c, 400, "invalid_request", "Named preset limit reached")
      return c.json({ revision: result.revision })
    } finally { fence.finish() }
  })
  app.get(path, async c => {
    c.header("Cache-Control", "no-store")
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const epoch = c.get("account")?.sessionEpoch
    const fence = store.begin(user)
    try {
      const ids = await allowed()
      if (!active(user, epoch)) return jsonError(c, 401, "unauthorized", "Authentication required")
      if (!fence.valid()) return jsonError(c, 409, "preset_conflict", "Project preset changed")
      const { revision, preset } = store.get(user)
      return c.json({ revision, ...(preset ? filterProjectPreset(preset, ids) : { preset: null, unavailable: 0 }) })
    } finally { fence.finish() }
  })
  app.put(path, async c => {
    c.header("Cache-Control", "no-store")
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")
    const epoch = c.get("account")?.sessionEpoch
    const fence = store.begin(user)
    try {
      const body = await readJson(c)
      if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
      if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
      const parsed = projectPresetUpdateSchema.safeParse(body)
      if (!parsed.success) return jsonError(c, 400, "invalid_request", "Invalid project preset")
      const { preset, expectedRevision } = parsed.data
      // Clear is a local account-metadata operation, even during host outage.
      if (preset && filterProjectPreset(preset, await allowed()).unavailable) {
        return jsonError(c, 400, "invalid_request", "Capability is not available")
      }
      if (!active(user, epoch)) return jsonError(c, 401, "unauthorized", "Authentication required")
      if (!fence.valid()) return jsonError(c, 409, "preset_conflict", "Project preset changed")
      const result = store.update(user, expectedRevision, preset)
      if (!result) return jsonError(c, 409, "preset_conflict", "Project preset changed")
      return c.json({ ...result, unavailable: 0 })
    } finally { fence.finish() }
  })
}
