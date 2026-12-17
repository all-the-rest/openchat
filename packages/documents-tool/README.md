# @openchat/documents-tool

The MCP wrapper for the chat-file documents tools. It exposes exactly two
tools — `documents_fill` and `documents_convert` — with the same inputs as the
python tool's tools (`templatePath`, `values`, optional `name`). It is a
**thin client**: every call is a `POST /internal/documents` to the BFF with the
shared internal token. It never sees template bytes, has no workspace access
and holds no documents-service credential.

```
model ──tools/call──▶ this server ──POST /internal/documents──▶ BFF ──▶ documents service
                       (op + args JSON)            (bearer token)   (BFF only; reads/writes chats)
```

## Run

```bash
pnpm install
pnpm --filter @openchat/documents-tool run start   # stdio MCP server
```

| Variable | Meaning |
| --- | --- |
| `OPENCHAT_BFF_URL` | BFF base URL; defaults to `http://127.0.0.1:8787`. |
| `DOCUMENTS_INTERNAL_TOKEN` | Bearer token for `POST /internal/documents`, the same value the BFF reads. Required, 32+ characters. |
| `OPENCHAT_MCP_HTTP_PORT` | When set, serve stateless HTTP JSON-RPC instead of stdio (Hans sidecar). |
| `OPENCHAT_MCP_HTTP_TOKEN` | Bearer token Hans must present in HTTP mode. Required, 32+ characters. |

The two python-runtime tools (`docx_from_text`, the archive tools) are not
offered here: neither the BFF nor this sidecar carries a sandboxed interpreter.

## Test

```bash
pnpm --filter @openchat/documents-tool run test
```

The suite stubs the BFF through an injected `fetch`; the HTTP tests open only
an ephemeral loopback socket.
