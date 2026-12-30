# Attention state (backend slice, #356)

`GET /api/session-attention` lists attention state for the authenticated owner's
sessions; `GET /api/sessions/:id/attention` reads one and `PATCH` accepts exactly
`{action: "read" | "unread", generation, revision}` from the observed state.
The server returns current state on conflict (409); a stale acknowledgement
cannot clear a newer completion or overwrite a manual mark. No update occurs
when the same desired state is already current. `session.attention.changed`
notifications are sent to the owner's event hub; clients refetch after reconnect.

The BFF stores only revisions and the latest monotonic assistant message ID in
account-private metadata under `ACCOUNT_STORE_DIR/attention`. Existing history
starts read. Pin, archive, rename, and user messages never count as replies.
The new endpoints compare Hans' explicit owner username (not merely readable
sessions) against the authenticated host identity. Unknown or shared sessions
are refused. This slice observes successful, visible assistant completions on
existing BFF turn streams only. Hans v0.17.3 cannot reliably replay final
assistant completion watermarks after BFF downtime or for host-only background
runs; do not infer them from generic timestamps, transcript fragments or run
metadata. A durable host completion cursor/reconciliation is follow-up work.
No model prompt, transcript format or Rune UI changes are part of this slice.
