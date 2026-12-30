# Native runtime capability backend (Refs #325)

This is the backend-only first tranche for Hans native capability contract v1
introduced in Hans v0.18.0. It is not the completed preset picker. Rune/main
deployment pins remain unchanged until integration of the Rune migration and
the separately reviewed release update. Older hosts are detected at runtime,
and writes must not silently fall back to a legacy session or the global Apps
or administrative MCP policy endpoints.

## BFF contract

All requests use the authenticated caller. Account/header authentication
requires forwarded Hans identity; installations using a single Basic credential
may continue to use their one service principal. No identity in the request
body, catalogue caching across users, privileged union identity or browser
workspace path is accepted.

- `GET /api/capabilities`: v1 owner-authorized metadata, explicitly
  `scope: "owner"` (a union over the owner's allowed agent roles), encryption
  and supported-model flags. No schemas, skill bodies or private configuration.
  This is **not** an agent-specific offer; pre-create agent-filtered discovery
  requires a Hans extension. The selected session's endpoint is authoritative.
- `POST /api/sessions`: optional `capabilities` object
  `{"version":1,"activate":["skill:release"],"suppress":[]}`. It is validated
  locally, then against the actual owner registry/native selected model before
  one atomic Hans create with the server-owned workspace root `"."`. The
  response includes `capabilities: {version:1, revision:1}` only when the
  host confirms it. Omitting the object preserves existing legacy behavior.
- `GET /api/sessions/:id/capabilities`: owner-only current version, mode,
  availability, revision, visible catalogue and intent (active, advertised,
  inherit/activate/suppress). These are not claims of actual MCP connectivity,
  reviewed schemas or execution authority. No hidden or revoked stored IDs,
  raw selection, or host filesystem paths.
- `PATCH /api/sessions/:id/capabilities`: body
  `{"version":1,"expectedRevision":1,"activate":[],"suppress":["skill:release"]}`.
  Uses one Hans session PATCH; returns the host's confirmed version/revision,
  not a possibly raced follow-up snapshot. `expectedRevision:null` explicitly
  initializes a legacy session with root `"."`; no implicit native-to-legacy
  opt-out. Re-fetch on 409. Invalid/unknown/denied entries are never partially
  applied; actual policy is enforced on Hans, not by stored client intent.
- Host `session.updated` capability revision and `capability.registry.changed`
  notifications are forwarded under the same identity guard as the HTTP routes,
  without selected IDs/bodies. Sessions should
  refresh authoritative views following these, completion of a turn and
  reconnect/resync; Hans v0.18.0 model-tool selection updates can occur without
  the session HTTP event. A signal is not permission or a new selection.

## Remaining work

Named persistent presets, personal and project/group defaults, preview/reapply
and a real durable organizational grouping still belong to #325. Sidebar
SessionGroup is a parent/subagent model, not an organizational identity.
A dedicated owner-scoped versioned preset store must include account deletion,
principal migration, host identity and concurrent-write handling. Do not bind
to a raw client filesystem path or silently introduce unscoped persistence.
The native host already persists session selection atomically on create/PATCH,
so no second BFF selection store is needed. Rune UI, localization and browser
E2E remain separate downstream work; no fake catalogue is used in production.

The deterministic FakeBackend exercises the API flow and owner-bound intent;
it is an in-memory test fixture, not a simulator of persistent security,
provider offer sizes or policy-revocation dispatch. The real Hans contract
continues to enforce these properties (see Hans
[Native runtime capabilities](https://github.com/all-the-rest/hans/blob/v0.18.0/docs/runtime-capabilities.md)).
