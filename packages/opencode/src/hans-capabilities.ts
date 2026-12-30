import {
  capabilityExposureSchema, capabilityIDSchema, capabilityRevisionSchema,
  createCapabilitiesSchema, patchCapabilitiesSchema,
} from "@openchat/contracts"
import type {
  CapabilityCommit, CapabilityMetadata, CapabilityRegistry, CreateCapabilities,
  PatchCapabilities, SessionCapabilityView,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import type { CapabilityPort } from "./capability-port"
import { HansHttpError, type HansClient } from "./hans-client"
import { requirePathID } from "./hans-policy"
import { asRecord } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"

const MAX_CATALOG = 1024
const MAX_MODELS = 1024
const invalidHost = () => new BackendError("unavailable", "Hans returned invalid capability metadata")
const unsupported = () => new BackendError("unsupported", "The host does not support native runtime capabilities")

function safeArray(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) throw invalidHost()
  return value
}
function requiredBool(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalidHost()
  return value
}
function revision(value: unknown): number {
  const result = capabilityRevisionSchema.safeParse(value)
  if (!result.success) throw invalidHost()
  return result.data
}
function opaqueID(value: unknown, sanitize: Sanitize): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 200 || sanitize(value) !== value) {
    throw invalidHost()
  }
  return value
}
function metadata(value: unknown, sanitize: Sanitize): CapabilityMetadata {
  const item = asRecord(value)
  if (!item) throw invalidHost()
  const id = opaqueID(item.id, sanitize)
  const exposure = capabilityExposureSchema.safeParse(item.exposure)
  if (!capabilityIDSchema.safeParse(id).success || !exposure.success ||
      typeof item.name !== "string" || item.name.length > 128 ||
      typeof item.description !== "string" || item.description.length > 1024) throw invalidHost()
  return { id, name: sanitize(item.name), description: sanitize(item.description), exposure: exposure.data, revision: revision(item.revision) }
}
function unique<T>(items: T[], id: (item: T) => string): T[] {
  if (new Set(items.map(id)).size !== items.length) throw invalidHost()
  return items
}

export function normalizeCapabilityRegistry(raw: unknown, sanitize: Sanitize): CapabilityRegistry {
  const row = asRecord(raw)
  if (!row || row.version !== 1 || row.nativeOnly !== true) throw unsupported()
  const encryption = requiredBool(row.encryption)
  const models = unique(safeArray(row.models, MAX_MODELS).map((value) => {
    const model = asRecord(value)
    if (!model) throw invalidHost()
    return { id: opaqueID(model.id, sanitize), supported: requiredBool(model.supported) }
  }), (model) => model.id)
  const catalog = unique(safeArray(row.catalog, MAX_CATALOG).map((value) => {
    const item = asRecord(value)
    if (!item) throw invalidHost()
    const override = item.defaultOverride === null ? null : capabilityExposureSchema.safeParse(item.defaultOverride)
    if (override !== null && !override.success) throw invalidHost()
    return { metadata: metadata(item.metadata, sanitize), defaultOverride: override === null ? null : override.data }
  }), (item) => item.metadata.id)
  const defaultModelSupported = requiredBool(row.defaultModelSupported)
  if (!encryption && (catalog.length > 0 || defaultModelSupported || models.some((item) => item.supported))) throw invalidHost()
  return { version: 1, scope: "owner", nativeOnly: true, encryption, defaultModelSupported, models, catalog }
}

