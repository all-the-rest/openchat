# @openchat/artifact-tool

The MCP server for OpenChat's artifacts. `openchat_app_write` validates one
plain JavaScript module containing `function App(root)`, compiles it into a self-contained document and stores it
through the BFF. `openchat_document_write` stores one immutable document
version, and `openchat_document_read` reads a version's source (the head by
default) plus the lineage position. See
[`docs/implementation/09-artifacts.md`](../../docs/implementation/09-artifacts.md)
for the contract, the validator table and the compiler deviation, and
[`60-document-artifacts-revision.md`](../../docs/implementation/60-document-artifacts-revision.md)
for the document read tool.

```
model ──tools/call──▶ this server ──POST /internal/artifacts──▶ BFF store
                       validate, compile, shell        (bearer token)
```

## Run

```bash
pnpm install                                   # esbuild, once
pnpm --filter @openchat/artifact-tool run start   # stdio MCP server
```

The OpenCode entry (owner-owned `opencode.json`) is documented in
[`09-artifacts.md`](../../docs/implementation/09-artifacts.md#owner-step-the-mcp-entry).

| Variable | Meaning |
| --- | --- |
| `OPENCHAT_BFF_URL` | BFF base URL; defaults to `http://127.0.0.1:8787`. |
| `ARTIFACT_INTERNAL_TOKEN` | Bearer token for `POST /internal/artifacts`, the same value the BFF reads. Required. |

## Test

```bash
pnpm --filter @openchat/artifact-tool run test
```

The suite compiles real modules with esbuild in-process, stubs the BFF through
an injected `fetch` and opens no socket.
