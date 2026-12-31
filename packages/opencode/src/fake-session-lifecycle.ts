import type {
  ArtifactDocumentSummary,
  ArtifactPart,
  EventEnvelope,
  FormAnswer,
  FormField,
  FormRequest,
  Message,
  ModelInfo,
  SessionHandoff,
  SessionInfo,
  TranscriptPage,
  TranscriptPageRequest,
} from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import type { CreateSessionInput, SessionFlags } from "./index"
import type { FakeCompaction } from "./fake-compaction"
import type { FakeEvents } from "./fake-events"
import type { FakeForms } from "./fake-forms"
import { BackendError } from "./errors"
import { FakeCapabilityPort } from "./fake-capabilities"
import { currentHansUser } from "./hans-identity"
import { forkSessionState } from "./fake-fork"
import { clone } from "./fake-parts"
import type { PartWriter } from "./fake-parts"
import { FakePolicyStore } from "./fake-policy"
import type { FakeSessionStore } from "./fake-sessions"
import { fakeMessagePage } from "./fake-message-page"
import { longTranscriptMessages } from "./fake-seed"
import type { SessionState } from "./fake-state"

/**
 * Session lifecycle and interactive forms of the fake backend. Split from the
 * facade so `fake.ts` stays within the file-length budget; everything here
 * works against the injected store, the event fan-out and the form store.
 */
export abstract class FakeSessionLifecycle extends FakePolicyStore {
  protected abstract readonly store: FakeSessionStore
  protected abstract readonly events: FakeEvents
  protected abstract readonly clock: () => number
  protected abstract readonly forms: FakeForms
  protected abstract readonly compaction: FakeCompaction
  protected abstract readonly parts: PartWriter
  abstract listModels(): Promise<ModelInfo[]>
  readonly capabilities = new FakeCapabilityPort(
    () => this.store, () => this.listModels(),
    (sessionID, capabilityRevision) => this.events.emit(EVENT.sessionUpdated, sessionID, { sessionID, fields: ["capabilities"], capabilityRevision }, true),
  )

  /**
   * Fake-mode test seam (#76): emits one envelope on the same stream the BFF
   * observer reads, so E2E can trigger each notification kind without a host.
   */
  emitTestEvent(type: string, sessionID: string, data: Record<string, unknown>): EventEnvelope {
    return this.events.emit(type, sessionID, data, false)
  }

  async listSessions(): Promise<SessionInfo[]> {
    return this.store.list()
      .map((session) => {
        const info = clone(session.info)
        const usage = this.compaction.usageOf(session.info.id)
        if (usage) info.usage = usage
        return info
      })
      .sort((left, right) => left.created - right.created)
  }

  async listOwnedSessionIDs(_options?: { requireComplete?: boolean }): Promise<string[]> {
    const owner = currentHansUser()
    return this.store.list().filter((session) => session.owner === owner).map((session) => session.info.id)
  }

  async listMessages(sessionID: string): Promise<Message[]> {
    return this.requireSession(sessionID).messages.map((message) => clone(message))
  }

  async listMessagePage(sessionID: string, page: TranscriptPageRequest): Promise<TranscriptPage> {
    return clone(fakeMessagePage(this.requireSession(sessionID).messages, page))
  }

  /** Fake-mode fixture control (#92): append the deterministic rich transcript. */
  seedTranscript(sessionID: string, count: number): number {
    const session = this.requireSession(sessionID)
    const messages = longTranscriptMessages(sessionID, count, this.clock(), this.events.nextID("msg"))
    session.messages.push(...messages)
    session.info.updated = this.clock()
    return messages.length
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    const capabilities = input.capabilities === undefined ? undefined : await this.capabilities.prepareCreate(input)
    const created = this.clock()
    // An empty title lets the UI render its own localized placeholder.
    const info: SessionInfo = {
      id: this.events.nextID("ses"), title: input.title?.trim() ?? "",
      directory: input.directory, created, updated: created,
      pinned: false, archived: false, paused: false,
    }
    const state = this.store.create(info, input.model, input.agent)
    state.owner = currentHansUser()
    state.capabilityOwner = currentHansUser() ?? ""
    state.capabilitySelection = capabilities
    this.events.emit(EVENT.sessionCreated, info.id, {
      sessionID: info.id, title: info.title, directory: info.directory,
    }, true)
    return { ...clone(info), ...(capabilities ? { capabilities: { version: 1 as const, revision: capabilities.revision } } : {}) }
  }

