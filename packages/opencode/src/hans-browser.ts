/**
 * Hans implementation of the owner browser port (openchat#221).
 *
 * Every call runs through `HansClient`, so it carries the request principal
 * (forwarded-user header) or the service credential exactly like every other
 * Hans call. Responses are re-validated and bounded here: the web client only
 * ever sees ids, roles, numbers and the single-use ticket from the documented
 * `protocol: 1` contract.
 */
import {
  BROWSER_FRAME_MAX_BYTES,
  type BrowserActionRequest,
  type BrowserAttachment,
  type BrowserAttachRequest,
  type BrowserAttachResult,
  type BrowserControlPatch,
  type BrowserControlView,
  type BrowserSigninRequest,
  type BrowserStreamTicketRequest,
  type BrowserTicket,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import { BrowserPortError } from "./browser"
import type { BrowserFrameBytes, BrowserPort, BrowserStreamTarget } from "./browser"
import { HansHttpError } from "./hans-client"
import type { HansClient } from "./hans-client"

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/** One bounded id from the host; a missing/oversized value fails closed. */
function id(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) {
    throw new BackendError("unavailable", "Hans backend returned an invalid browser response")
  }
  return value
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

function role(value: unknown): "viewer" | "controller" {
  if (value === "viewer" || value === "controller") return value
  // Fail closed: an unknown role must never be treated as a controller.
  throw new BackendError("unavailable", "Hans backend returned an invalid browser response")
}

/**
 * Keeps the host's real refusal status: a `plan` 403 stays 403 and a 429
 * keeps its bounded `Retry-After` instead of collapsing into a generic 502.
 */
function mapHansError(error: unknown): never {
  if (error instanceof HansHttpError) {
    if (error.status === 403) throw new BrowserPortError(403, "Hans refused the browser request")
    if (error.status === 429) {
      throw new BrowserPortError(429, "Hans rate limited the browser request", error.retryAfter)
    }
  }
  throw error
}

export class HansBrowserSurface implements BrowserPort {
  constructor(private readonly client: HansClient) {}

  private path(sessionID: string, suffix = ""): string {
    return `/api/sessions/${encodeURIComponent(sessionID)}${suffix}`
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    try {
      return await this.client.requestJson<T>(method, path, body)
    } catch (error) {
      mapHansError(error)
    }
  }

  private async bytes(
    path: string,
    accept: string,
    maxBytes: number,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    try {
      return await this.client.requestBytes("GET", path, accept, maxBytes)
    } catch (error) {
      mapHansError(error)
    }
  }

  async attach(sessionID: string, request: BrowserAttachRequest): Promise<BrowserAttachResult> {
    const body = await this.json<unknown>("POST", this.path(sessionID, "/attachments"), request)
    const parsed = record(body)
    const protocol = finite(parsed.protocol)
    if (protocol !== 1) {
      throw new BackendError("unavailable", "Hans backend returned an unsupported browser protocol")
    }
    return {
      attachmentID: id(parsed.attachmentID),
      role: role(parsed.role),
      protocol: 1,
      ...(finite(parsed.seq) !== undefined ? { seq: Math.trunc(finite(parsed.seq)!) } : {}),
    }
  }

  async list(sessionID: string): Promise<BrowserAttachment[]> {
    const body = await this.json<unknown>("GET", this.path(sessionID, "/attachments"))
    const data = record(body).data
    if (!Array.isArray(data)) return []
    return data.slice(0, 128).map((entry) => {
      const row = record(entry)
      return {
        id: id(row.id ?? row.attachmentID),
        role: role(row.role),
        connected: row.connected === true,
        ...(finite(row.lastSeen) !== undefined ? { lastSeen: finite(row.lastSeen)! } : {}),
      }
    })
  }

  async detach(sessionID: string, attachmentID: string): Promise<void> {
    await this.json(
      "DELETE",
      this.path(sessionID, `/attachments/${encodeURIComponent(attachmentID)}`),
    )
  }

  async control(sessionID: string): Promise<BrowserControlView> {
    const body = await this.json<unknown>("GET", this.path(sessionID, "/browser/control"))
    return controlView(body)
  }

  async setControl(sessionID: string, patch: BrowserControlPatch): Promise<BrowserControlView> {
    const body = await this.json<unknown>(
      "PATCH",
      this.path(sessionID, "/browser/control"),
      patch,
    )
    return controlView(body)
  }

  async action(sessionID: string, request: BrowserActionRequest): Promise<void> {
    await this.json("POST", this.path(sessionID, "/browser/actions"), request)
  }

  async frame(sessionID: string, frameID: string): Promise<BrowserFrameBytes> {
    return this.bytes(
      this.path(sessionID, `/browser/frames/${encodeURIComponent(frameID)}`),
      "image/jpeg",
      BROWSER_FRAME_MAX_BYTES,
    )
  }

  async ticket(sessionID: string, request: BrowserStreamTicketRequest): Promise<BrowserTicket> {
    const body = await this.json<unknown>(
      "POST",
      this.path(sessionID, "/browser/stream-ticket"),
      request,
    )
    const parsed = record(body)
    return {
      ticket: id(parsed.ticket),
      expiresAt: finite(parsed.expiresAt) ?? 0,
      attachmentID: id(parsed.attachmentID ?? request.attachmentID),
    }
  }

  async signin(sessionID: string, request: BrowserSigninRequest): Promise<void> {
    await this.json("POST", this.path(sessionID, "/browser/signin"), request)
  }

  streamTarget(sessionID: string): BrowserStreamTarget {
    return {
      url: this.client.urlFor(this.path(sessionID, "/browser/stream")),
      headers: this.client.upgradeHeaders(),
    }
  }
}

function controlView(value: unknown): BrowserControlView {
  const parsed = record(value)
  const lease = finite(parsed.leaseExpiresAt)
  return {
    control: parsed.control === "owner" ? "owner" : "agent",
    leaseExpiresAt: lease ?? null,
    ...(finite(parsed.updatedAt) !== undefined ? { updatedAt: finite(parsed.updatedAt)! } : {}),
  }
}
