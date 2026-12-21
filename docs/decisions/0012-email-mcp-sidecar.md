# 0012 – Email through an MCP sidecar with BFF-owned credentials

Status: accepted (issue #161)

## Context

Users want the agent to read and send mail from their own mailboxes. Mail
protocols (IMAP, SMTP, OAuth2, folder semantics) are a large, security-heavy
surface that already exists as the upstream `@all-the.rest/email-mcp` package,
which supports Streamable HTTP behind a static bearer. The remaining questions
are where credentials live and how much the agent may send.

## Decision

- Run `email-mcp` as an HTTP sidecar on the Hans stack (profile `email`),
  reached by Hans over the internal `sidecars` network with
  `EMAIL_MCP_TOKEN`, plus one egress network for IMAP/SMTP. Never register it
  as a stdio command.
- The BFF owns the mailbox store: per principal, AES-256-GCM encrypted, 0600,
  under `EMAIL_SECRET_KEY`, exposed through write-only secret fields. It
  renders the sidecar's `config.json` (env var names only) and
  `secrets.json` (values) onto a separate config volume that the sidecar
  mounts read-only; a supervisor injects the values and restarts the server
  on change.
- The sender policy is deny-by-default (`security.send.allow` empty), with no
  auto-send: `send_message` stays an `ask` tool. `delete_message` requires the
  account's `allowDelete` and IMAP UIDPLUS, and still asks.
- Test connections return fixed codes only, and plaintext auth is limited to
  hosts that cannot be the internet.

## Consequences

- The sidecar never holds the encryption key, the raw store or a browser
  session; a leaked sidecar config reveals env var names, not secrets.
- One sidecar instance serves the deployment, so per-user stores exist but
  only the owner's is active; this is documented in the UI and the
  implementation page until per-user orchestration exists. Because Hans'
  built-in `admin` role holds the wildcard permission and the sidecar's
  bearer carries no user principal, super-admins can still invoke the email
  tools in chat against the owner's mailboxes; the BFF's Apps tool-runner is
  owner-gated, the chat path is not.
- An upstream API change is contained in the renderer and the pin
  (`EMAIL_MCP_VERSION`); #175 is the record for 0.4.0.
- Users must configure a mailbox before mail tools do anything, and must add
  an allow rule before the agent may send.