  async forkSession(sessionID: string, beforeMessageID: string): Promise<SessionInfo> {
    const parent = this.requireSession(sessionID)
    const owner = currentHansUser() ?? ""
    if (parent.owner !== undefined && parent.owner !== currentHansUser()) throw new BackendError("not_found", "Not found")
    if (parent.capabilitySelection && parent.capabilityOwner !== owner) throw new BackendError("not_found", "Not found")
    const forked = forkSessionState(parent, beforeMessageID, {
      id: this.events.nextID("ses"),
      now: this.clock(),
    })
    if (!forked) {
      throw new BackendError("invalid", `Unknown message: ${beforeMessageID}`)
    }
    forked.owner = currentHansUser()
    forked.capabilityOwner = owner
    if (parent.capabilitySelection) {
      forked.capabilitySelection = { revision: 1, overrides: { ...parent.capabilitySelection.overrides } }
      forked.agent = parent.agent
      forked.model = parent.model
    }
    this.store.seed(forked)
    this.events.emit(EVENT.sessionCreated, forked.info.id, {
      sessionID: forked.info.id,
      title: forked.info.title,
      directory: forked.info.directory,
      branchOf: forked.info.branchOf,
      branchBefore: forked.info.branchBefore,
    }, true)
    return clone(forked.info)
  }

  async putInstruction(sessionID: string, key: string, value: string): Promise<void> {
    const session = this.requireSession(sessionID)
    session.instructions ??= new Map()
    session.instructions.set(key, value)
  }

  async renameSession(sessionID: string, title: string): Promise<SessionInfo> {
    return this.store.rename(sessionID, title, this.clock())
  }

  async setSessionFlags(sessionID: string, flags: SessionFlags): Promise<SessionInfo> {
    if (flags.pinned === undefined && flags.archived === undefined) {
      throw new BackendError("invalid", "At least one of pinned or archived is required")
    }
    return this.store.setFlags(sessionID, flags, this.clock())
  }

  async pauseSession(sessionID: string): Promise<SessionInfo> {
    return this.store.setPaused(sessionID, true, this.clock())
  }

  async resumeSession(sessionID: string): Promise<SessionInfo> {
    return this.store.setPaused(sessionID, false, this.clock())
  }

  async listSessionHandoffs(sessionID: string): Promise<SessionHandoff[]> {
    this.requireSession(sessionID)
    return this.listHandoffsOf(sessionID)
  }

  async markHandoffHandled(sessionID: string, handoffID: string): Promise<void> {
    this.requireSession(sessionID)
    if (!this.markHandoffOf(sessionID, handoffID)) {
      throw new BackendError("not_found", `Unknown handoff: ${handoffID}`)
    }
  }

  async listForms(sessionID: string): Promise<FormRequest[]> {
    this.requireSession(sessionID)
    return this.forms.list(sessionID)
  }

  async replyForm(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    this.requireSession(sessionID)
    this.forms.reply(sessionID, formID, answer)
  }

  /** Fake-mode control: opens one form a browser has to answer. */
  seedForm(sessionID: string, fields?: FormField[]): FormRequest {
    this.requireSession(sessionID)
    return this.forms.seed(sessionID, fields)
  }

  /** Fake-mode probe: count, failures and the last reason. */
  compactionRecord(sessionID: string): ReturnType<FakeCompaction["record"]> {
    return this.compaction.record(sessionID)
  }

  /** Fake-mode control: reported usage before a turn has finished. */
  setContextUsage(sessionID: string, tokens: number): void {
    this.requireSession(sessionID)
    this.compaction.setUsage(sessionID, tokens)
  }

  /** Fake-mode control: the next `times` compactions fail. */
  failNextCompaction(sessionID: string, times = 1): void {
    this.requireSession(sessionID)
    this.compaction.failNext(sessionID, times)
  }

  /**
   * Fake-mode control (#96): attach a document artifact part to an existing
   * assistant message and emit the same `session.artifact` envelope a real
   * write produces. Without a real MCP transport this is the live-part seam.
   */
  addArtifactPart(
    sessionID: string,
    messageID: string,
    spec: {
      artifactID: string
      title: string
      mime?: string
      document?: ArtifactDocumentSummary
    },
  ): ArtifactPart | null {
    const state = this.requireSession(sessionID)
    const message = state.messages.find((entry) => entry.id === messageID)
    if (!message || message.role !== "assistant") return null
    const part = this.parts.addArtifact(sessionID, message, spec)
    state.info.updated = this.clock()
    return clone(part)
  }

  /** Fake-mode probe: the stored value of one instruction entry. */
  getInstruction(sessionID: string, key: string): string | undefined {
    return this.requireSession(sessionID).instructions?.get(key)
  }

  protected override requireSession(sessionID: string): SessionState {
    return this.store.require(sessionID)
  }
}
