# 64 — Chat share links (#58)

Status: shipped on #58. A whole chat can be shared behind one signed,
expiring, read-only link; export stays the way to take a chat out of the app.

Contracts: `ShareLink`, `ShareLinkStatus`, `SharedChat`, `SharedChatMessage`
(`packages/contracts/src/share.ts`). Store: `apps/server/src/share-store.ts`.
Routes: `apps/server/src/share-routes.ts`. Client:
`apps/web/src/api/share.ts`, `apps/web/src/chat/ShareChatButton.tsx`,
`apps/web/src/pages/SharedChatPage.tsx`.

## Owner API (session required)

- `GET /api/sessions/:id/share` → `{ share: { id, createdAt, expiresAt } | null }`.
  The URL is never part of this answer.
- `POST /api/sessions/:id/share` → `ShareLink` including `url`
  (`/shared/<token>`). Minting again **rotates**: the previous active link of
  that chat is revoked in the same step.
- `DELETE /api/shares/:id` → revokes one link. The link's owner may revoke it;
  an `admin` or `super-admin` may revoke any link. Another account gets the
  same 404 as an unknown id.

All three prove chat ownership before acting (`canAccessSession`, the
chat-file routes' check): unknown or foreign sessions are a 404, never a
403 that would confirm the chat exists.

## Public read

`GET /api/share/:token` is the only `/api/*` route outside the session guard.
The token is the credential: a 32-byte random bearer value, looked up by its
sha256 hash. `GET` under exactly this prefix is exempt, in the Hono
middleware and in the node adapter's pre-buffering gate alike
(`isPublicSharePath`); the owner-side `/api/shares/*` routes and non-GET
requests still require a session.

The answer is `SharedChat`: the chat title, creation and expiry, and the
messages. Each message keeps only its text parts, joined in order; reasoning,
tool calls and their outputs, errors and artifacts are dropped, and turns
without text are omitted. The read runs in the link owner's identity
(`runWithHansUser`), because the anonymous visitor has none, and the scope
ends before the response is sent. Responses carry `Cache-Control: no-store`
and `Referrer-Policy: no-referrer`.

The edge gate exempts exactly what the anonymous page needs: `/shared/*`, the
`GET /api/share/*` read, and the static shell (`/assets/*`, `/sw.js`,
`/manifest.webmanifest`, `/icons/*` - the public build outputs `index.html`
references; nothing authenticated is served under them). `/api/auth/me` is
deliberately NOT exempt: `/me` must run through the gate so Caddy copies the
identity header. Instead the SPA skips the `/me` bootstrap on `/shared/*` and
renders the route signed out, then reads the share token. `/api/info` is not
exempt either: `SurfaceProvider` is mounted only in the protected shell, so
the share route never calls it. `/api/sessions` and `/api/events` likewise
never run there; all three stay behind the gate.

Expired, revoked, unknown and deleted-chat links all answer
`404 share_unknown`: a guessed id learns nothing about links that existed.

## Storage and lifecycle

Links live in `$WORKSPACE_DIR/chats/.shares/shares.json` (mode 0600) as
`{ version: 1, shares: ShareRecord[] }`. Only the token hash is stored, so a
leaked store file cannot be replayed as a link. Writes go through a sibling
temporary file and an atomic rename, and every mutation is serialized, so
concurrent mints cannot lose a record.

- Default TTL is seven days (`SHARE_DEFAULT_TTL_MS`).
- Deleting a chat (single or delete-all) revokes its links through the
  deletion `forget` hook.
- The file holds at most 500 records (`SHARE_MAX_RECORDS`); expired and
  revoked rows are pruned first, then the oldest.
- A missing file is an empty store; an unreadable or malformed one raises
  `ShareStoreError` and the routes answer 500 without overwriting it (fail
  closed).

## UI

The transcript header shows a share control next to the session menu (outside
Companion-managed chats). Its panel mirrors the API: create, show and copy the
URL once, rotate, revoke. The public `/shared/:token` route sits outside the
protected shell, renders the transcript read-only through the Markdown
renderer and never asks for a login. All strings are in `share.*`
(`en`/`de`).

## Tests

`apps/server/test/share-links.test.ts` covers the store (hash-only
persistence, rotation, expiry by clock, revoke/revoke-session, cap, corrupt
file), the redaction of `sharedMessages`, and the routes (auth, ownership
across two accounts, one-time URL, public read, revoke, expiry, unknown
token). `apps/web/test/share-chat.test.tsx` covers the public page and the
share panel.
