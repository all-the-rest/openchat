import { expect } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import { json } from "./helpers"
import type { TestServer } from "./helpers"

/** POSTs one Google action with the session cookie and a JSON body. */
export async function post(server: TestServer, cookie: string, path: string): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
}

function stateCookieHeader(setCookie: string | null): string {
  const pair = (setCookie ?? "").split(";")[0] ?? ""
  if (!pair.startsWith("oc_google_state=")) throw new Error(`no state cookie in ${setCookie}`)
  return pair
}

export async function getStatus(server: TestServer, cookie: string): Promise<GoogleStatus> {
  const response = await server.app.request("/api/auth/google/status", {
    headers: { cookie },
  })
  expect(response.status).toBe(200)
  return json<GoogleStatus>(response)
}

/** Runs login-url and returns the fake callback path plus the state cookie pair. */
export async function startFlow(
  server: TestServer,
  cookie: string,
): Promise<{ callbackPath: string; stateCookie: string }> {
  const response = await post(server, cookie, "/api/auth/google/login-url")
  expect(response.status).toBe(200)
  const { url } = await json<{ url: string }>(response)
  return { callbackPath: url, stateCookie: stateCookieHeader(response.headers.get("set-cookie")) }
}

export async function callback(
  server: TestServer,
  cookie: string,
  path: string,
): Promise<Response> {
  return server.app.request(path, { headers: { cookie } })
}
