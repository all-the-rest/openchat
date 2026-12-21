#!/usr/bin/env node
// Two-user SSO acceptance (issue #94) against a running BFF + Hans:
// chats and files of one forwarded identity must be invisible to the other, a
// foreign id must answer 404, and an identity outside the signup group must
// not get an account.
//
// Black box: it only speaks HTTP the way the gate's browser does. run.sh
// starts the stack and passes the identities (username + Authentik uid) in
// IDENTITIES.

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"

const BASE = process.env.SSO_BASE_URL ?? "http://127.0.0.1:8787"
const identities = Object.fromEntries(
  readFileSync(process.env.IDENTITIES, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(" ")),
)

let failed = 0
async function test(name, run) {
  try {
    await run()
    console.log(`PASS ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL ${name}: ${error.message}`)
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message)
}
/** Asserts a status and carries the (bounded) answer into the failure. */
async function status(response, expected, label) {
  if (response.status === expected) return response
  const body = (await response.text()).slice(0, 300).replaceAll("\n", " ")
  throw new Error(`${label}: expected ${expected}, got ${response.status} ${body}`)
}

/** One forwarded identity, with the cookie jar the BFF hands out. */
function actor(username, { groups = "e2e-users" } = {}) {
  const cookies = new Map()
  const rawUid = identities[username]
  if (!rawUid) throw new Error(`no Authentik uid for ${username}`)
  // Caddy forwards sha256(uid), never the raw Authentik uid.
  const uid = createHash("sha256").update(rawUid).digest("hex")
  return async function call(method, path, body, extra = {}) {
    const headers = {
      "x-authentik-uid": uid,
      "x-authentik-username": username,
      "x-authentik-email": `${username}@example.invalid`,
      ...(groups ? { "x-authentik-groups": groups } : {}),
      ...extra,
    }
    if (cookies.size) {
      headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ")
    }
    if (body !== undefined && !(body instanceof Uint8Array)) {
      headers["content-type"] = "application/json"
      body = JSON.stringify(body)
    }
    // DELETE is state-changing: the BFF's JSON content-type rule applies even
    // with an empty body.
    if (method === "DELETE") headers["content-type"] = "application/json"
    const response = await fetch(BASE + path, { method, headers, body })
    for (const line of response.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(";")
      const index = pair.indexOf("=")
      cookies.set(pair.slice(0, index), pair.slice(index + 1))
    }
    return response
  }
}

const alpha = actor("e2e-alpha")
const beta = actor("e2e-beta")
const outsider = actor("e2e-outsider", { groups: "" })

await test("an identity outside the signup group gets no account", async () => {
  const response = await outsider("GET", "/api/auth/me")
  expect(!response.ok, `expected a refusal, got ${response.status}`)
})

await test("both group members are signed up", async () => {
  for (const [name, call] of [["alpha", alpha], ["beta", beta]]) {
    const response = await call("GET", "/api/auth/me")
    expect(response.ok, `${name}: /api/auth/me answered ${response.status}`)
  }
})

const created = {}
await test("alpha creates a chat", async () => {
  const response = await alpha("POST", "/api/sessions", { title: "alpha acceptance chat" })
  expect(response.ok, `create answered ${response.status}`)
  created.id = (await response.json()).id
  expect(typeof created.id === "string" && created.id !== "", "no session id")
})

await test("beta's sidebar does not list alpha's chat", async () => {
  const response = await beta("GET", "/api/sessions")
  expect(response.ok, `list answered ${response.status}`)
  const ids = (await response.json()).map((session) => session.id)
  expect(!ids.includes(created.id), "alpha's session leaked into beta's list")
})

await test("beta cannot read alpha's transcript", async () => {
  await status(await beta("GET", `/api/sessions/${created.id}/messages`), 404, "messages")
})

await test("beta cannot prompt into alpha's chat", async () => {
  await status(
    await beta("POST", `/api/sessions/${created.id}/prompt`, { text: "hi" }),
    404,
    "prompt",
  )
})

await test("beta cannot rename alpha's chat", async () => {
  await status(await beta("PATCH", `/api/sessions/${created.id}`, { title: "taken over" }), 404, "rename")
})

await test("alpha uploads a file into the chat", async () => {
  const response = await alpha(
    "POST",
    `/api/sessions/${created.id}/files?name=note.txt`,
    new TextEncoder().encode("hello from alpha\n"),
    { "content-type": "text/plain" },
  )
  await status(response, 201, "upload")
})

await test("beta cannot list, read or delete alpha's file", async () => {
  await status(await beta("GET", `/api/sessions/${created.id}/files`), 404, "list")
  await status(await beta("GET", `/api/sessions/${created.id}/files/note.txt`), 404, "read")
  await status(await beta("DELETE", `/api/sessions/${created.id}/files/note.txt`), 404, "delete")
})

await test("alpha reads the file back byte-exact", async () => {
  const response = await alpha("GET", `/api/sessions/${created.id}/files/note.txt`)
  expect(response.ok, `read answered ${response.status}`)
  expect((await response.text()) === "hello from alpha\n", "content changed")
})

await test("beta deletes alpha's chat and is refused", async () => {
  await status(await beta("DELETE", `/api/sessions/${created.id}`), 404, "delete chat")
})

await test("alpha still owns the chat and cleans up", async () => {
  const chat = await alpha("DELETE", `/api/sessions/${created.id}`)
  expect(chat.ok, `session delete answered ${chat.status}`)
})

if (failed) {
  console.log(`\n${failed} acceptance test(s) failed`)
  process.exit(1)
}
console.log("\nall acceptance tests passed")
