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


### Reusing chat files in a PDF

In signed current-session mode, first call `documents_list_assets` with that
session ID. Results contain only name, size, MIME and SHA-256, never file
bytes or a host path. Pages contain up to 50 entries sorted by exact stored
name; pass the last name as `after` if `truncated` is true. The listing is
a metadata snapshot, not a file integrity receipt.

For `documents_html_to_pdf`, pass selected PNG/JPEG references with their
exact listed fields and a unique short ASCII `key`. In HTML use
`<img src="bloodpdf://asset-photo">` for key `photo`. A maximum of four
images, 2 MiB each / 4 MiB total, and 1.5 million decoded pixels each /
3 million total is permitted. Animated and invalid images are rejected.
The isolated renderer receives only the explicitly selected verified bytes
and registers them under synthetic names; no arbitrary paths or network
resources are resolved. Missing/unresolved asset references are rejected.
Output remains subject to existing file quotas and
artifact limits.

References are scoped to the currently signed owned chat. Later turns and
server restarts can rediscover indexed files. Deletion or changed bytes
invalidate references; any replacement with identical name and bytes
has the same content identity. The BFF checks integrity again before
publishing the output and rechecks account ownership before the card receipt.
The session/account and filesystem stores are not a single global transaction.
Existing session archive/delete/fork behavior
applies: no cross-session lookup or implicit file copying is introduced.
An image reference is not a vision attachment and does not send its binary
payload to a model.
