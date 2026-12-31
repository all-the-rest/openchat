import type { CapabilityCommit, CapabilityRegistry, CreateCapabilities, PatchCapabilities, SessionCapabilityView } from "@openchat/contracts"

/** Owner-scoped reads and CAS writes. The host, not OpenChat, owns effective intent. */
export interface CapabilityPort {
  registry(): Promise<CapabilityRegistry>
  session(sessionID: string): Promise<SessionCapabilityView>
  patch(sessionID: string, input: PatchCapabilities): Promise<CapabilityCommit>
}

export interface CreateSessionInput {
  capabilities?: CreateCapabilities
  title?: string
  /** Absolute workspace directory; the browser never chooses this. */
  directory: string
  /** Per-browser default applied at creation; ignored when unknown. */
  model?: string
  agent?: string
}
