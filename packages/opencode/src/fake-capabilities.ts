import {
  createCapabilitiesSchema, patchCapabilitiesSchema,
  type CapabilityCommit, type CapabilityMetadata, type CapabilityRegistry,
  type ModelInfo, type PatchCapabilities, type SessionCapabilityView,
} from "@openchat/contracts"
import type { CapabilityPort } from "./capability-port"
import type { CreateSessionInput } from "./index"
import type { SessionState } from "./fake-state"
import type { FakeSessionStore } from "./fake-sessions"
import { BackendError } from "./errors"
import { currentHansUser } from "./hans-identity"

const catalog: CapabilityMetadata[] = [
  { id: "skill:fixture-release", name: "fixture-release", description: "Synthetic release instructions", revision: 1, exposure: "onDemand" },
  { id: "mcp:operator:fixture-github", name: "fixture-github", description: "Synthetic repository lookup", revision: 1, exposure: "onDemand" },
]

export interface FakeCapabilitySelection {
  revision: number
  overrides: Record<string, boolean>
}

function catalogFor(agent?: string) {
  return catalog.filter((item) => agent !== "plan" || item.id.startsWith("skill:"))
}

function choices(agent: string | undefined, input: { activate: string[]; suppress: string[] }) {
  const allowed = new Set(catalogFor(agent).map((item) => item.id))
  const entries = [...input.activate.map((id) => [id, true] as const), ...input.suppress.map((id) => [id, false] as const)]
  if (entries.some(([id]) => !allowed.has(id))) {
    throw new BackendError("invalid", "Capability is not available")
  }
  return Object.fromEntries(entries)
}

/** Deterministic owner-scoped fixture, not a second production capability registry. */
export class FakeCapabilityPort implements CapabilityPort {
  constructor(
    private readonly store: () => FakeSessionStore,
    private readonly listModels: () => Promise<ModelInfo[]>,
    private readonly changed: (sessionID: string, revision: number) => void,
  ) {}

  async registry(): Promise<CapabilityRegistry> {
    const models = (await this.listModels()).map((model) => ({ id: model.id, supported: true }))
    return { version: 1, nativeOnly: true, scope: "owner", encryption: true,
      defaultModelSupported: models.length > 0, models,
      catalog: catalog.map((metadata) => ({ metadata: { ...metadata }, defaultOverride: null })) }
  }

  async prepareCreate(input: CreateSessionInput): Promise<FakeCapabilitySelection | undefined> {
    if (input.capabilities === undefined) return undefined
    const parsed = createCapabilitiesSchema.safeParse(input.capabilities)
    if (!parsed.success) throw new BackendError("invalid", "Invalid capability selection")
    const registry = await this.registry()
    if (!(input.model === undefined ? registry.defaultModelSupported :
      registry.models.some((model) => model.id === input.model && model.supported))) {
      throw new BackendError("unsupported", "The host does not support native runtime capabilities")
    }
    return { revision: 1, overrides: choices(input.agent, parsed.data) }
  }

  private ownerSession(sessionID: string): SessionState {
    const session = this.store().get(sessionID)
    if (!session || session.capabilityOwner !== (currentHansUser() ?? "")) {
      throw new BackendError("not_found", "Not found")
    }
    return session
  }

  async session(sessionID: string): Promise<SessionCapabilityView> {
    const session = this.ownerSession(sessionID)
    const selection = session.capabilitySelection
    const models = await this.listModels()
    return { version: 1, supported: session.model ? models.some((model) => model.id === session.model) : models.length > 0,
      activationIsIntent: true, mode: selection ? "native" : "legacy", revision: selection?.revision ?? null,
      catalog: catalogFor(session.agent).map((metadata) => {
        const selected = selection?.overrides[metadata.id]
        return { metadata: { ...metadata }, active: selected === true, advertised: false,
          override: selected === true ? "activate" : selected === false ? "suppress" : "inherit" }
      }) }
  }

  async patch(sessionID: string, input: PatchCapabilities): Promise<CapabilityCommit> {
    const parsed = patchCapabilitiesSchema.safeParse(input)
    if (!parsed.success) throw new BackendError("invalid", "Invalid capability selection")
    // Identity and CAS are checked after the only async step, before mutation.
    const models = await this.listModels()
    const session = this.ownerSession(sessionID)
    if (!(session.model ? models.some((model) => model.id === session.model) : models.length > 0)) {
      throw new BackendError("unsupported", "The host does not support native runtime capabilities")
    }
    const current = session.capabilitySelection
    if ((current?.revision ?? null) !== parsed.data.expectedRevision) {
      throw new BackendError("conflict", "Session changed concurrently")
    }
    const edits = choices(session.agent, parsed.data)
    const changed = !current || Object.entries(edits).some(([id, value]) => current.overrides[id] !== value)
    const next = changed ? (current?.revision ?? 0) + 1 : current!.revision
    if (changed) {
      session.capabilitySelection = { revision: next, overrides: { ...current?.overrides, ...edits } }
      this.changed(sessionID, next)
    }
    return { version: 1, revision: next }
  }
}
