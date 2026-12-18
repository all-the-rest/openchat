#!/usr/bin/env python3
"""Seed the Hans MCP entries for the OpenChat HTTP sidecars (#65/#107/#106).

Upserts five operator-file servers (`openchat-artifacts`, `openchat-memory`,
`openchat-documents`, `openchat-gmail`, `openchat-calendar`) as Hans `url`
transports on ports 8801/8802/8803 and the Google service's 8806 MCP paths,
with bearer auth and role permissions. They are added to the `general` and
`build` agent allowlists (never `plan`); the `openchat` role holds their
permissions. Existing entries are refreshed in place, unknown config keys are
preserved, and a replaced entry's stdio `command`/`args`/`env` is dropped. The
python tool is deliberately NOT registered: Hans MCP servers run outside the
per-user sandbox, so an unsandboxed stdio python entry would break Hans'
core guarantee.

Workspace decision (owner, 2026-12-17): the agent works in Hans' **per-user**
workspace (`<dataDir>/<username>/workspace`). Chat files live inside that
tree and are bound at `/workspace/chats/<session>/files/...` in both the BFF
and Hans. This seeder deliberately does **not** set `sandbox.sharedFolders`:
those are readable/writable by every Hans user with no per-user mapping.
`--check` reports a non-empty `sandbox.sharedFolders` as drift so a shared
folder can never be added silently. The sandbox network is turned off
(`sandbox.allowNetwork: false`) when the key is absent: Hans' code default is
`true`, so an explicit owner override is preserved by the seeder, and
`--check` refuses it unless `HANS_ALLOW_NETWORK=1` is set (then it warns and
passes). An unset key or a non-boolean value is always drift.

Tokens come from `ARTIFACT_MCP_TOKEN`, `MEMORY_MCP_TOKEN`,
`DOCUMENTS_MCP_TOKEN`, `GMAIL_MCP_TOKEN` and `CALENDAR_MCP_TOKEN` and are
never printed. The config is written atomically at mode 0600 (Hans refuses a
group/other-readable config). Creating the Hans service *user* is a separate
owner step (`hans hash`, see the runbook).

When `HANS_SSO_TRUSTED_PROXY` is set (the BFF's stable /32), the seeder also
upserts the SSO header block (#99): `sso.mode=header`, exactly one header
(`X-OpenChat-User`), `sso.trustedProxies` = that IP and `allowBasicAuth=false`
(Hans then accepts only proxy-header logins from that peer). Unset leaves the
block untouched, so password deployments keep working.

Usage:
  seed-hans-mcp.py --config /path/to/hans.json [--dry-run]
  seed-hans-mcp.py --config /path/to/hans.json --check

`--check` is read-only and compares the environment tokens and seed
expectations (servers, allowlists, role grants, no shared folders, sandbox
network off unless `HANS_ALLOW_NETWORK=1`, mode) against the config, exiting
non-zero on drift. It is stricter than seeding:
extra role grants, which the seeder preserves with a warning, count as drift,
and so does any other stdio MCP entry (`command`/`args`): Hans runs MCP
servers outside the per-user sandbox, so a stdio server is unsandboxed code
execution no matter who added it. Messages name servers/keys/env vars only —
token values are never printed.
"""

import argparse
import json
import os
import stat
import sys
import tempfile

# The Google service MCP listener; compose forwards the same variable.
GOOGLE_MCP_PORT = os.environ.get("GOOGLE_MCP_PORT") or "8806"