export function normalizeSessionCapabilityView(raw: unknown, sanitize: Sanitize): SessionCapabilityView {
  const row = asRecord(raw)
  if (!row || row.version !== 1 || row.activationIsIntent !== true || (row.mode !== "native" && row.mode !== "legacy")) throw invalidHost()
  const isNative = row.mode === "native"
  const rev = isNative ? revision(row.revision) : null
  const overrides = asRecord(asRecord(row.selection)?.overrides)
  if ((isNative && !overrides) || (!isNative && (row.revision !== null || row.selection !== null))) throw invalidHost()
  const catalog = unique(safeArray(row.catalog, MAX_CATALOG).map((value) => {
    const item = asRecord(value)
    if (!item) throw invalidHost()
    const info = metadata(item.metadata, sanitize)
    const rawOverride = overrides && Object.hasOwn(overrides, info.id) ? overrides[info.id] : undefined
    if (rawOverride !== undefined && typeof rawOverride !== "boolean") throw invalidHost()
    const override = rawOverride === true ? "activate" as const : rawOverride === false ? "suppress" as const : "inherit" as const
    const active = requiredBool(item.active)
    const advertised = requiredBool(item.advertised)
    if (!isNative && (active || advertised)) throw invalidHost()
    return { metadata: info, active, advertised, override }
  }), (item) => item.metadata.id)
  return { version: 1, supported: requiredBool(row.supported), mode: row.mode, revision: rev, activationIsIntent: true, catalog }
}

export function capabilityCommit(raw: unknown): CapabilityCommit {
  const commit = asRecord(asRecord(raw)?.capabilities)
  if (!commit || commit.version !== 1) throw invalidHost()
  return { version: 1, revision: revision(commit.revision) }
}

/** No arbitrary workspace path or registry/account override comes from the browser. */
export class HansCapabilityPort implements CapabilityPort {
  constructor(private readonly client: HansClient) {}

  async registry(): Promise<CapabilityRegistry> {
    try {
      return normalizeCapabilityRegistry(await this.client.requestJson<unknown>("GET", "/api/capabilities"), this.client.sanitize)
    } catch (error) {
      if (error instanceof HansHttpError && (error.status === 404 || error.status === 405)) throw unsupported()
      throw error
    }
  }

  async prepareCreate(input: CreateCapabilities, model: string | undefined) {
    const parsed = createCapabilitiesSchema.safeParse(input)
    if (!parsed.success) throw new BackendError("invalid", "Invalid capability selection")
    // Old Hans session-create handlers can ignore unknown keys. Never create
    // a legacy chat by accident: probe the authenticated owner contract first.
    const registry = await this.registry()
    if (!registry.encryption || !(model === undefined ? registry.defaultModelSupported :
      registry.models.some((candidate) => candidate.id === model && candidate.supported))) throw unsupported()
    return { ...parsed.data, workspaceRoot: "." }
  }

  async session(sessionID: string): Promise<SessionCapabilityView> {
    const id = requirePathID(sessionID, "A session id is required")
    try {
      return normalizeSessionCapabilityView(await this.client.requestJson<unknown>("GET", `/api/sessions/${encodeURIComponent(id)}/capabilities`), this.client.sanitize)
    } catch (error) {
      // Hans deliberately rejects readable non-owners. Do not expose a
      // private selection or indicate whether a foreign share exists.
      if (error instanceof HansHttpError && error.status === 403) throw new BackendError("not_found", "Not found")
      if (error instanceof HansHttpError && (error.status === 404 || error.status === 405)) {
        // Probe only on an ambiguous response. Older hosts lack the registry;
        // a supported host's 404 remains the original invisible-session error.
        await this.registry()
      }
      throw error
    }
  }

  async patch(sessionID: string, input: PatchCapabilities): Promise<CapabilityCommit> {
    const id = requirePathID(sessionID, "A session id is required")
    const parsed = patchCapabilitiesSchema.safeParse(input)
    if (!parsed.success) throw new BackendError("invalid", "Invalid capability selection")
    if (!(await this.registry()).encryption) throw unsupported()
    try {
      const commit = capabilityCommit(await this.client.requestJson<unknown>("PATCH", `/api/sessions/${encodeURIComponent(id)}`, {
        capabilities: { ...parsed.data, ...(parsed.data.expectedRevision === null ? { workspaceRoot: "." } : {}) },
      }))
      const expected = parsed.data.expectedRevision
      if (expected === null ? commit.revision !== 1 : commit.revision !== expected && commit.revision !== expected + 1) throw invalidHost()
      return commit
    } catch (error) {
      if (error instanceof HansHttpError && error.status === 403) throw new BackendError("not_found", "Not found")
      throw error
    }
  }
}
