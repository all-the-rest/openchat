# Transcript page transport (#333)

The bounded backend API is additive. Existing clients of
`GET /api/sessions/:id/messages` receive the original array unchanged.

`GET /api/sessions/:id/messages/page?limit=50&before=…` returns:

    { "messages": [/* oldest first within the page */], "nextBefore": "123" }

The initial request omits `before` and selects newest complete turns. A
subsequent request uses the returned opaque exclusive cursor, prepending the
older result in chronological order. A null cursor means history exhausted.
The limit counts complete user turns (including a possible initial non-user
prefix), defaults to 50 and may be 1–100 inclusive. An active last turn may
still receive live events; the client must reconcile by stable message/part
IDs, not array positions. A page may contain no displayable messages if all
its raw rows were internal; keep following a non-null cursor. Cursors are
session-scoped and not transferable across sessions or backends.

The BFF enforces the exact serialized 3 MiB UTF-8 envelope, beneath Rune's
existing 4 MiB bridge cap. Hans advertises support through
`GET /api/health` (`transcriptPagination:true`), then serves
`GET /api/sessions/:id/messages?limit=…&before=…`. It must independently
paginate stored raw rows before returning data, keep each turn together so
tool results still join their initiating assistant message, and observe its
own tighter response budget. No fallback to the old full-session read:
the old host returns a limited oldest projection and has a larger upstream
body cap, so BFF-only slicing would be incorrect.

The authenticated BFF routes use the existing principal forwarding, no
client-supplied user identity, and do not claim session ownership from an
arbitrary request path. Missing/inaccessible session: 404. Bad cursor or
parameters: 400. Host lacks support: 501. One oversize indivisible turn or
oversized normalized envelope: 413; the client may retry with a smaller
limit where the overflow is from multiple turns. No silent truncation,
limit increase, or hidden full-transcript fallback.

This backend slice does **not** close #333. Required client follow-up after
the Rune migration and compatible Hans deployment: lazy initial latest page,
older-page loading, live-event merge/deduplication, navigation to historical
message links, reconnect/refresh, explicit bounded error treatment for an
indivisible oversize turn, and fake-host E2E proof that a conversation over
4 MiB opens with usable composer. Oversize individual turns are not split
by this transport; a separate per-turn streaming/fragmented viewer would
be required to display one beyond the cap.
