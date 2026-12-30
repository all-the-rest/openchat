# Email MCP sidecar (issue #161)

The agent can read and send mail from the user's own IMAP/SMTP mailboxes. The
mail protocol work runs in the upstream `@all-the.rest/email-mcp` sidecar; the
BFF owns the mailbox configuration, the credentials at rest and the sender
policy.

## Surfaces

| Surface | Where |
| --- | --- |
| Settings UI | `/apps` → **Email** card: mailbox list, add/edit, test connection, sender policy |
| BFF API | `GET /api/email`, `POST /api/email/accounts`, `PATCH/DELETE /api/email/accounts/:id`, `POST /api/email/accounts/:id/test`, `PUT /api/email/policy` |
| Contracts | `packages/contracts/src/email.ts` (schemas, defaults, summary types) |
| Sidecar | `email-mcp` service in `compose.hans.yaml` (profile `email`) |

## Data flow

```
browser ──write-only credential──▶ BFF EmailStore (AES-256-GCM, 0600)
                                        │ render
                                        ▼
        email-mcp-data volume (ro): mcp/revision.json (config + corresponding secret values, 0600)
        email-mcp-status volume: non-secret readiness acknowledgement
                                        │ supervisor injects env
                                        ▼
                     email-mcp (HTTP /mcp, bearer EMAIL_MCP_TOKEN)
                                        │
                                        ▼
                                  IMAP / SMTP servers
```

- The store is one encrypted file per principal under
  `EMAIL_DATA_DIR/owners/<sha256(principal)>/mailboxes.json`. The id is never a
  path segment, plaintext exists only in memory, writes are atomic renames.
- Each atomic `revision.json` contains the exact canonical revision, upstream config referencing env-var names, and matching secret values (0600). The supervisor stages only the config into private tmpfs and supplies the selected credentials in its child's env. Never read or log the envelope contents for troubleshooting.
- `EMAIL_SECRET_KEY` (32 bytes, base64) encrypts the store and stays in the
  BFF. The sidecar never receives it, the token store or the browser session.

## Security rules

- **Secrets are write-only.** Create/update schemas accept them; every response
  is an `EmailAccountSummary` with `hasSecret`. They are never logged, never in
  browser storage, never in `config.json`, and an omitted secret keeps the
  stored one. Switching the auth kind requires a fresh credential.
- **Deny by default.** `security.send.allow` ships empty: the agent cannot send
  anywhere until the owner adds a rule. `applyToDrafts` defaults to `false`
  (drafts stay possible), `allowSelf` never replaces `allow`.
- **Sending asks first.** `send_message` is an `ask` tool in the OpenChat tool
  policy; no policy or seed grants it auto-approval.
- **Deleting is doubly gated.** `delete_message` exists only when the account's
  `allowDelete` is on *and* the mail server supports IMAP UIDPLUS, and the tool
  still asks. Off is the default.
- **Mail content is untrusted input.** Message bodies, subjects, sender names
  and attachments can carry instructions; the agent treats them as data, and
  tool approvals are decided by the user, not by the content.
- **Per-user isolation, one shared sidecar.** Each principal reads and writes
  only its own store. One sidecar instance exists per deployment, so only the
  owner's store is rendered into it (`active` in `GET /api/email`); another
  user's settings are saved but inactive, and the card says so. Hans' built-in
  `admin` role holds the wildcard permission and the sidecar's bearer carries
  no user principal, so **every super-admin can invoke the email tools in chat
  against the owner's mailboxes**. The Apps tool-runner route
  (`POST /api/apps/:name/tools/:tool/run`) is owner-gated for
  `openchat-email`; chat is not. Closing that needs per-user sidecars or an
  upstream that verifies a per-call principal.
- **Bounded probe.** "Test connection" opens one authenticated IMAP login and
  one SMTP auth with the stored credential and returns a fixed code
  (`ok`, `imap_auth`, `smtp_tls`, `timeout`, …) – never a server banner or an
  OAuth body.
- **Plaintext credentials only where they cannot be the internet.** Without
  implicit TLS the probe skips the auth step unless the host is loopback or a
  private address.

## Deployment

Enable the sidecar with `--profile hans --profile email`. Keys (all in `.env`,
documented empty in `.env.example` and `deploy/env.example`):

| Key | Purpose |
| --- | --- |
| `EMAIL_SECRET_KEY` | 32 random bytes, base64; encrypts the BFF store. Empty = surface off. |
| `EMAIL_MCP_TOKEN` | Bearer Hans presents on `/mcp`; the seed writes it into `hans.json`. |
| `EMAIL_MCP_PORT` | Sidecar listener, default 8807 (compose + seed read it). |
| `EMAIL_MCP_VERSION` | Reviewed upstream pin, default `0.4.1`. |
| `EMAIL_DATA_DIR` / `EMAIL_MCP_DIR` | Optional store locations; the overlay uses `/data/email` and `/data/email/mcp`. |

