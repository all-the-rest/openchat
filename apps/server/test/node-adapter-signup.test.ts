import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  FakeRequest,
  cleanupDirs,
  dirs,
  makeHarness,
  run,
} from "./node-adapter-harness"

afterEach(cleanupDirs)

/**
 * The pre-buffer gate refuses an unauthenticated request before its body is
 * read. A header-mode identity in the signup group has no account YET, so the
 * adapter must let it through to the middleware that provisions it - while an
 * identity outside the group keeps the ordinary early 401.
 */
describe("node adapter signup pass-through", () => {
  async function harness(signupGroup = "openchat") {
    const dir = await mkdtemp(join(tmpdir(), "openchat-adapter-"))
    dirs.push(dir)
    return makeHarness({
      env: {
        WORKSPACE_DIR: dir,
        AUTH_MODE: "header",
        AUTH_HEADER_TRUSTED_PROXY: "127.0.0.1/32",
        AUTHENTIK_END_SESSION_URL: "https://auth.example.com/logout",
        AUTH_SIGNUP_GROUP: signupGroup,
      },
    })
  }

  function signupRequest(headers: Record<string, string>): FakeRequest {
    const request = new FakeRequest({
      method: "POST",
      url: "/api/sessions",
      headers: { "content-type": "application/json", ...headers },
    })
    request.pushChunk(JSON.stringify({ title: "JIT" }))
    request.finish()
    return request
  }

  it("lets a gated signup identity reach the app so its middleware can provision it", async () => {
    const harnessed = await harness()
    const response = await run(
      harnessed,
      signupRequest({ "x-authentik-uid": "uid-adapter-new", "x-authentik-groups": "openchat" }),
    )
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ id: expect.any(String) })
    expect(harnessed.fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("still refuses an identity the group does not cover before reading the body", async () => {
    const harnessed = await harness()
    const request = new FakeRequest({
      method: "POST",
      url: "/api/sessions",
      headers: {
        "content-type": "application/json",
        "x-authentik-uid": "uid-adapter-other",
        "x-authentik-groups": "someone-else",
      },
    })
    // Never finished: settling at all proves the body was not awaited.
    request.pushChunk("never-finished")
    const response = await run(harnessed, request)
    expect(response.statusCode).toBe(401)
    expect(harnessed.fetchSpy).not.toHaveBeenCalled()
    expect(request.iterations).toBe(0)
    request.destroy()
  })
})
