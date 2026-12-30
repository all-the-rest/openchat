# Rune UI: bounded transcript and read state

Post-Rune UI tranche for #333 and #356. Requires the BFF bounded
page and attention endpoints plus a compatible released Hans supporting
cursor pagination. No browser fallback to the legacy full-transcript read.

## Chat history

The initial UI uses 20 complete turns via /api/sessions/:id/messages/page.
A 413 reduces the request size to 10/5/2/1; an indivisible oversized turn
or unsupported host is an explicit error. An opaque cursor loads older
pages only on request, preserving the previous first rendered message as
the scroll anchor and deduplicating by stable message ID. A successful empty
page still follows the cursor. An unchanged or looping cursor is rejected.
Existing in-flight SSE and local optimistic rows are not replaced by an
older page. Session generation and stream epoch fence asynchronous results;
reconnect refresh and older reads serialize. Latest-page resync preserves
the contiguous previously loaded prefix only when the new page overlaps;
an entirely disjoint response starts a new bounded window rather than
pretending there is no gap. Inaccessible sessions clear history on the
authorized route's refusal.

Direct historical links automatically request at most eight additional
bounded pages; if the target lies farther back, the reader can continue
with the same Load earlier messages control. The existing focus-once
behavior is retained. Document metadata and inbox use their existing BFF
paths, independently of message pages.

## Attention

Read state is retrieved from the authoritative owner-only BFF endpoint.
The sidebar exposes an unread indicator, unread-only filter, and explicit
Mark as read / Mark as unread actions only for observed owner entries.
CAS carries the observed generation and revision, never guesses an unread
state from timestamps. Success or conflict refreshes from the host; no
stale response or optimistic toggle is inserted. Navigation, current chat
SSE attention events and stream reconnect request a fresh list. Existing
single EventSource ownership is unchanged.

This is the explicit/manual read acknowledgement tranche. Opening a chat
alone must not clear a newer unseen completion. Safe automatic
acknowledgement would need a visited/rendered completion watermark and
revision handshake; global unattended completion reconciliation and live
home-route events remain separate work. The BFF observed-completion rule
does not claim host background/downtime coverage. No local storage, shared
session privilege expansion, new provider interaction, or cross-owner
inference is introduced.

## Verification

Native unit coverage exercises wrong-owner/malformed page, 413/501,
empty nonterminal cursor, deduplication, cursor cycles, older-page errors,
overlap/disjoint resync, session switch, and stale attention reads.
Playwright runs the actual fake BFF with a >4 MiB seeded raw transcript;
asserts bounded latest page, explicit older cursor, and composer usability,
plus unread persistence, filter and manual acknowledgement. Both use the
native Rune app entry point; retain all existing browser/visual/security
gates.
