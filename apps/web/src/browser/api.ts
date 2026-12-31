/**
 * BFF client for the owner browser surface (openchat#221).
 *
 * Every call is same-origin and cookie-authenticated; the BFF holds the Hans
 * credentials. Frame bytes are loaded by the browser itself from the
 * owner-scoped frame route, so no URL or ticket is ever stored in the app.
 */
import type {
  BrowserActionRequest,
  BrowserAttachRequest,
  BrowserAttachResult,
  BrowserControlPatch,
  BrowserControlView,
  BrowserSigninRequest,
} from "@openchat/contracts"
import { request } from "../api/transport"

const sessionPath = (sessionID: string) => `/api/sessions/${encodeURIComponent(sessionID)}`

export const browserApi = {
  attach(sessionID: string, body: BrowserAttachRequest): Promise<BrowserAttachResult> {
    return request<BrowserAttachResult>(`${sessionPath(sessionID)}/attachments`, {
      method: "POST",
      body: JSON.stringify(body),
    })
  },

  detach(sessionID: string, attachmentID: string): Promise<void> {
    return request<void>(
      `${sessionPath(sessionID)}/attachments/${encodeURIComponent(attachmentID)}`,
      {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      },
    )
  },

  /** `src` for the frame image; the browser sends the session cookie itself. */
  frameURL(sessionID: string, frameID: string): string {
    return `${sessionPath(sessionID)}/browser/frames/${encodeURIComponent(frameID)}`
  },

  action(sessionID: string, body: BrowserActionRequest): Promise<{ ok: true }> {
    return request<{ ok: true }>(`${sessionPath(sessionID)}/browser/actions`, {
      method: "POST",
      body: JSON.stringify(body),
    })
  },

  control(sessionID: string): Promise<BrowserControlView> {
    return request<BrowserControlView>(`${sessionPath(sessionID)}/browser/control`)
  },

  setControl(sessionID: string, patch: BrowserControlPatch): Promise<BrowserControlView> {
    return request<BrowserControlView>(`${sessionPath(sessionID)}/browser/control`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  },

  signin(sessionID: string, body: BrowserSigninRequest): Promise<{ ok: true }> {
    return request<{ ok: true }>(`${sessionPath(sessionID)}/browser/signin`, {
      method: "POST",
      body: JSON.stringify(body),
    })
  },
}
