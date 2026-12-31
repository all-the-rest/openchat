/**
 * Client for the POST share-target stash (#105).
 *
 * The OS share sheet posts files to the BFF without our session; the BFF holds
 * them behind a one-time token and redirects to `/share?stash=<token>`. This
 * module claims that token exactly once after the normal login round trip and
 * hands the files to the landing page as plain `File` objects. Nothing is
 * uploaded here: the files wait as pending chips until the owner sends.
 */

export interface ShareStashClaim {
  title: string
  text: string
  url: string
  files: File[]
}

export type ShareStashFailure = "unknown" | "failed"

export class ShareStashError extends Error {
  readonly code: ShareStashFailure

  constructor(code: ShareStashFailure) {
    super(code === "unknown" ? "The shared content is no longer available" : "The shared content could not be loaded")
    this.name = "ShareStashError"
    this.code = code
  }
}

function textField(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === "string" ? value : ""
}

/**
 * Claims one stash: `POST /api/share/stash/:token` (session route) answers the
 * share itself as multipart form data - text fields plus the files. The token
 * is consumed by the first claim, so a second attempt is an honest 404.
 */
export async function claimShareStash(token: string): Promise<ShareStashClaim> {
  let response: Response
  try {
    response = await fetch(`/api/share/stash/${encodeURIComponent(token)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "multipart/form-data" },
      body: "{}",
    })
  } catch {
    throw new ShareStashError("failed")
  }
  if (!response.ok) throw new ShareStashError(response.status === 404 ? "unknown" : "failed")
  let form: FormData
  try {
    form = await response.formData()
  } catch {
    throw new ShareStashError("failed")
  }
  return {
    title: textField(form, "title"),
    text: textField(form, "text"),
    url: textField(form, "url"),
    files: form.getAll("files").filter((value): value is File => typeof value !== "string"),
  }
}