SERVERS = [
    {
        "name": "openchat-artifacts",
        "url": "http://artifact-tool:8801/mcp",
        "permission": "mcp:openchat-artifacts",
        "description": "OpenChat artifact writes via the BFF internal route.",
        "token_env": "ARTIFACT_MCP_TOKEN",
        "agent_permission": "mcp:openchat-artifacts",
    },
    {
        "name": "openchat-memory",
        "url": "http://memory-tool:8802/mcp",
        "permission": "mcp:openchat-memory",
        "description": "OpenChat agent memory via the BFF internal route.",
        "token_env": "MEMORY_MCP_TOKEN",
        "agent_permission": "mcp:openchat-memory",
    },
    {
        "name": "openchat-documents",
        "url": "http://documents-tool:8803/mcp",
        "permission": "mcp:openchat-documents",
        "description": "OpenChat documents via the BFF internal route.",
        "token_env": "DOCUMENTS_MCP_TOKEN",
        "agent_permission": "mcp:openchat-documents",
    },
    {
        "name": "openchat-gmail",
        "url": f"http://google-service:{GOOGLE_MCP_PORT}/gmail/mcp",
        "permission": "mcp:openchat-gmail",
        "description": "OpenChat Gmail tools via the Google service MCP endpoint.",
        "token_env": "GMAIL_MCP_TOKEN",
        "agent_permission": "mcp:openchat-gmail",
    },
    {
        "name": "openchat-calendar",
        "url": f"http://google-service:{GOOGLE_MCP_PORT}/calendar/mcp",
        "permission": "mcp:openchat-calendar",
        "description": "OpenChat Calendar tools via the Google service MCP endpoint.",
        "token_env": "CALENDAR_MCP_TOKEN",
        "agent_permission": "mcp:openchat-calendar",
    },
]
AGENTS = ("general", "build")
ROLE = "openchat"

# SSO header mode (#99). The BFF forwards the authenticated OpenChat user in
# this header; Hans trusts it only from the BFF's stable peer IP.
SSO_HEADER = "X-OpenChat-User"
SSO_TRUSTED_PROXY_ENV = "HANS_SSO_TRUSTED_PROXY"


def die(message: str) -> None:
    print(f"seed-hans-mcp: {message}", file=sys.stderr)
    raise SystemExit(1)


def ensure_list(parent: dict, key: str, values: list[str]) -> bool:
    """Append missing values to parent[key] (a list), preserving order."""
    current = parent.get(key)
    if current is None:
        parent[key] = list(values)
        return True
    if not isinstance(current, list):
        die(f"config key {key!r} is not a list; refusing to guess")
    changed = False
    for value in values:
        if value not in current:
            current.append(value)
            changed = True
    return changed


def seed_sso(config: dict) -> bool:
    """Upsert the SSO header block (#99) when HANS_SSO_TRUSTED_PROXY is set.

    mode "header", exactly one header name, trustedProxies = the BFF's stable
    /32, basic auth off (Hans only honours Basic when allowBasicAuth is true
    and SSO is off). Without the env var the block is left untouched, so
    existing password deployments keep working.
    """
    trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
    if not trusted:
        return False
    sso = config.get("sso")
    if sso is None:
        sso = {}
        config["sso"] = sso
    if not isinstance(sso, dict):
        die("config key 'sso' is not an object; refusing to guess")
    desired = {
        "mode": "header",
        "headers": [SSO_HEADER],
        "trustedProxies": [trusted],
        "allowBasicAuth": False,
    }
    changed = False
    for key, value in desired.items():
        if sso.get(key) != value:
            sso[key] = value
            changed = True
    # Hans refuses `sso.header` and `sso.headers` together; drop the legacy key.
    if "header" in sso:
        del sso["header"]
        changed = True
    return changed


