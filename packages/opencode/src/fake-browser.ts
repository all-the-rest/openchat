/**
 * In-memory browser surface for `BACKEND_MODE=fake` (openchat#221).
 *
 * It mirrors the Hans semantics the pane relies on: one controller per
 * session (a new controller replaces the old one), viewers never drive, and
 * actions/sign-in require both a controller attachment and the owner control
 * lease. Frames are one static 1x1 JPEG; no real browser exists in tests.
 */
import type {
  BrowserActionRequest,
  BrowserAttachment,
  BrowserAttachRequest,
  BrowserAttachResult,
  BrowserControlPatch,
  BrowserControlView,
  BrowserSigninRequest,
  BrowserStreamTicketRequest,
  BrowserTicket,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import type { BrowserFrameBytes, BrowserPort } from "./browser"

/** 1x1 white baseline JPEG, 160 bytes. */
const TINY_JPEG_BASE64 =
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0a" +
  "HBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAA" +
  "AAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q=="

function tinyJpeg(): Uint8Array {
  return Uint8Array.from(Buffer.from(TINY_JPEG_BASE64, "base64"))
}

interface FakeAttachment {
  id: string
  role: "viewer" | "controller"
  connected: boolean
  lastSeen: number
}

/** Hans limits per `(owner, session, surface)`: one controller + four viewers. */
const MAX_VIEWERS = 4
const MAX_ATTACHMENTS = 128

/** Wires a browser surface to one backend's event bus and clock. */
export function createFakeBrowser(
  events: {
    emit(type: string, sessionID: string, data: Record<string, unknown>, durable: boolean): void
  },
  clock: () => number,
): FakeBrowserSurface {
  return new FakeBrowserSurface((type, data) => {
    const sid = typeof data.sessionID === "string" ? data.sessionID : ""
    events.emit(type, sid, data, false)
  }, clock)
}

export class FakeBrowserSurface implements BrowserPort {
  private readonly attachments = new Map<string, FakeAttachment[]>()
  private readonly controls = new Map<string, BrowserControlView>()
  private counter = 0
  private readonly now: () => number

  constructor(
    private readonly emit?: (type: string, data: Record<string, unknown>) => void,
    now: () => number = () => Date.now(),
  ) {
    this.now = now
  }

  private rows(sessionID: string): FakeAttachment[] {
    const existing = this.attachments.get(sessionID)
    if (existing) return existing
    const created: FakeAttachment[] = []
    this.attachments.set(sessionID, created)
    return created
  }

  private attachment(sessionID: string, attachmentID: string): FakeAttachment {
    const found = this.rows(sessionID).find((entry) => entry.id === attachmentID)
    if (!found) throw new BackendError("not_found", "Not found")
    return found
  }

  private controller(sessionID: string): FakeAttachment {
    const found = this.rows(sessionID).find((entry) => entry.role === "controller")
    if (!found) throw new BackendError("conflict", "No controller attachment")
    return found
  }

  private controlState(sessionID: string): BrowserControlView {
    const existing = this.controls.get(sessionID)
    if (existing) return existing
    const created: BrowserControlView = { control: "agent", leaseExpiresAt: null }
    this.controls.set(sessionID, created)
    return created
  }

  async attach(sessionID: string, request: BrowserAttachRequest): Promise<BrowserAttachResult> {
    const role = request.role ?? "controller"
    const rows = this.rows(sessionID)
    const previous = role === "controller" ? rows.find((entry) => entry.role === "controller") : undefined
    if (role === "viewer" && rows.filter((entry) => entry.role === "viewer").length >= MAX_VIEWERS) {
      throw new BackendError("conflict", "Too many browser viewers")
    }
    const total = rows.length - (previous ? 1 : 0)
    if (total >= MAX_ATTACHMENTS) throw new BackendError("conflict", "Too many browser attachments")
    if (previous) rows.splice(rows.indexOf(previous), 1)
    const attachment: FakeAttachment = {
      id: `att_fake_${++this.counter}`,
      role,
      connected: true,
      lastSeen: this.now(),
    }
    rows.push(attachment)
    if (previous) {
      // Same normalized SSE shape as the Hans translator: the NEW attachment
      // in `attachmentID`, the replaced one in `replacedAttachmentID`.
      this.emit?.("attachment.replaced", {
        sessionID,
        attachmentID: attachment.id,
        replacedAttachmentID: previous.id,
        surface: "browser",
        role: attachment.role,
      })
    }
    this.emit?.("attachment.attached", {
      sessionID,
      attachmentID: attachment.id,
      surface: "browser",
      role,
    })
    // A Hans browser pushes a frame after attach; the pane then fetches the
    // JPEG from the owner-scoped frame route.
    this.emit?.("browser.frame", {
      sessionID,
      frameID: "frame_fake_1",
      tabID: "tab_fake_1",
      width: 1280,
      height: 720,
    })
    return { attachmentID: attachment.id, role, protocol: 1 }
  }

  async list(sessionID: string): Promise<BrowserAttachment[]> {
    return this.rows(sessionID).map((entry) => ({ ...entry }))
  }

  async detach(sessionID: string, attachmentID: string): Promise<void> {
    const rows = this.rows(sessionID)
    const found = rows.find((entry) => entry.id === attachmentID)
    if (!found) throw new BackendError("not_found", "Not found")
    rows.splice(rows.indexOf(found), 1)
    this.emit?.("attachment.detached", {
      sessionID,
      attachmentID: attachmentID,
      surface: "browser",
      reason: "client",
    })
  }

  async control(sessionID: string): Promise<BrowserControlView> {
    // Hans requires a controller attachment for the control view.
    this.controller(sessionID)
    return { ...this.controlState(sessionID) }
  }

  async setControl(sessionID: string, patch: BrowserControlPatch): Promise<BrowserControlView> {
    const controller = this.controller(sessionID)
    const updated: BrowserControlView = {
      control: patch.control,
      leaseExpiresAt: patch.control === "owner" ? this.now() + 300_000 : null,
      updatedAt: this.now(),
    }
    this.controls.set(sessionID, updated)
    this.emit?.("browser.control", {
      sessionID,
      control: updated.control,
      leaseExpiresAt: updated.leaseExpiresAt,
      attachmentID: controller.id,
    })
    return { ...updated }
  }

  async action(sessionID: string, request: BrowserActionRequest): Promise<void> {
    const attachment = this.attachment(sessionID, request.attachmentID)
    // Hans accepts a controller under either lease; a viewer never drives.
    if (attachment.role !== "controller") {
      throw new BackendError("conflict", "Controller attachment required")
    }
  }

  async frame(): Promise<BrowserFrameBytes> {
    return { bytes: tinyJpeg(), contentType: "image/jpeg" }
  }

  async ticket(sessionID: string, request: BrowserStreamTicketRequest): Promise<BrowserTicket> {
    this.attachment(sessionID, request.attachmentID)
    return {
      ticket: `bst_fake_${++this.counter}`,
      expiresAt: this.now() + 30_000,
      attachmentID: request.attachmentID,
    }
  }

  async signin(sessionID: string, request: BrowserSigninRequest): Promise<void> {
    const attachment = this.attachment(sessionID, request.attachmentID)
    if (attachment.role !== "controller" || this.controlState(sessionID).control !== "owner") {
      throw new BackendError("conflict", "Controller attachment and owner control required")
    }
    if (request.password.length === 0) throw new BackendError("invalid", "Password required")
  }
}