The `email-mcp` sidecar joins `sidecars` (Hans calls it) and `email-egress`
(IMAP/SMTP). It publishes no port and is hardened like every sidecar. The
BFF mounts `email-data` (the encrypted store) and writes the rendered config
to `email-mcp-data`, which the sidecar mounts read-only at `/data/mcp`; neither
volume is ever in Hans. The seeder registers `openchat-email` as a `url`
transport with `EMAIL_MCP_TOKEN`; it is never a stdio command.

The BFF and the sidecar both run as the image's unprivileged `node` user
(uid 1000); the BFF image pre-creates `/data/email/mcp` with that owner, so
fresh volumes inherit it. A stack upgraded from the first #161 layout has a
root-owned `email-data` volume: chown it once before starting, e.g.
`docker run --rm -v <project>_email-data:/data -v <project>_email-mcp-data:/mcp alpine chown -R 1000:1000 /data /mcp`.

The BFF refuses to boot when a store directory is configured without
`EMAIL_SECRET_KEY`, or when the key is not exactly 32 base64-encoded bytes. An
empty key simply registers no route.

## Operator runbook

1. Generate the values: `openssl rand -base64 32` (`EMAIL_SECRET_KEY`) and
   `openssl rand -hex 32` (`EMAIL_MCP_TOKEN`); add them to `.env`.
2. Re-seed `hans.json` (`seed-hans-mcp.py --config … --check`, then without
   `--check` on drift) so `openchat-email` exists with the bearer.
3. `docker compose --profile hans --profile email up -d`. The remote deploy
   script currently runs the `hans` profile only, so start the email profile
   explicitly (or add it to the host's compose invocation) after deploying.
4. Open `/apps` → Email, add a mailbox (app password or OAuth2), run **Test
   connection**, then add at least one allowed recipient.
5. Rotate by replacing both values in `.env`, recreating the stack and
   re-seeding; a changed `EMAIL_SECRET_KEY` makes the existing store
   unreadable (the BFF answers one fixed error, it never resets the file).

## Upstream pin

`@all-the.rest/email-mcp@0.4.1` (published patch release for nested MIME
classification, IMAP reconnect and SMTP OAuth refresh; #175 records the
0.4.0 API changes). The HTTP transport contract is
`EMAIL_MCP_TRANSPORT=http`, `EMAIL_MCP_HTTP_HOST/PORT/PATH` (default `/mcp`),
mandatory `EMAIL_MCP_HTTP_TOKEN`, `GET /healthz`, and `EMAIL_MCP_CONFIG`
pointing at the config file. The config file holds `passwordEnv` /
`accessTokenEnv` / `refreshTokenEnv` / `clientSecretEnv` names only; `tokenUrl`
must be `https`. Bump the pin deliberately and re-read the upstream README
before doing so.

## Known limitations

- One sidecar instance per deployment: per-user mailboxes are stored per user,
  but only the owner's configuration is active until per-user sidecar
  orchestration exists. The card states this instead of pretending otherwise.
- OAuth2 needs an access token or a refresh token with an https token URL;
  there is no Google-style browser consent flow for mail yet.
- STARTTLS is not probed: a non-TLS endpoint is accepted only on a private
  host, so public providers must use implicit TLS (993/465).

### Publication and runtime readiness (#339)

The BFF serializes canonical owner mutations and runtime publication on one writer queue. A failed runtime write leaves the latest canonical record encrypted and durable and returns `email_publication_pending`; a subsequent owner read or BFF boot reconciles the latest record. The atomic revision file is the only commit point; publishing the same bytes is a no-op. The sidecar never falls back to `config.json` / `secrets.json` from older versions. A missing/invalid revision waits for BFF reconciliation; a healthy child remains on its previous coherent accepted revision until a valid one is published. This is a shared installation owner connector, not private mail access for every user.

A separate `email-mcp-status` volume (`EMAIL_MCP_STATUS_DIR`) contains non-secret status metadata only: revision, readiness and a bounded freshness timestamp. The sidecar alone can write it; the BFF mounts it read-only and the sidecar still mounts the credential volume read-only. The supervisor checks the local worker's `/healthz`; stale process callbacks are ignored, health status expires after 20 seconds. `GET /api/email` returns `publication: inactive|pending|published|applied` and `active` is true only for the owner when its exact current revision is ready. `published` means durable staging, not readiness or successful mailbox authentication. Existing clients may show the inactive state until readiness; dedicated UI details are outside this backend patch.

Migration: upgrade BFF and email sidecar together; do not keep a mixed-version deployment, because the legacy sidecar watches a different protocol. Encrypted canonical data is the recovery source. The old `config.json`/`secrets.json` files are no longer read or updated; review approved retention/rollback and remove them only as a separate owner-approved operation after migration. No production migration is part of this draft.