def seed(config: dict, tokens: dict[str, str]) -> bool:
    changed = False
    mcp = config.get("mcp")
    if mcp is None:
        mcp = {}
        config["mcp"] = mcp
        changed = True
    if not isinstance(mcp, dict):
        die("config key 'mcp' is not an object; refusing to guess")

    servers = mcp.get("servers")
    if servers is None:
        servers = []
        mcp["servers"] = servers
        changed = True
    if not isinstance(servers, list):
        die("config key 'mcp.servers' is not a list; refusing to guess")

    # Fail loud on operator-authored duplicates: silently picking one entry
    # could keep a stdio `command` alive under a name we then reuse.
    seen: set[str] = set()
    duplicates: list[str] = []
    for existing in servers:
        if isinstance(existing, dict) and isinstance(existing.get("name"), str):
            name = existing["name"]
            if name in seen and name not in duplicates:
                duplicates.append(name)
            seen.add(name)
    if duplicates:
        die(
            "duplicate mcp server name(s) in existing config: "
            + ", ".join(sorted(duplicates))
            + "; refusing to seed (config unchanged)"
        )

    for spec in SERVERS:
        entry = {
            "name": spec["name"],
            "url": spec["url"],
            "permission": spec["permission"],
            "description": spec["description"],
            "auth": {"kind": "bearer", "value": tokens[spec["token_env"]]},
        }
        for index, existing in enumerate(servers):
            if isinstance(existing, dict) and existing.get("name") == spec["name"]:
                merged = {
                    k: v
                    for k, v in existing.items()
                    if k not in ("command", "args", "env")
                }
                merged.update(entry)
                if merged != existing:
                    servers[index] = merged
                    changed = True
                break
        else:
            servers.append(entry)
            changed = True

    agents = mcp.get("agents")
    if agents is None:
        agents = {}
        mcp["agents"] = agents
        changed = True
    if not isinstance(agents, dict):
        die("config key 'mcp.agents' is not an object; refusing to guess")
    names = [spec["name"] for spec in SERVERS]
    for agent in AGENTS:
        if ensure_list(agents, agent, names):
            changed = True
    # "Never plan" must hold after seeding a pre-existing config too: strip
    # our servers from the plan allowlist and say so (names only, no values).
    plan = agents.get("plan")
    if isinstance(plan, list):
        stripped = [name for name in plan if name in names]
        if stripped:
            agents["plan"] = [name for name in plan if name not in names]
            changed = True
            print(
                "warning: removed " + ", ".join(sorted(stripped))
                + " from the plan allowlist (plan never gets MCP servers)",
                file=sys.stderr,
            )

    roles = config.get("roles")
    if roles is None:
        roles = {}
        config["roles"] = roles
        changed = True
    if not isinstance(roles, dict):
        die("config key 'roles' is not an object; refusing to guess")
    intended = [spec["agent_permission"] for spec in SERVERS]
    existing_palette = roles.get(ROLE)
    if isinstance(existing_palette, list):
        # Additive, but never silent: grants we did not intend (e.g. `*` or
        # another server's permission) are named so the operator can review.
        unexpected = sorted(
            {item for item in existing_palette if isinstance(item, str) and item not in intended}
        )
        if unexpected:
            print(
                f"warning: pre-existing role {ROLE!r} grants not managed here: "
                + ", ".join(unexpected),
                file=sys.stderr,
            )
    if ensure_list(roles, ROLE, intended):
        changed = True

    # Sandbox network: Hans' code default is allowNetwork=true (its owner
    # decision, not ours). The OpenChat stack keeps the sandbox offline unless
    # the owner opts in explicitly; an explicit value is preserved, never
    # flipped here, and --check reports anything but false.
    sandbox = config.get("sandbox")
    if sandbox is None:
        sandbox = {}
        config["sandbox"] = sandbox
        changed = True
    if not isinstance(sandbox, dict):
        die("config key 'sandbox' is not an object; refusing to guess")
    if "allowNetwork" not in sandbox:
        sandbox["allowNetwork"] = False
        changed = True
    elif sandbox["allowNetwork"] is not False:
        print(
            "warning: sandbox.allowNetwork is not false; keeping the owner's value "
            "(--check fails unless HANS_ALLOW_NETWORK=1)",
            file=sys.stderr,
        )

    # Per-user workspaces only: a shared folder would be rw for every Hans
    # user. Strip it from the config and say so; never add one here.
    if sandbox.get("sharedFolders"):
        removed = sandbox.pop("sharedFolders")
        changed = True
        print(
            "warning: removed sandbox.sharedFolders "
            + ", ".join(sorted(str(item) for item in removed))
            + " (per-user workspaces only; shared folders are rw for every user)",
            file=sys.stderr,
        )
    if seed_sso(config):
        changed = True
    return changed


