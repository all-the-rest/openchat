import { describe, expect, it } from "vitest"
import { DOCUMENTS_TOOLS, handleRpc, SERVER_NAME } from "../src/mcp"

const call = async () => ({ text: "{}", isError: false })

describe("documents MCP protocol", () => {
  it("lists only fill/convert in the unsigned or stdio path", async () => {
    expect(DOCUMENTS_TOOLS.map((tool) => tool.name)).toEqual([
      "documents_fill",
      "documents_convert",
    ])
    const response = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, call)) as {
      result: { tools: { name: string }[] }
    }
    expect(response.result.tools.map((tool) => tool.name)).toEqual([
      "documents_fill",
      "documents_convert",
    ])
    for (const name of ["docx_from_text", "archive_list", "archive_extract"]) {
      expect(JSON.stringify(response)).not.toContain(name)
    }
  })

  it("handshakes with the pinned server name and negotiates a protocol", async () => {
    const response = (await handleRpc(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
      call,
    )) as { result: { serverInfo: { name: string }; protocolVersion: string } }
    expect(response.result.serverInfo.name).toBe(SERVER_NAME)
    expect(SERVER_NAME).toBe("openchat-documents")
    expect(response.result.protocolVersion).toBe("2024-11-05")
  })

  it("forwards tools/call and marks errors as results, never crashes", async () => {
    const forwarded: string[] = []
    const ok = await handleRpc(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "documents_fill", arguments: { templatePath: "s/files/a.docx" } },
      },
      async (name) => {
        forwarded.push(name)
        return { text: '{"ok":true}', isError: false }
      },
    )
    expect(forwarded).toEqual(["documents_fill"])
    expect(ok).toMatchObject({
      result: { content: [{ type: "text", text: '{"ok":true}' }] },
    })

    const failure = await handleRpc(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "documents_fill" } },
      async () => ({ text: "templatePath: bad", isError: true }),
    )
    expect(failure).toMatchObject({
      result: { isError: true, content: [{ text: "templatePath: bad" }] },
    })

    const unknown = await handleRpc(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "archive_list" } },
      call,
    )
    expect(unknown).toMatchObject({ error: { code: -32602, message: "Unknown tool" } })
  })

  it("treats a message without an id as a notification", async () => {
    expect(
      await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, call),
    ).toBeNull()
    expect(await handleRpc({ jsonrpc: "2.0", id: 1, method: "ping" }, call)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {},
    })
  })
})

it("advertises HTML PDF only with configured signed HTTP and refuses a forged session argument", async () => {
  const listed = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, call, undefined, true)
  expect(listed).toMatchObject({ result: { tools: [
    { name: "documents_fill" }, { name: "documents_convert" }, { name: "documents_html_to_pdf" }, { name: "documents_list_assets" },
  ] } })
  const request = { jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "documents_html_to_pdf", arguments: { sessionID: "s", html: "<h1>Hi</h1>" } } }
  expect(await handleRpc(request, call)).toMatchObject({ error: { code: -32602 } })
  expect(await handleRpc(request, call, { user: "u", session: "other" }, true)).toMatchObject({ result: { isError: true } })
  expect(await handleRpc(request, call, { user: "u" }, true)).toMatchObject({ result: { isError: true } })
  expect(await handleRpc(request, call, { user: "u", session: "s" }, true)).toMatchObject({ result: { content: [{ text: "{}" }] } })
})
