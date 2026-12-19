/**
 * Chat share links (#58): a whole conversation behind one expiring link.
 *
 * The link is a bearer secret: the server stores only its hash and shows the
 * URL once. The public view carries text turns only - never tool output,
 * reasoning, artifacts, workspace files or the session's directory.
 */

/** One minted link; the URL is returned once and never stored. */
export interface ShareLink {
  id: string
  /** Public path (`/shared/<token>`), absolute only in the owner's browser. */
  url: string
  createdAt: number
  expiresAt: number
}

/** The active link of one chat, without the (unrecoverable) URL. */
export interface ShareLinkStatus {
  share: Omit<ShareLink, "url"> | null
}

/** One turn of the public transcript: text only, in order. */
export interface SharedChatMessage {
  id: string
  role: "user" | "assistant"
  text: string
  created: number
}

/** What an anonymous visitor sees at `/shared/<token>`. */
export interface SharedChat {
  title: string
  createdAt: number
  expiresAt: number
  messages: SharedChatMessage[]
}
