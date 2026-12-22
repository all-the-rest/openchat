# 10 — Browser Proxy and Trust Boundary

The owner browser lives in Hans (one sandboxed Chromium per user). OpenChat
never hosts a browser: the BFF proxies the documented `protocol: 1` client
contract and the web app renders JPEG frames and sends whitelisted input. Hans'
`docs/browser-client-protocol.md` is the wire contract; this note records only
where OpenChat's trust boundaries sit.

## Chain

```
web pane (no Hans credentials)
  → OpenChat cookie/basic session
  → BFF browser routes (apps/server/src/browser-routes.ts)
  → BrowserPort (Hans: HansBrowserSurface over HansClient)
  → Hans owner-only browser API → sandboxed Chromium
```

The BFF authenticates the same principal as every `/api` route and runs the
Hans call inside that principal's context (`runWithHansUser`), so the forwarded
identity is the authenticated one, never a client header. A host without a
browser port answers a fixed 404; the pane is an honest absence there.

## What crosses the boundary

- **Ownership.** Every route proves the caller owns the chat before touching
  the port (`canAccessSession`), and a foreign chat answers the same fixed 404
  as an unknown one. Hans repeats the owner check and answers 404 for foreign,
  invisible or expired ids.
- **Bodies.** Only the documented fields pass the zod schemas
  (`@openchat/contracts`), and both attach/action/control/sign-in/ticket bodies
  are capped at 4 KiB. Unknown keys, forbidden action argument names and
  oversized bodies are refused before the host is called.
- **Errors.** The BFF maps `BackendError` codes onto fixed strings
  (invalid→400, not_found→404, conflict→409, unavailable→502). An upstream
  message, page content, URL or credential is never echoed.
- **Frames.** `GET .../browser/frames/:frameID` returns `image/jpeg` with
  `cache-control: no-store`, only when the host really answered JPEG. Hans
  scrubs form values before capture, caps dimensions and bytes, and retains
  frames briefly; OpenChat adds no cache.
- **Events.** The SSE stream carries ids and metadata only
  (`browser.frame`, `browser.control`, `attachment.*`): frame bytes, page
  content, URLs and credentials are not part of the forwarded shape.
- **Sign-in.** The private form posts once to the BFF and clears its fields
  before the request; the values are never chat messages, events, logs or
  stored state. Hans keeps them in memory for the fixed username/password/
  Enter sequence.

## Live stream

`GET /api/sessions/:id/browser/stream` is a WebSocket, so it bypasses Hono:
`apps/server/src/browser-upgrade.ts` authenticates the OpenChat cookie/basic
identity, rejects cross-origin upgrades and query tickets, resolves the Hans
target in the principal's context and pipes the handshake to a raw upstream
connection. Only `Upgrade`, `Connection`, `Sec-WebSocket-Key`,
`Sec-WebSocket-Version` and the negotiated extensions/protocol are forwarded;
client cookies and authorization never reach Hans. The single-use ticket stays
in the first WebSocket text message (the BFF does not parse frames), and the
BFF relays only the 101 negotiation headers back to the client.

## Web pane

`apps/web/src/browser/` holds the API client, the state hook and the pane. It
attaches as viewer or controller, shows frames from the BFF frame route, maps
pointer positions from the rendered frame to page coordinates, sends
fill/Enter/scroll and toggles the control lease. It holds no Hans credential,
URL or ticket; a viewer gets no input controls, and 409/404 answers render as
fixed states instead of upstream text.

## Manual smoke against a real Hans

Automated tests never run a real Chromium. Before shipping a browser-surface
change, smoke it once on a host with an operator-supplied binary (`hans doctor`
reports it):

1. Open a chat, open the pane and attach as viewer: one live frame appears and
   there are no input controls.
2. Attach as controller, take the lease ("You hold control") and use
   click/fill/Enter/scroll on a harmless page; release the lease.
3. Focus a field on the page, submit the private sign-in form: both fields
   clear immediately and the value appears in no chat message, event or log.
4. Detach and close; the Hans attachment list is empty again.
5. Check the BFF log: no ticket, password, page URL or frame bytes.
6. Live stream (optional): mint a ticket, connect
   `ws://<bff>/api/sessions/<id>/browser/stream` with the OpenChat cookie and,
   after the 101, send `{"ticket":"bst_…"}` as the first message; a reused
   ticket closes with 4001.

## Operator notes

- The browser binary is operator-supplied and updated on the host,
  independently of an OpenChat deploy; see the Hans browser provisioning notes
  and the update story in `docs/implementation/38-hans-deployment.md`.
- Sign-in values and the browser profile are credential-equivalent. The BFF
  never logs them, and the profile belongs to Hans' sandbox, not OpenChat.
