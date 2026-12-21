# Two-user SSO acceptance (Authentik + Hans + BFF)

`deploy/test/sso/` runs the acceptance from
[63-hans-sso-activation.md](63-hans-sso-activation.md) §5 automatically, locally
and in CI (`sso` job). It needs only Docker and a pnpm checkout.

## What runs

- **Authentik** (`compose.yml`, pinned) mints the identities: group `e2e-users`
  with `e2e-alpha` and `e2e-beta`, plus `e2e-outsider` without the group. The
  users are real Authentik objects with real uids, created through the API.
- **Hans** (the released image) serves one shared database with per-user
  ownership. The `sso` block is seeded after the first boot exactly like the
  production seeder: `mode: header`, `headers: [X-OpenChat-User]`,
  `trustedProxies: [<docker gateway>/32]`, `allowBasicAuth: false`,
  `autoCreateUsers: true`. It runs as uid 1000 with `sandbox.runtime=local`:
  the runner has no Landlock, and this test exercises ownership, not the
  sandbox.
- **The BFF** runs from the checkout in `AUTH_MODE=header` with
  `AUTH_SIGNUP_GROUP=e2e-users`, `BACKEND_MODE=hans` and
  `HANS_SSO_HEADER=X-OpenChat-User`; `AUTH_HEADER_TRUSTED_PROXY=127.0.0.1/32`
  is the test client.

`acceptance.mjs` is a black-box HTTP client with the gate's headers. It checks,
per identity: signup gating (an outside identity gets no account), the sidebar
of one user not listing the other's chat, and 404 for a foreign transcript,
prompt, rename, delete, chat-file list/read/delete and schedule list/delete -
while the owner still reads their file back byte-exact and deletes their own
rows.

## Commands

```sh
bash deploy/test/sso/run.sh          # full run, tears the stack down
KEEP=1 bash deploy/test/sso/run.sh   # keep the stack, BFF log in runtime/
```

`run.sh` generates every secret per run; nothing is written outside
`deploy/test/sso/runtime` and the compose volumes. The CI job uploads only the
BFF log - `hans.json` carries the master secret and password hashes and never
leaves the runner.

## Scope

The MCP sidecars are not part of this stack; their per-principal isolation is
covered by `internal-principal-isolation.test.ts`. Hans' own ownership filter
is Hans' tested contract; this run proves the BFF forwards the forwarded
identity and that a second account cannot reach the first one's data.
