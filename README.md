# OpenChat

A clean-room, self-hosted chat UI for an AI agent, running on the
[Hans](https://github.com/all-the-rest/hans) backend (the OpenCode-compatible
successor) and served behind an Authentik SSO gate.

**Status:** 3.0.1 is in production at `chat.all-the.rest`: multi-user accounts
with roles, per-user isolation, streaming chat with tools and artifacts, and
on-device dictation. Hans is pinned to its latest release; the deployment is
documented in [`docs/implementation/38-hans-deployment.md`](docs/implementation/38-hans-deployment.md).

## Goal

A single-user chat interface that feels like a modern assistant UI while
keeping all data, models, tools and agents local or self-hosted:

- chat with streaming, reasoning, tool calls and cancellation
- Markdown, code, tables, formulas, diagrams and artifacts
- file and image attachments, image generation
- agents, planning, todos, subagents and background tasks
- browser, file and MCP tools
- SSO through Authentik (the password/session path stays as a fallback), with
  multi-user accounts, roles and per-user isolation; the agent backend is never
  public
- UI i18n with English and German
- a fake backend and fake model so tests and UI work never spend provider quota

V2 (specified, not v1): dictation, interactive artifacts and multi-source/app
search.

## Architecture in three sentences

The browser talks only to a small web app (BFF) that handles authentication,
same-origin proxying and UI delivery. The BFF talks to an internal Hans server
through the `ChatBackend` port (`HansBackend` in `packages/opencode`).
Hans owns sessions, models, agents, tools, permissions and MCP — the UI is the
shell around it.

See [`docs/architecture/01-system.md`](docs/architecture/01-system.md).

## Documents

| Area | Entry point |
| --- | --- |
| Clean-room method | [`docs/clean-room/00-method.md`](docs/clean-room/00-method.md) |
| Observation log | [`docs/clean-room/01-observation-log.md`](docs/clean-room/01-observation-log.md) |
| Surface inventory | [`docs/clean-room/02-surface-inventory.md`](docs/clean-room/02-surface-inventory.md) |
| Rendering matrix | [`docs/clean-room/03-rendering-matrix.md`](docs/clean-room/03-rendering-matrix.md) |
| Specification (filter) | [`docs/spec/README.md`](docs/spec/README.md) |
| Feasibility | [`docs/matrix/01-feasibility.md`](docs/matrix/01-feasibility.md) |
| OpenCode integration | [`docs/architecture/02-opencode-integration.md`](docs/architecture/02-opencode-integration.md) |
| Auth & deployment | [`docs/architecture/03-auth-deployment.md`](docs/architecture/03-auth-deployment.md) |
| Artifact sandbox | [`docs/architecture/04-artifact-sandbox.md`](docs/architecture/04-artifact-sandbox.md) |
| Testing & fake backend | [`docs/architecture/05-testing.md`](docs/architecture/05-testing.md) |
| Hans backend | [`docs/implementation/37-hans-backend.md`](docs/implementation/37-hans-backend.md) |
| Roadmap | [`docs/roadmap.md`](docs/roadmap.md) |

## Boundaries

This project is not a fork, extract or redistribution of OpenAI code, assets or
prompts. Only observable behavior and interactions of the web surface are
studied and reimplemented in original code. Product name, logo and visual
identity are independent; "ChatGPT" and "OpenAI" are not used as product names
or trademarks.

Details: [`docs/clean-room/00-method.md`](docs/clean-room/00-method.md).

## Tooling for the analysis phase

REA (Reverse Engineer Anything) and the browse extension are optional local
tools for the observer. Neither is required to build or run the app, and neither
is vendored in this repository.

- **REA** — MCP server from the MIT-licensed
  [`rea-agents`](https://www.npmjs.com/package/rea-agents) package. It requires
  Node.js ≥ 26.12.1, so pin a compatible interpreter:

  ```bash
  npm install --prefix ~/.local/share/rea-mcp rea-agents@6.9.0
  # then register the MCP server in your user-level OpenCode config:
  #   "command": ["<node-bin>", "~/.local/share/rea-mcp/node_modules/rea-agents/scripts/rea.mjs", "mcp"]
  ```

- **browse** — OpenCode browser MCP used to observe the reference UI with the
  owner's own account. Cookies and session data never leave the browser.

Project configuration in `opencode.json` therefore contains no machine-specific
paths; local MCP servers live in the user-level config.

## Install and run

**Supported platform: Linux x86-64 (`linux/amd64`).** The release images are
published for that platform only; macOS and Windows are not target platforms.

Local development (Node ≥ 24, pnpm ≥ 10, Git, Python 3 and stable Rust
with rustup). Run from the repository root with `RUNE_DIR` set to an
absolute path to a fresh Rune checkout location:

```bash
pnpm install
cp .env.example .env   # fill in the required secrets, see the comments
rustup target add wasm32-unknown-unknown
cargo install --locked wasm-bindgen-cli --version 0.2.129
rev=$(sed -n 's/.*rev = "\([0-9a-f]*\)".*/\1/p' apps/web-rune/Cargo.toml | head -1)
git init "${RUNE_DIR:?set RUNE_DIR first}"
git -C "$RUNE_DIR" fetch --depth 1 https://github.com/anomalyco/rune "$rev"
git -C "$RUNE_DIR" checkout FETCH_HEAD
RUNE_DIR="$RUNE_DIR" apps/web-rune/build-web.sh --dev --no-html --out ../web/public/rune
pnpm run dev           # BFF on :8787, web on :5173
```

Repeat the `build-web.sh` step after native changes and before building a
local preview. Without `apps/web/public/rune`, the host-only build used by
fast CI can pass but the browser cannot mount the app. The BFF image builds
its own release bundle; it does not use this local output.

Docker Compose (the BFF serves the built SPA on one origin; the Hans overlay
is required for the in-stack backend):

```bash
cp .env.example .env
docker compose --profile hans -f compose.dev.yaml -f compose.hans.yaml up -d --build
```

The BFF answers `GET /healthz` with the app version; the chat surface is
served from that origin. For the hardened remote stack — loopback disk
images, the derived Hans image and the deploy driver — follow
`docs/implementation/38-hans-deployment.md`. It needs `.env` values for
`HANS_PASSWORD`, `ARTIFACT_HOST_URL`, `ARTIFACT_SIGNING_KEY`,
`ARTIFACT_INTERNAL_TOKEN` and `MEMORY_INTERNAL_TOKEN`; `deploy/env.example`
documents them.

## Development

After the [local setup](#install-and-run):

```bash
pnpm run dev        # BFF on :8787, web on :5173
pnpm run gates:fast # lint, typecheck, unit tests, build, ratchet
```

Requirements: Node ≥ 24, pnpm ≥ 10, a Hans server for the chat backend
(or `BACKEND_MODE=fake`), optionally Docker for deployment.

## License

To be decided. All rights reserved until then.