def check(config: dict, tokens: dict[str, str], config_path: str) -> list[str]:
    """Compare config against env tokens + seed expectations. Token-free problems."""
    problems: list[str] = []
    mode = stat.S_IMODE(os.stat(config_path).st_mode)
    if mode & 0o077:
        problems.append(f"config mode {mode:04o} is group/other accessible; expected 0600")

    mcp = config.get("mcp")
    servers = mcp.get("servers") if isinstance(mcp, dict) else None
    by_name: dict[str, dict] = {}
    if not isinstance(servers, list):
        problems.append("config key 'mcp.servers' is missing or not a list")
        servers = []
    for existing in servers:
        if isinstance(existing, dict) and isinstance(existing.get("name"), str):
            name = existing["name"]
            if name in by_name:
                problems.append(f"duplicate mcp server name in config: {name}")
            else:
                by_name[name] = existing

    for spec in SERVERS:
        entry = by_name.get(spec["name"])
        if entry is None:
            problems.append(f"mcp server {spec['name']} is missing")
            continue
        if entry.get("url") != spec["url"]:
            problems.append(f"mcp server {spec['name']} url does not match expected {spec['url']}")
        if entry.get("permission") != spec["permission"]:
            problems.append(f"mcp server {spec['name']} permission does not match expected {spec['permission']}")
        if entry.get("description") != spec["description"]:
            problems.append(f"mcp server {spec['name']} description does not match the seeded value")
        for key in ("command", "args", "env"):
            if key in entry:
                problems.append(f"mcp server {spec['name']} carries stdio {key}; expected url-only")
        auth = entry.get("auth")
        if isinstance(auth, dict):
            # Seed writes exactly {"kind", "value"}; anything else is drift
            # (a stray key could shadow how Hans reads the credential).
            extra = sorted(set(auth) - {"kind", "value"})
            if extra:
                problems.append(
                    f"mcp server {spec['name']} auth carries unexpected key(s): " + ", ".join(extra)
                )
        if not isinstance(auth, dict) or auth.get("kind") != "bearer":
            problems.append(f"mcp server {spec['name']} auth is not bearer")
        elif not tokens[spec["token_env"]]:
            problems.append(f"{spec['token_env']} is not set in the environment")
        elif auth.get("value") != tokens[spec["token_env"]]:
            problems.append(f"mcp server {spec['name']} auth token does not match {spec['token_env']}")

    # Any stdio entry is drift, including an operator-added one the seeder
    # deliberately preserves: Hans runs MCP servers outside the sandbox.
    seeded_names = {spec["name"] for spec in SERVERS}
    for entry in servers:
        if not isinstance(entry, dict):
            continue
        raw_name = entry.get("name")
        name = raw_name if isinstance(raw_name, str) else "<unnamed>"
        if name in seeded_names:
            continue  # reported above with the seeded-server wording
        stdio = [key for key in ("command", "args") if key in entry]
        if stdio:
            problems.append(
                f"mcp server {name} carries stdio {'/'.join(stdio)}; Hans MCP servers must be url-only"
            )

    agents = mcp.get("agents") if isinstance(mcp, dict) else None
    if not isinstance(agents, dict):
        problems.append("config key 'mcp.agents' is missing or not an object")
        agents = {}
    names = [spec["name"] for spec in SERVERS]
    for agent in AGENTS:
        allowlist = agents.get(agent)
        if not isinstance(allowlist, list):
            problems.append(f"agent {agent} allowlist is missing")
            continue
        for name in names:
            if name not in allowlist:
                problems.append(f"agent {agent} allowlist is missing {name}")
    plan = agents.get("plan")
    if isinstance(plan, list):
        for name in names:
            if name in plan:
                problems.append(f"agent plan allowlist must not contain {name}")

    roles = config.get("roles")
    palette = roles.get(ROLE) if isinstance(roles, dict) else None
    if not isinstance(palette, list):
        problems.append(f"role {ROLE!r} is missing")
    else:
        intended = [spec["agent_permission"] for spec in SERVERS]
        for grant in intended:
            if grant not in palette:
                problems.append(f"role {ROLE!r} is missing grant {grant}")
        unexpected = sorted(
            {item for item in palette if isinstance(item, str) and item not in intended}
        )
        if unexpected:
            problems.append(
                f"role {ROLE!r} grants unmanaged permission(s): " + ", ".join(unexpected)
            )

    sandbox = config.get("sandbox")
    if not isinstance(sandbox, dict):
        problems.append("config key 'sandbox' is missing or not an object")
        sandbox = {}
    shared = sandbox.get("sharedFolders")
    if shared:
        problems.append("sandbox.sharedFolders is set; per-user workspaces only")
    # Hans defaults this to true: an unset key is as open as an explicit true.
    # An explicit `true` is a visible owner decision (the seeder warns on it),
    # not drift; an unset key or a non-boolean value is.
    if "allowNetwork" not in sandbox:
        problems.append("sandbox.allowNetwork is unset; Hans defaults to true, expected false")
    elif sandbox["allowNetwork"] is True:
        if os.environ.get("HANS_ALLOW_NETWORK") == "1":
            print(
                "warning: sandbox.allowNetwork is true and HANS_ALLOW_NETWORK=1; "
                "the sandbox shell has outbound network access",
                file=sys.stderr,
            )
        else:
            problems.append(
                "sandbox.allowNetwork is true; declare the override with "
                "HANS_ALLOW_NETWORK=1 or set it to false"
            )
    elif sandbox["allowNetwork"] is not False:
        problems.append(
            "sandbox.allowNetwork is "
            + json.dumps(sandbox["allowNetwork"])
            + "; expected a boolean"
        )
    problems.extend(check_sso(config))
    return problems


