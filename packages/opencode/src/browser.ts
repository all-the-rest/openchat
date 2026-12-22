/**
 * Backend port for the owner browser surface (openchat#221).
 *
 * Hans owns the browser, the sandbox and the control lease; OpenChat only
 * renders frames and forwards whitelisted input. The port keeps that surface
 * optional: a host without a browser leaves `ChatBackend.browser` undefined,
 * and the BFF answers a fixed 404 instead of pretending a pane exists.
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

/**
 * A browser call the host refused with a real HTTP status (403 plan/feature,
 * 429 rate limit). The BFF maps these onto the same status with a fixed
 * message instead of collapsing them into a generic 502.
 */
export class BrowserPortError extends BackendError {
  readonly status: number
  /** Whole seconds from the host's `Retry-After`, when it sent one. */
  readonly retryAfter: number | undefined

  constructor(status: number, message: string, retryAfter?: number) {
    super("unavailable", message)
    this.name = "BrowserPortError"
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** Frame bytes with their (fixed, image/jpeg) media type. */
export interface BrowserFrameBytes {
  bytes: Uint8Array
  contentType: string
}

/**
 * Where the BFF opens the live WebSocket tunnel: the Hans URL plus the
 * headers that authenticate this request's principal. Built only inside a
 * principal context, so the identity is never guessed from client headers.
 */
export interface BrowserStreamTarget {
  url: string
  headers: Record<string, string>
}

export interface BrowserPort {
  attach(sessionID: string, request: BrowserAttachRequest): Promise<BrowserAttachResult>
  list(sessionID: string): Promise<BrowserAttachment[]>
  detach(sessionID: string, attachmentID: string): Promise<void>
  control(sessionID: string): Promise<BrowserControlView>
  setControl(sessionID: string, patch: BrowserControlPatch): Promise<BrowserControlView>
  action(sessionID: string, request: BrowserActionRequest): Promise<void>
  frame(sessionID: string, frameID: string): Promise<BrowserFrameBytes>
  ticket(sessionID: string, request: BrowserStreamTicketRequest): Promise<BrowserTicket>
  signin(sessionID: string, request: BrowserSigninRequest): Promise<void>
  /**
   * Upgrade target for the live stream. Absent when this host cannot proxy a
   * WebSocket (the fake backend), so the BFF route answers 404 there.
   */
  streamTarget?(sessionID: string): BrowserStreamTarget
}
