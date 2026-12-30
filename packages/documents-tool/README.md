# @openchat/documents-tool

The MCP wrapper for the chat-file documents tools. It exposes
`documents_fill` and `documents_convert` with the same inputs as the Python
tool (`templatePath`, `values`, optional `name`). Signed HTTP deployments also
expose `documents_html_to_pdf` (`sessionID`, `html`, optional `name`).
It is a **thin client**: every call is a `POST /internal/documents` to the BFF
with the shared internal token. It never sees template or output file bytes,
has no workspace access and holds no documents-service credential.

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


The HTML PDF tool is advertised only by the HTTP sidecar when the Hans
principal verifier is configured. Set `HANS_MCP_PRINCIPAL_SECRET` (at least
32 characters) in the deployment environment and seed the matching
`mcp.servers[].principalSecret` for `openchat-documents` in Hans using
`deploy/hans/seed-hans-mcp.py`; verify the seeded config with the same
script's `--check` preflight before starting the sidecar. The compose
sidecar supplies the corresponding `HANS_MCP_SERVER_NAME`. These values
must match; never expose or log the secret. An unsigned/stdio setup retains
the existing fill/convert tools but does not advertise HTML PDF. A signed
call still requires the current authenticated chat session.