def check_sso(config: dict) -> list[str]:
    """Drift in the SSO block (#99), only when configured or present."""
    problems: list[str] = []
    trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
    sso = config.get("sso")
    if not trusted and sso is None:
        return problems
    if not isinstance(sso, dict):
        problems.append("config key 'sso' is not an object")
        return problems
    if not trusted:
        problems.append(
            f"config has an 'sso' block but {SSO_TRUSTED_PROXY_ENV} is not set"
        )
        return problems
    if sso.get("mode") != "header":
        problems.append('sso.mode is not "header"')
    if "header" in sso:
        problems.append("sso.header (legacy) must not be set; use sso.headers")
    if sso.get("headers") != [SSO_HEADER]:
        problems.append(f"sso.headers is not exactly [{SSO_HEADER!r}]")
    if sso.get("trustedProxies") != [trusted]:
        problems.append(
            f"sso.trustedProxies does not match {SSO_TRUSTED_PROXY_ENV}={trusted}"
        )
    if sso.get("allowBasicAuth") is not False:
        problems.append("sso.allowBasicAuth must be false (password login is off in SSO mode)")
    return problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--config", required=True, help="path to hans.json")
    parser.add_argument("--dry-run", action="store_true", help="print the plan, write nothing")
    parser.add_argument(
        "--check",
        action="store_true",
        help="verify only: exit non-zero on drift between env/expectations and config (writes nothing; stricter than seeding: extra role grants and shared folders are drift)",
    )
    args = parser.parse_args()

    if not os.path.isfile(args.config):
        die(f"missing {args.config}; start Hans once so its entrypoint creates the config")

    tokens: dict[str, str] = {}
    for spec in SERVERS:
        value = os.environ.get(spec["token_env"], "").strip()
        if not value and not args.dry_run and not args.check:
            die(f"{spec['token_env']} is not set in the environment")
        tokens[spec["token_env"]] = value

    with open(args.config, encoding="utf-8") as handle:
        config = json.load(handle)
    if not isinstance(config, dict):
        die("config root is not a JSON object; refusing to guess")

    names = ", ".join(spec["name"] for spec in SERVERS)
    if args.check:
        problems = check(config, tokens, args.config)
        if problems:
            for problem in problems:
                print(f"seed-hans-mcp: drift: {problem}", file=sys.stderr)
            raise SystemExit(1)
        print(f"config: ok {args.config}; servers verified [{names}]; token not shown")
        return

    if args.dry_run:
        print(f"would: upsert url MCP servers [{names}] with bearer auth + role {ROLE!r}")
        print(f"would: allowlist [{names}] for agents {AGENTS} (never plan)")
        print("would: use Hans per-user workspaces (no sandbox.sharedFolders)")
        trusted = os.environ.get(SSO_TRUSTED_PROXY_ENV, "").strip()
        if trusted:
            print(
                f"would: set sso.mode=header, sso.headers=[{SSO_HEADER!r}], "
                f"sso.trustedProxies=[{trusted}], sso.allowBasicAuth=false"
            )
        else:
            print(f"would: leave the sso block untouched ({SSO_TRUSTED_PROXY_ENV} not set)")
        print(f"would: write {args.config} at mode 0600 (tokens from environment)")
        return

    changed = seed(config, tokens)

    directory = os.path.dirname(os.path.abspath(args.config))
    fd, tmp = tempfile.mkstemp(prefix="hans-seed-", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(config, handle, indent=2)
            handle.write("\n")
        os.chmod(tmp, 0o600)
        with open(tmp, encoding="utf-8") as handle:
            json.load(handle)  # validate before replacing the live config
        os.replace(tmp, args.config)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise
    os.chmod(args.config, 0o600)
    mode = stat.S_IMODE(os.stat(args.config).st_mode)
    verb = "updated" if changed else "kept"
    print(f"config: {verb} {args.config} (mode {mode:04o}); servers: {names}; token not shown")


if __name__ == "__main__":
    main()
