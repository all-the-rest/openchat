# 0015 – Tenant-bound mail connectors with bounded idle cost

Status: proposed (research issue #338; decision and measurement pending)

Date: 2026-12-29

This is a backend architecture proposal for the Rune branch. It does not
change any permissions, deploy a worker, or authorize Google accounts.
If accepted, it extends ADR-0012 (email MCP sidecar) and ADR-0013
(multi-user auth). It does not supersede their existing security gates until
the corresponding implementation and isolation tests are complete.

## Verified baseline and boundary

Reviewed OpenChat Rune commit
[`d844611`](https://github.com/all-the-rest/openchat/tree/d844611965dea8732a79cc21b40a82d986df624d),
Email MCP source at
[`51be257`](https://github.com/all-the-rest/email-mcp/tree/51be2578a49a7e7a526a07cbc18dabfe7a48dfe1),
and the proposed lifecycle correction #337. The upstream commit reference
is not an assumption that its package has been published or installed.

- **Generic IMAP/SMTP:** the BFF
  [EmailStore](../../apps/server/src/email-store.ts) encrypts each
  principal's mailbox configuration with principal-bound associated data.
  [Routes](../../apps/server/src/email-routes.ts) only publish the
  deployment owner's settings to one active
  [sidecar](../../apps/server/src/email-sidecar.ts). The upstream HTTP
  listener accepts a static bearer, and its process receives its account
  config and credential environment at startup. Other users' saved mailbox
  settings are not active. The Apps runner has an owner gate; Hans'
  predefined administrator wildcard can access the active owner's mail
  tools in chat. See [ADR-0012](0012-email-mcp-sidecar.md) and
  [operations](../implementation/65-email.md).
- **Native Gmail/Calendar:** the
  [Google service](../../apps/google-service/src/index.ts) initializes one
  encrypted [TokenStore](../../apps/google-service/src/auth/token-store.ts)
  and TokenSource. Gmail and Calendar have separate transport bearers but
  consume one installation grant. The
  [BFF OAuth routes](../../apps/server/src/google.ts) are admin-gated.
  One configured OAuth client is not a set of independently authorized users.
  See [Google setup](../implementation/09-google.md).
- **No new ordinary-user access finding:** the multi-user
  [seeder](../../deploy/hans/seed-hans-mcp.py) and management role gates
  intentionally constrain the old shared services. These are legacy
  **installation-shared / owner-operated** connectors, not private mail
  accounts with administrator-proof isolation. Do not remove role gates as
  a shortcut (#94, #97, #187).
- The internal helpers in
  [mcp-http](../../packages/mcp-http/src/principal.ts) verify the Hans
  per-call HMAC over bounded principal, session, server, tool and timestamp.
  The corresponding
  [BFF internal principal envelope](../../packages/contracts/src/internal-principal.ts)
  is route-scoped. The seeder enables that signature on artifact, memory
  and documents servers, not on the legacy mail/Google servers. A static
  bearer verifies a trusted transport, not which user owns a grant. A model
  argument, mailbox alias, MCP session ID or unsigned user header is not a
  credential.
- Upstream [mail service](https://github.com/all-the-rest/email-mcp/blob/51be2578a49a7e7a526a07cbc18dabfe7a48dfe1/src/mail.ts)
  has lazy command IMAP client, mailer and token caches keyed within one
  account configuration; dedicated watcher entries are refcounted per
  account/mailbox. [HTTP cleanup](https://github.com/all-the-rest/email-mcp/blob/51be2578a49a7e7a526a07cbc18dabfe7a48dfe1/src/http.ts)
  expires idle initialized sessions after 30 minutes by default and aborts
  their stream, while
  [events](https://github.com/all-the-rest/email-mcp/blob/51be2578a49a7e7a526a07cbc18dabfe7a48dfe1/src/events.ts)
  polls at 5 seconds by default even when IDLE is available. These are
  **not** per-principal resource caps or a mailbox cache eviction guarantee.
  At zero subscriptions the upstream watcher refcount must drop to zero.
- [Compose](../../compose.hans.yaml) caps the optional email and Google
  services individually at 256 MB memory, 0.5 CPU, 128 PIDs, non-root,
  read-only root filesystem, bounded tmpfs, no published ports, and
  dedicated egress networks. These are limits, not measured usage.
  A configured account does not necessarily mean a connected socket, but
  the current enabled email profile runs a supervisor and one child rather
  than zero child workers on an unused account.

#335 (native Google coherent grant generation), #336 (single supervisor
lifecycle; #337 proposes a fix), and #339 (atomic settings publication and
restart reconciliation) are independent correctness work. A private
connector must inherit the tested generation semantics; it must not use a
structurally valid but mixed config/secret snapshot.

## Options and recommendation

| Option | Idle scaling | Active scaling | Security and integration |
| --- | --- | --- | --- |
| Persistent sidecar for every configured user | O(configured) Node runtimes even when unused | one per owner, potentially unbounded | Individual config boundary but expensive; repeated health checks and supervision. Reject as default. |
| Bounded pool of on-demand **single-owner** runtimes | O(fixed broker/slot supervisors); zero mail children, provider sockets and timers for unused owners | at most K workers for distinct active owner/connection leases plus fair bounded queues | Compatible with static bearer/versioned snapshots. A worker is exclusive to one owner/connection's active revision, not a shared account table. Use isolated runtime slots, not a privileged Docker socket exposed to BFF. |
| Shared principal-aware mail service | O(fixed processes); lazy in-memory per-grant state | bounded per-grant pools, fewer process starts | Lowest process overhead in principle; greatest risk of cache, session or event cross-talk. Current upstream static bearer/config contract is insufficient. Requires coordinated contract and verified implementation upstream. |

**Recommendation:** use the bounded on-demand owner-worker model first for
generic IMAP/SMTP; keep the native Google service as a shared process only
after it has principal-keyed token grant storage, request-scoped authorization,
refresh fencing, bounded API concurrency/caches and tested isolation.
Google HTTPS calls are not long-lived IMAP connections: do not spawn a new
Node process for every Google user. Revisit a shared generic worker only
after the benchmarks demonstrate a worthwhile improvement over the bounded
worker proposal and the upstream API supports the contract below. Maintain
HTTP-only sidecars, never stdio MCP outside the Hans user's sandbox.

A small self-hosted default should provision a fixed number of sandboxed
worker slots (e.g. two), not dynamically grant BFF Docker control. Each slot
runs a low-cost supervisor and only starts the email runtime with **one**
least-privilege owner/connection lease on demand. A dedicated internal broker alone may route
to these slots. No ambient shared credential volume, environment, internal
BFF token, privileged socket or other tenant path is visible to the child.
Use unique ephemeral slot bearer and private config/secret transfer;
destroy the process, network sessions, tmpfs config and credential lease
before reassigning a slot. If process-only separation within one container
cannot enforce that boundary, use isolated container/UID/network slots or
keep private mode disabled. A slot never multiplexes different users or connections through one
unmodified upstream instance. In private mode the broker supplies an
owner-scoped connection catalogue and routes an explicit connection ID to
the slot, rather than expecting the worker's list_accounts to enumerate
other private leases. If there are multiple connections, require explicit
selection and validate it on every call; no implicit shared fallback. Fixed supervisors have nonzero
baseline overhead; measure separately from runtime children. Future
orchestration can change slot capacity only through operator configuration.

## Required identity and authorization contract

- Model separate explicit modes: `shared:<installation-id>` with operator-
  configured membership/role and audited shared access, versus
  `private:<principal-id>` with ownership enforced irrespective of role.
  No grant found means unavailable/needs-auth; never fall back to an
  installation/owner grant. The private grant owner is the authenticated
  OpenChat subject mapped to its Hans principal, not the email address,
  provider username, alias or a request parameter. Use opaque connection IDs.
- Every call first validates transport authentication and the signed
  principal (or an equivalent BFF-authenticated internal call for Apps
  runner). Verify server/tool audience, timestamp, current account enabled
  state, session ownership and currently effective tool policy. Do not
  read credentials for an unauthorized call. For a sessionless automation
  require a durable owner/automation authorization reference, not a
  default owner. The broker derives the owner server-side. Separate
  signature/transport/internal tokens by authority; a sidecar token must
  not grant access to unrelated BFF surfaces or forge another connector's
  assertions. Hans-side support must be coordinated; old unsigned
  clients remain explicitly legacy shared, not private.
- The current timestamp HMAC authenticates identity and tool, not a unique
  invocation or full argument body. For private mutation/stream setup,
  define a versioned per-call envelope with unique operation/session
  binding, request integrity and replay handling (server issuer, audience,
  generation, nonce/operation ID, expiry, method/tool and request digest)
  or equivalent authenticated broker boundary. Never derive replay
  protection from the timestamp alone; same-second legitimate calls exist.
  Bounded, expiring replay state; reuse of a completed mutation ID returns
  its known result only to the same owner, and an ambiguous provider write
  must not be blindly retried.
- Private access requires both authenticated owner/grant and existing
  role/tool/approval gates. Later grant private tool capability only after
  these checks are present and negative-tested. A trusted admin can manage
  service readiness without reading someone else's grant, mail, status or
  queued data. Host operator/root remains a trusted deployment boundary,
  not a promised protection against host compromise. An ordinary user
  with a valid transport bearer or another user's MCP session ID must not
  be able to borrow private access.
- Bind every internal lookup and encrypted record to
  `(mode, principal-or-shared-id, connector-kind, connection-id, generation)`.
  Associated data includes the tuple; copy/relabel ciphertext fails
  authentication. Include the same tuple in connections, token/cache keys,
  command queues, rate limits, watchers, notification cursor keys, jobs
  and cancellation registry. Scope access tokens to the exact provider
  account, client binding and granted capabilities. Display aliases may
  intentionally collide between two principals and across providers.
- In the future upstream shared-worker design, specify a typed v2
  authenticated-principal and credential-lease API, transport capability
  negotiation, per-call resource leases, revocation signal and generation
  check, and explicit session/stream ownership for initialize, GET/POST,
  DELETE, discovery and event delivery. Each command and subscription
  resolves the tenant within that contract; legacy static bearer+global
  config is not v2. Test the new version before pinning it; never inject
  all owners' credentials into the existing worker. A gateway for v1 must
  route only to a single-owner worker selected by the broker and never
  expose per-worker tokens to Hans or browser.
- Keep sends deny-by-default/recipient allow rules, existing direct-send
  off default for native Gmail, user approval for send/delete, bounded
  attachments/results, and fixed errors. Do not allow arbitrary host/protocol
  connections from an untrusted tenant: retain TLS/probe restrictions,
  enforce an explicit outbound destination policy (DNS resolution at
  connection time, reject loopback/link-local/metadata and private networks
  by default for private users; private endpoints are operator-approved
  exceptions), block redirects carrying credentials across origins and
  protect against DNS rebinding. Native Google token and API endpoints
  remain fixed HTTPS. Mail contents remain untrusted data.

## Lifecycle, resource limits and failure handling

Proposed **initial** test budgets, subject to benchmark/review, not current
measurements. Start with two generic active slots, each bounded like the
current 256 MB/0.5 CPU/128 PID service, and a separately limited broker
(e.g. 128 MB). The Google process stays within its current 256 MB/0.5 CPU
budget at first. Bound both global and per-owner work; tune from measurements,
not the number of registered users.

1. `configured/inactive`: encrypted record only, no runtime, network
   sockets, recurring probes, token refresh or per-account timer. No
   eager process startup on configuration save or service restart.
2. `activating/active`: check the canonical current revision, allocate an
   exclusive slot lazily with a lease; coalesce simultaneous starts for
   the same owner/connection/revision. One active command per connection when mailbox
   selection is stateful, up to two concurrent calls per owner, global
   active slots K; bounded fair per-owner queue (four waiting, at most
   sixteen globally initially) with 10 s wait budget and typed
   busy/retry-after if exhausted. No unbounded spawn or pending promises.
   Set explicit provider request and shutdown deadlines; cap socket,
   attachment, response and queue sizes.
3. `idle`: after last call/stream/explicit subscription, keep a generic
   warm worker for at most 60 s initially; evict earlier under pressure.
   Close command IMAP/SMTP connections, clear credential caches and
   terminate child after zero refs (terminate gracefully then hard bound).
   For native Google expire in-memory access-token entries on expiry,
   cap entries to active grants (e.g. 64 LRU, 60 s inactive eviction), and
   refresh only if demanded; the encrypted store remains canonical.
   Never assume HTTP session TTL clears mail resources. Avoid repeating
   provider calls via background health checks.
4. `subscribed`: only explicit user-authorized active watch/automation
   leases retain IDLE/SSE/polling while no foreground chat exists. Key and
   refcount watchers by tenant+connection+generation+mailbox; multiple
   authorized subscribers to the same mailbox share a watcher (not across
   owners). Default max one persistent watch per owner, globally at most
   one generic slot reserved for watchers with K=2; a second foreground
   slot remains available. Coalesce safety polls; jitter/backoff and stop
   after last ref. No silent push subscriptions or polling for all
   configured users. Provider restrictions and watcher backoff apply.
5. `disconnect/reconnect/revoke/disable`: persist an inactive/tombstone
   generation before new work can acquire the lease. Cancel queued and
   active work for only that owner+connection, close same-generation
   sockets/streams and workers, purge their credential cache and cursor
   refs, release resources, discard late refresh/results/events against
   generation CAS. On disconnect an old worker must not be reused, even
   if asynchronous cancellation is slow. Wait until child is actually
   closed; bound with escalation, do not resurrect previous revision.
   Other owners unaffected. Reconnect creates a new generation (verified
   account/client binding before preserving refresh tokens). Revocation
   denies future use immediately locally; an already accepted remote
   send may have occurred, so show unknown outcome and never replay it.
   A failed upstream revoke stays visible as pending/error, never claims
   provider revocation succeeded. Generic password/app-password disconnect
   is local credential deletion; provider-side secret rotation may be
   required separately.
6. Restart loads only canonical states/tombstones, reapplies a complete
   accepted revision idempotently (#339), revalidates explicit durable
   subscription leases, not ephemeral chat/runtime sessions. Do not
   restart deleted or unauthorized workers. Versioned coherent
   publication and cancellation ACKs distinguish pending from applied.

Use aggregate numeric metrics only: configured grants, active slots,
lease lifetime, warm/cold start histograms, queue/retry/failure classes,
per-connection counts aggregated across tenants, refcounts, sockets,
poll counts, reauth state counts, generation mismatch rejects, first-call
latency, FD and process high-water marks. Avoid raw account, mailbox,
address, tokens, subjects, prompts, payloads, and unbounded per-user label
cardinality in logs and metrics; security audit uses bounded opaque
subject/connection IDs and fixed action/outcome in a protected store.

## Native Google setup and provider constraints

Keep Google OAuth client registration separate from user grants. The
self-host operator follows [setup](../implementation/09-google.md):
create Cloud project, enable Gmail and Calendar APIs, configure consent
and audiences/scopes, register a Web client and exact HTTPS
`/api/auth/google/callback` for the allowed origin, store the client
credentials server-side. Existing Desktop CLI fallback uses a separate
Desktop client/loopback flow and can refresh only with the originating
client. Neither setup authorizes all local users. A private owner connects
their own provider account; server validates provider identity, intended
owner, client ID, redirect URI and scopes, with random single-use state
bound to the local logged-in principal/browser transaction, PKCE S256,
expiry, exact callback origin and code exchange server-side. Use a
provider-verified stable subject for identity binding where available
(e.g. OIDC with verified issuer/audience/nonce when agreed); do not use
an email string alone as proof. Any new identity scope needs consent
review. Offline consent requests refresh capability; missing refresh
token of an unproven different grant requires fresh consent (#335).

Propose an installation-managed OAuth client by default and later optional
explicit bring-your-own app registration per owner, encrypted and bound
to its grants. Neither a shared client secret nor BYO registration grants
another user's account access. A separate Google client per local user
is not inherently necessary. Do not conflate multiple local records for
one Google account/client with independent provider grants: the [Google revocation guidance](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke)
notes that revocation can remove grants across OAuth clients of the same
project, and may take time to propagate. Distinct client IDs in the same
project are not independent revocation domains. Reject
duplicate private bindings for the same verified provider subject and
client/project unless operator and grant holders explicitly accept shared
provider coupling, or use distinct approved Cloud projects and app registrations. Local
revoke always remains precise; if provider revocation can affect another
binding, explain/coordinate it rather than silently revoke or claim
independence. Scope and client changes require new proof/consent.

Official Google guidance verified on 2026-12-29:

- [Web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server):
  server-side authorization-code exchange and offline access, exact
  registered redirect, state-based CSRF defense; access token expiry and
  refresh with the client that minted the token. Local per-user binding,
  CAS and PKCE remain part of the OpenChat contract.
- [Token expiration](https://developers.google.com/identity/protocols/oauth2#expiration):
  External Testing mode usually issues seven-day refresh tokens for
  Gmail/calendar grants (basic identity-only scopes are the exception).
  Tokens can also expire after revocation, prolonged non-use, credential
  changes, provider/admin policies or token limits. The published app
  is not automatically authorized or exempt from verification. Do not
  keep re-consenting or force refresh every week as an operational fix.
- [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes):
  current `gmail.modify` is a restricted scope; it excludes immediate
  permanent deletion. Continue least-privilege `gmail.modify`,
  `calendar.events`, `calendar.calendarlist.readonly` for the existing
  features, or narrower explicitly selected subsets if support is added.
  Multi-user/public access to restricted-scope data requires appropriate
  OAuth verification; server-side storage/transmission can trigger a
  security assessment under Google's requirements. Check applicable
  audience, exemptions, Workspace policy and Google verification/security
  obligations before enabling private access for other users. Do not
  generalize the existing single-owner unverified testing/personal-use
  guidance to others. BYO app is not a workaround for provider policy.

The generic IMAP/SMTP connector (Zoho, Fastmail, other mail systems, optional
Gmail IMAP) is a different integration with provider-specific credentials
and policies. Do not silently use a native Google grant in IMAP/SMTP or
request broader Google scopes without a separate explicit authorization.

## Reproducible synthetic benchmark and evidence gates

Run the following on an isolated Linux test host (not the deployed VPS),
pin source SHA, upstream released package/image digest, Node, Compose,
CPU/memory/cgroup limits, fixture version and configuration. No real
mailbox, auth token, network to a provider, outbound email, or host Docker
socket inside workers. Use private test-network fake IMAP/SMTP with
deterministic TLS fixtures and controllable IDLE/NOOP/EXPUNGE, delayed
responses, connection closure, token expiry and both accepted/ambiguous
writes; mock Google OAuth/API with fake grant values and controlled delays.
Use fixed generated owner/connection IDs, same aliases/labels for A/B,
and 1 connection per configured owner initially (separate 5-account
per-owner sensitivity run). Seed encrypted test records only.

Compare: (i) current single installation shared deployment as measured
baseline (not private workload equivalence), (ii) eager per-owner
instance control, (iii) proposed bounded K=2 slot design and principal-
aware Google service, (iv) candidate upstream shared-worker v2, if built.
Do not count mocked process startup as a measurement of a different
runtime. For every implemented design repeat the full matrix with three
fresh runs, randomized row order. Collect raw aggregate samples as CI
artifacts and medians/p95/max with sample count; record skipped/failed rows
and why.

| Configured owners | Active owners | Test phases per row |
| ---: | --- | --- |
| 0 | 0 | cold boot, steady idle |
| 1 | 0, 1 | steady idle, first call, warm call, idle eviction |
| 10 | 0, 1, 10 | one active, burst, bounded queue, drain |
| 100 | 0, 1, 10, 100 | idle growth, burst/saturation, fairness, drain |
 
For each row, use 60 s startup settle, 120 s steady idle baseline sampled
every 5 s; active workload 50 deterministic read calls per active owner
with two per-owner concurrent clients and a separate explicit single
watcher scenario. Record cold and warm latency separately. Under
saturation, count admitted/completed, retry-after and rejected work
rather than expecting all 100 active owners to run concurrently. Repeat
a 10-minute soak with synthetic periodic wakes/reconnects and record
baseline after idle TTL+30 s. Measure subscriptions with 0/1/10/100
requested watches; admission limits must remain effective. Explicit
durable watch leases are the only expected idle exception; record active
leases, not just UI sessions. Include a distinct run revoking one of
two consumers mid-flight and a process restart during publication.

Measurement collection:

- Count supervisor, broker and actual runtime processes/threads
  from isolated process/cgroup inventory; capture aggregate peak and
  idle `memory.current`, `memory.peak`, CPU usage from cgroup v2.
  Report RSS and PSS (`/proc/<pid>/smaps_rollup`) separately to avoid
  double-counting shared pages; note unavailable counters. Count FDs
  (`/proc/<pid>/fd`) and provider TCP connections via mock-server accept/
  close counters and socket inventory, without dumping secrets.
- Fake providers emit numeric counts of connections, auth, refresh,
  poll, IMAP IDLE start/end, mail operations and late completion/retry.
  Record active runtime slot/time-series high-water and number of
  worker restarts; record p50/p95 cold first-call and warm latency,
  success/timeout/overload rate. Separate queue wait from connect and
  mock provider latency; test bounded cancellation and revocation lag.
- No-secret validation: scan test logs, response headers, metric labels,
  process argv, readable mounts and artifacts for known sentinel values
  and cross-tenant IDs; fail on cross-tenant content or token material
  visible outside its intended isolated lease. This is a fixture test,
  not a live-account audit.

Proposed acceptance: no idle worker children, provider socket, refresh or
poll activity in 0-active/no-watch rows irrespective of configured count;
fixed supervisor/broker process count. After idle TTL plus 30 s, counts
return to baseline and no monotonic FD/heap growth over repeated cycles.
Incremental idle resident memory for 100 merely configured owners should
be under 10 MiB over the measured 0-owner baseline (encrypted record disk
growth reported separately). Active mail children never exceed K=2;
per-owner/global queue limits hold, overload produces fixed retryable
error; broker and workers remain within configured cgroups without OOM.
Cold p95 target <=5 s with the fixed low-latency synthetic provider and
no queue wait; warm p95 target <=500 ms with same fixture. These are
starting goals for comparison, not production SLOs or measured results;
report failure and tune/review before raising capacity. Latency never
overrides isolation. Compare resource cost vs current shared baseline
and eager control, choose only after measurement.

### Functional and security gate (required before enabling private mode)

- Two authenticated owners, same alias/mailbox/provider account label,
  distinct fake accounts: A/B each can read their own unique sentinel
  results. B cannot run A connection even by opaque ID, swap ciphertext,
  borrow A MCP session, forge/omit/replay principal envelope, subscribe
  to A cursor, race account selection or see A logs/status/error detail.
  Reject stale session, wrong server/tool, tampered args and replayed
  mutation operation ID. Admin with no grant sees service readiness
  only; no private access via wildcard. Verify BFF direct runner and
  Hans direct/Code Mode/automation paths, not just UI visibility.
- 100 configured with no activity produces no account worker/connection.
  Explicit watcher leases share only same owner tuple; last ref, stream
  close, session DELETE, TTL, user disable and generation change clean
  up sockets/refs; other owner's watcher stays live. No implicit watcher
  startup; queued work fair and bounded.
- Different user/client reauth, missing refresh token, late refresh
  after revoke/reconnect, provider invalid-grant, revoked pending job,
  duplicate provider identity and failed upstream revoke are synthetic
  tests. Assert no old generation state/events/credentials are applied.
  An ambiguous remote mutation is not automatically replayed.
- Concurrent settings edits, injected partial publish, crash/restart,
  repeated revision, worker crash/timeout and config removal leave
  previous coherent revision or safe disabled state until correct
  generation accepted; no stale restart, double child or orphan.
- CI tests need actual routed MCP server, worker and fake providers plus
  direct negative authorization tests; unit mocks alone cannot certify
  container mount/network boundaries. Verify no published ports, no
  privileged host socket, no cross-worker secret mounts, resource limits,
  current seeder gates and no-stdio invariant.

## Migration and delivery plan

1. Keep existing installations operating explicitly as `legacy-shared`
   (scope and admin access visible), not private. Preserve legacy owner
   data and client; back up encrypted store; add revision/generation and
   reconciliation as reviewed in #335/#336/#339. No automatic migration
   to another owner or relabel of a shared grant.
2. Land a separate backend contract and fail-closed principal broker
   design issue. Coordinate Hans principal and upstream Email MCP
   versioned interface. Negative tests and role gates must precede any
   additional enablement. Proposed implementation issues after decision:
   (a) principal+grant registry/migration, (b) bounded broker/slot lease
   and revocation, (c) native Google per-grant OAuth, cache/refresh,
   (d) explicit watcher/automation lifetime and metrics, (e) synthetic
   benchmark harness and gate. No legacy frontend work.
3. Only enable private mode for an opted-in owner after the relevant
   provider authorization and test gates. Keep explicitly shared mode
   separate and no fallback even on a failed migration. Require renewed
   consent when scope or client identity cannot be proved. Rollback
   disables private routing; never reassign private credentials to the
   shared runtime. Remove legacy files safely only after approved,
   verified migration; preserve backups encrypted.
4. Upstream shared-worker v2 and BYO OAuth client registration remain
   separate implementation decisions after measured cost and provider
   policy review. No deferred spike feature is deployed by this ADR.

**Evidence status:** source-level comparison and official provider
documentation verified. The benchmark matrix and acceptance criteria are
specified, not executed. The two candidate runtime designs do not exist on
this branch; neither numerical memory/latency savings nor multi-user
production readiness are proven. Keep #338 open until the design is
accepted, the synthetic measurement harness produces the baseline and
implemented-candidate reports, and any implementation is handled in its
own tracked issues. No live mail, tokens, sidecars, or deployments tested
for this design.
